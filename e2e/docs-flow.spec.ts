import { createHmac, createDecipheriv, createHash } from "node:crypto";

import { expect, test } from "@playwright/test";

import { E2E_DOCS_API_KEY, E2E_DOCS_ORIGIN } from "./env";
import { database, loginAndLand, soapFields, state, typeSoap, uniqueSoap } from "./support";

/** What the Docs service does with the launch URL: reads a parameter the app encrypted with the API key. */
function decryptParam(value: string) {
  const [version, iv, tag, ciphertext] = value.split(":");
  expect(version).toBe("v1");
  const decipher = createDecipheriv("aes-256-gcm", createHash("sha256").update(E2E_DOCS_API_KEY).digest(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}

/**
 * The Docs journey with a fake Docs service: the doctor opens "Gerar documento", the app sends the
 * patient to Docs, Docs calls the webhook back with a signed body, the suggestion shows up in the
 * record, the doctor inserts it in the plan and saves.
 */
test("Gerar documento → Docs calls the webhook → the suggestion enters the plan → salvar consumes it", async ({ context, page, request }) => {
  const { patientId } = state();
  const note = uniqueSoap("docs");
  const conduct = `Orientar dieta e retorno em 30 dias (${Date.now()}).`;

  await context.route(`${E2E_DOCS_ORIGIN}/**`, (route) => route.fulfill({ body: "docs", contentType: "text/plain", status: 200 }));

  await loginAndLand(page);
  await page.goto(`/patients/${patientId}/soap`);
  await typeSoap(page, { ...note, plan: "" });

  // the app answers the launch with a redirect to the Docs service; that Location is the launch URL
  const launchResponse = context.waitForEvent("response", (response) => response.url().endsWith(`/patients/${patientId}/docs`));
  await page.getByRole("button", { name: /Gerar documento/ }).click();
  await page.getByRole("button", { name: /Prescrição/ }).click();
  const location = (await launchResponse).headers().location;
  expect(location).toMatch(new RegExp(`^${E2E_DOCS_ORIGIN}/prescription\\?`));

  const launch = new URL(location);
  const param = (key: string) => decryptParam(launch.searchParams.get(key) ?? "");
  expect(launch.search).not.toContain(encodeURIComponent(state().patientName)); // the patient's name is not in the URL in clear text
  expect(param("patient.name")).toBe(state().patientName);

  // the fake Docs sends the doctor's conduct back, signed with the API key the doctor registered
  const body = JSON.stringify({ clinicalNote: conduct, documentType: "prescription", state: param("state") });
  const signature = `sha256=${createHmac("sha256", E2E_DOCS_API_KEY).update(body).digest("hex")}`;
  const unsigned = await request.post(param("webhook.url"), { data: body, headers: { "content-type": "application/json" } });
  expect(unsigned.status()).toBe(400); // an unsigned call is refused
  const accepted = await request.post(param("webhook.url"), {
    data: body,
    headers: { "content-type": "application/json", "x-docs-signature": signature },
  });
  expect(accepted.status()).toBe(200);

  await expect(page.getByText("Sugestão do Docs para conduta")).toBeVisible({ timeout: 15_000 }); // the page polls every 5 s
  await page.getByRole("button", { name: "Inserir na conduta" }).click();
  await expect(soapFields(page).plan).toHaveValue(conduct);

  await page.getByRole("button", { name: "Salvar atendimento" }).click();
  await expect(soapFields(page).subjective).toHaveValue(""); // saved: the form came back clean

  const { listPendingDocsWebhookSuggestions } = await import("~/lib/plugins/docs/integration.server");
  const { getPatientClinicalCompositions } = await import("~/lib/ehr/compositions.server");
  await database();
  expect(await listPendingDocsWebhookSuggestions({ patientId, userId: state().userId })).toEqual([]);
  const saved = (await getPatientClinicalCompositions(patientId)).filter((composition) => composition.subjective === note.subjective);
  expect(saved).toHaveLength(1);
  expect(saved[0].plan).toBe(conduct);
});
