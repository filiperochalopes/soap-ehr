import assert from "node:assert/strict";
import { createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import test from "node:test";

/**
 * Integration test of the Docs webhook box against a REAL PostgreSQL: the launch URL the app
 * builds, the signed webhook the Docs service sends back, and the suggestion's life afterwards
 * (pending, consumed, scoped to its author and patient). It only runs with
 * INTEGRATION_DATABASE_URL (localhost only), uses a throwaway user, patient and random keys, and
 * removes what it creates.
 */
const url = process.env.INTEGRATION_DATABASE_URL;
const skip = url ? false : "INTEGRATION_DATABASE_URL is not set";

if (url) {
  assert.match(new URL(url).hostname, /^(localhost|127\.0\.0\.1)$/, "integration tests only run against localhost");
  process.env.DATABASE_URL = url;
  process.env.API_DRY_RUN = "false";
  process.env.PLUGIN_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.DOCS_APP_BASE_URL = "http://docs.invalid";
}

/** What the Docs service does with the launch URL: reads a parameter the app encrypted with the API key. */
function decryptParam(value: string, apiKey: string) {
  const [version, iv, tag, ciphertext] = value.split(":");
  assert.equal(version, "v1");
  const decipher = createDecipheriv("aes-256-gcm", createHash("sha256").update(apiKey).digest(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}

test("the Docs webhook box: launch, signed webhook, pending suggestion, consumption", { skip }, async () => {
  const { prisma } = await import("~/lib/prisma.server");
  const integration = await import("~/lib/plugins/docs/integration.server");
  const { action } = await import("~/routes/integrations.docs.webhook");
  const word = `zdoc${process.pid}`;
  const apiKey = `docs-test-${randomBytes(16).toString("hex")}`;

  const user = await prisma.authUser.create({ data: { crm: `T${process.pid}`, crmUf: "NA", fullName: `Dr ${word}` } });
  const otherUser = await prisma.authUser.create({ data: { crm: `U${process.pid}`, crmUf: "NA", fullName: `Dra ${word}` } });
  const patient = await prisma.patient.create({
    data: { birthDate: new Date("1984-03-09"), gender: "female", identifier: { create: [{ system: "cpf", value: `${process.pid}00011122` }] }, name: `Paciente ${word}` },
    include: { identifier: true },
  });
  const otherPatient = await prisma.patient.create({ data: { birthDate: new Date("1990-01-01"), gender: "male", name: `Outro ${word}` } });

  /** Sends a webhook the way the Docs service does: JSON body, HMAC-SHA256 of the raw body in X-Docs-Signature. */
  async function webhook(webhookUrl: string, body: unknown, signature: "bad" | "none" | "valid") {
    const raw = JSON.stringify(body);
    const headers = new Headers({ "content-type": "application/json" });
    if (signature === "valid") headers.set("X-Docs-Signature", `sha256=${createHmac("sha256", apiKey).update(raw).digest("hex")}`);
    if (signature === "bad") headers.set("X-Docs-Signature", `sha256=${"0".repeat(64)}`);
    const response = await action({ request: new Request(webhookUrl, { body: raw, headers, method: "POST" }) });
    return { body: (await response.json()) as { error?: string; ok?: boolean }, status: response.status };
  }

  try {
    // not configured yet: no launch is possible
    await assert.rejects(
      integration.buildDocsLaunchUrl({ appBaseUrl: "http://app.test", documentType: "prescription", patient, userId: user.id, webhookBaseUrl: "http://app.test" }),
      /Configure a API key do Docs/,
    );

    await integration.setDocsIntegrationSettings({ apiKey, medicalCertificateTemplateId: "", userId: user.id });
    assert.equal((await integration.getDocsIntegrationSettings(user.id)).configured, true);
    assert.equal((await integration.getDocsIntegrationSettings(otherUser.id)).configured, false);

    // the launch URL: the Docs service can read the webhook URL and the state, and the patient's data
    const launch = new URL(
      await integration.buildDocsLaunchUrl({ appBaseUrl: "http://app.test", documentType: "prescription", patient, userId: user.id, webhookBaseUrl: "http://app.test" }),
    );
    assert.equal(launch.origin, "http://docs.invalid");
    assert.equal(launch.pathname, "/prescription");
    const param = (key: string) => decryptParam(launch.searchParams.get(key) ?? "", apiKey);
    assert.equal(param("patient.name"), `Paciente ${word}`);
    assert.equal(param("return.mode"), "postMessage");
    assert.equal(param("return.url"), `http://app.test/patients/${patient.id}/soap`);
    assert.ok(!launch.search.includes(`Paciente ${word}`), "the patient's name is not in the URL in clear text");
    const state = param("state");
    const hookUrl = param("webhook.url");
    assert.match(hookUrl, /^http:\/\/app\.test\/integrations\/docs\/webhook\?token=/);

    const good = { clinicalNote: "Orientar dieta e retorno em 30 dias.", documentType: "prescription", state };
    const tampered = hookUrl.replace(/token=([^.]+)\.(.)/, (_m, a: string, b: string) => `token=${a}.${b === "A" ? "B" : "A"}`);

    // everything that must be refused is refused, with the reason, and nothing is stored
    assert.deepEqual(await webhook(hookUrl, good, "none"), { body: { error: "Assinatura do webhook ausente." }, status: 400 });
    assert.deepEqual(await webhook(hookUrl, good, "bad"), { body: { error: "Assinatura do webhook inválida." }, status: 400 });
    assert.equal((await webhook(tampered, good, "valid")).status, 400);
    assert.equal((await webhook(`http://app.test/integrations/docs/webhook?token=lixo`, good, "valid")).status, 400);
    assert.equal((await webhook(`http://app.test/integrations/docs/webhook`, good, "valid")).status, 400);
    assert.deepEqual(await webhook(hookUrl, { ...good, clinicalNote: "   " }, "valid"), { body: { error: "Webhook sem conduta clínica." }, status: 400 });
    assert.deepEqual(await webhook(hookUrl, { ...good, state: "outro" }, "valid"), { body: { error: "Estado do webhook não confere." }, status: 400 });
    assert.deepEqual(await integration.listPendingDocsWebhookSuggestions({ patientId: patient.id, userId: user.id }), []);

    // the signed webhook is accepted, and becomes one pending suggestion for that author and patient
    assert.deepEqual(await webhook(hookUrl, good, "valid"), { body: { ok: true }, status: 200 });
    const pending = await integration.listPendingDocsWebhookSuggestions({ patientId: patient.id, userId: user.id });
    assert.equal(pending.length, 1);
    assert.equal(pending[0].text, "Orientar dieta e retorno em 30 dias.");
    assert.equal(pending[0].documentType, "prescription");

    // scoped: another author or another patient never sees it, and cannot consume it
    assert.deepEqual(await integration.listPendingDocsWebhookSuggestions({ patientId: patient.id, userId: otherUser.id }), []);
    assert.deepEqual(await integration.listPendingDocsWebhookSuggestions({ patientId: otherPatient.id, userId: user.id }), []);
    await integration.consumeDocsWebhookSuggestion({ eventId: pending[0].id, patientId: otherPatient.id, userId: user.id });
    await integration.consumeDocsWebhookSuggestion({ eventId: pending[0].id, patientId: patient.id, userId: otherUser.id });
    assert.equal((await integration.listPendingDocsWebhookSuggestions({ patientId: patient.id, userId: user.id })).length, 1);

    // inserting or discarding consumes it, and it is gone
    await integration.consumeDocsWebhookSuggestion({ eventId: pending[0].id, patientId: patient.id, userId: user.id });
    assert.deepEqual(await integration.listPendingDocsWebhookSuggestions({ patientId: patient.id, userId: user.id }), []);

    // saving the note consumes every suggestion still pending for that patient and author
    for (const note of ["Primeira sugestão.", "Segunda sugestão."]) {
      const next = new URL(
        await integration.buildDocsLaunchUrl({ appBaseUrl: "http://app.test", documentType: "service-request", patient, userId: user.id, webhookBaseUrl: "http://app.test" }),
      );
      const nextState = decryptParam(next.searchParams.get("state") ?? "", apiKey);
      const nextHook = decryptParam(next.searchParams.get("webhook.url") ?? "", apiKey);
      assert.equal((await webhook(nextHook, { clinicalNote: note, state: nextState }, "valid")).status, 200);
    }
    assert.equal((await integration.listPendingDocsWebhookSuggestions({ patientId: patient.id, userId: user.id })).length, 2);
    await integration.consumePendingDocsWebhookSuggestions({ patientId: patient.id, userId: user.id });
    assert.deepEqual(await integration.listPendingDocsWebhookSuggestions({ patientId: patient.id, userId: user.id }), []);
  } finally {
    await prisma.clinicalDocumentWebhookEvent.deleteMany({ where: { authorUserId: { in: [user.id, otherUser.id] } } });
    await integration.removeDocsIntegrationSettings(user.id);
    await prisma.identifier.deleteMany({ where: { patientId: patient.id } });
    await prisma.patient.deleteMany({ where: { id: { in: [patient.id, otherPatient.id] } } });
    await prisma.authUser.deleteMany({ where: { id: { in: [user.id, otherUser.id] } } });
    await prisma.$disconnect();
  }
});
