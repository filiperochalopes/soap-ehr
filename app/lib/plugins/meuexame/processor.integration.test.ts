import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

/**
 * Contract of the MeuExame attachment plugin against a REAL PostgreSQL, a local fake of the
 * attachment storage (S3 over localhost) and a scripted exam service (`fetch`): what the app sends
 * for a PDF, how a job is followed to its summary, and how every refusal is kept as a readable error.
 * It never reaches the real service, so nothing is stored there and nothing is paid. Runs only with
 * INTEGRATION_DATABASE_URL (localhost only), with throwaway rows it removes.
 */
const url = process.env.INTEGRATION_DATABASE_URL;
const skip = url ? false : "INTEGRATION_DATABASE_URL is not set";

const PDF = Buffer.from("%PDF-1.4 synthetic exam");
let storage: Server | undefined;

if (url) {
  assert.match(new URL(url).hostname, /^(localhost|127\.0\.0\.1)$/, "integration tests only run against localhost");
  storage = createServer((_request, response) => {
    response.writeHead(200, { "content-length": PDF.length, "content-type": "application/pdf" });
    response.end(PDF);
  });
  await new Promise<void>((resolve) => storage!.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, {
    API_DRY_RUN: "false",
    DATABASE_URL: url,
    MEUEXAME_API_BASE_URL: "http://meuexame.test",
    PLUGIN_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    S3_ACCESS_KEY_ID: "test",
    S3_BUCKET: "exams",
    S3_ENDPOINT: `http://127.0.0.1:${(storage.address() as AddressInfo).port}`,
    S3_FORCE_PATH_STYLE: "true",
    S3_SECRET_ACCESS_KEY: "test",
  });
}

type Sent = { authorization: string | null; fields: Record<string, string>; file: { name: string; type: string } | null; idempotencyKey: string | null; method: string; path: string };
type Answer = { body: unknown; status: number };

/** Replaces `fetch` for the exam service only; `answer` is the scripted service. */
function scriptedService(answer: (sent: Sent) => Answer) {
  const original = globalThis.fetch;
  const requests: Sent[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = new URL(String(input));
    if (target.host !== "meuexame.test") return original(input, init);
    const headers = new Headers(init?.headers);
    const form = init?.body instanceof FormData ? init.body : null;
    const file = form?.get("file");
    const sent: Sent = {
      authorization: headers.get("authorization"),
      fields: Object.fromEntries([...(form?.entries() ?? [])].filter(([, value]) => typeof value === "string")) as Record<string, string>,
      file: file instanceof File ? { name: file.name, type: file.type } : null,
      idempotencyKey: headers.get("idempotency-key"),
      method: init?.method ?? "GET",
      path: target.pathname,
    };
    requests.push(sent);
    const { body, status } = answer(sent);
    return Response.json(body, { status });
  }) as typeof fetch;
  return { requests, restore: () => void (globalThis.fetch = original) };
}

test("MeuExame: the PDF and the patient go out once, the job is followed to the summary, and refusals stay readable", { skip }, async () => {
  const { prisma } = await import("~/lib/prisma.server");
  const { setPluginCredential, removePluginCredential } = await import("~/lib/plugin-credentials.server");
  const { refreshMeuExameExecution, startMeuExameExecution } = await import("./processor.server");
  const word = `zexam${process.pid}`;
  const user = await prisma.authUser.create({ data: { crm: `M${process.pid}`, crmUf: "NA", fullName: `Dr ${word}` } });
  const patient = await prisma.patient.create({
    data: { birthDate: new Date("1984-03-09"), gender: "female", identifier: { create: [{ system: "https://example.test/cpf", value: "11144477735" }] }, name: `Paciente ${word}` },
  });
  const noBirthDate = await prisma.patient.create({ data: { gender: "male", name: `Sem data ${word}` } });
  const attach = (patientId: number, contentType = "application/pdf") =>
    prisma.clinicalAttachment.create({
      data: { authorUserId: user.id, byteSize: PDF.length, contentType, fileName: "hemograma.pdf", patientId, s3Bucket: "exams", s3Key: `k/${word}/${randomBytes(4).toString("hex")}`, sha256: createHash("sha256").update(PDF).digest("hex"), status: "attached" },
    });
  const ids = { attachments: [] as number[] };
  const input = (attachmentId: number, patientId = patient.id) => ({ attachmentId, patientId, userId: user.id });
  let service: ReturnType<typeof scriptedService> | undefined;

  try {
    const exam = await attach(patient.id);
    ids.attachments.push(exam.id);

    // no token registered: refused before anything leaves the server
    service = scriptedService(() => ({ body: {}, status: 500 }));
    await assert.rejects(startMeuExameExecution(input(exam.id)), /Configure seu token do MeuExame/);
    assert.equal(service.requests.length, 0);
    await setPluginCredential({ pluginId: "meuexame", secret: "user-token", userId: user.id });

    // a patient without birth date and an unsupported file are refused locally, with their own messages
    const undated = await attach(noBirthDate.id);
    const sheet = await attach(patient.id, "application/zip");
    ids.attachments.push(undated.id, sheet.id);
    await assert.rejects(startMeuExameExecution(input(undated.id, noBirthDate.id)), /data de nascimento/);
    await assert.rejects(startMeuExameExecution(input(sheet.id)), /Tipo de arquivo não suportado/);
    assert.equal(service.requests.length, 0);
    service.restore();

    // the service refuses the file: the reason is kept, nothing is left pending, and a retry is a new request
    service = scriptedService(() => ({ body: { detail: "Unsupported exam file type." }, status: 415 }));
    await assert.rejects(startMeuExameExecution(input(exam.id)), /Unsupported exam file type/);
    const refused = await prisma.attachmentPluginExecution.findFirstOrThrow({ where: { attachmentId: exam.id } });
    assert.equal(refused.status, "failed");
    assert.equal(refused.error, "Unsupported exam file type.");
    const firstKey = service.requests[0].idempotencyKey;
    service.restore();

    // the service accepts: what it receives is the file and the canonical patient, under the user's token
    service = scriptedService((sent) => {
      if (sent.method === "POST") return { body: { job_id: "job-1", status: "queued" }, status: 202 };
      if (sent.path.endsWith("/result")) return { body: { document: { inline_text: "Hemoglobina 13,1 g/dL." } }, status: 200 };
      const polls = service!.requests.filter((request) => request.method === "GET" && !request.path.endsWith("/result")).length;
      return { body: { status: polls === 1 ? "processing" : "completed" }, status: 200 };
    });
    const started = await startMeuExameExecution(input(exam.id));
    assert.equal(started.status, "queued");
    assert.equal(started.externalJobId, "job-1");
    const post = service.requests[0];
    assert.equal(post.path, "/api/v1/exam-jobs");
    assert.equal(post.authorization, "Bearer user-token");
    assert.deepEqual(post.file, { name: "hemograma.pdf", type: "application/pdf" });
    assert.deepEqual(post.fields, {
      birth_date: "1984-03-09",
      cpf: "11144477735",
      external_patient_id: `Patient/${patient.id}`,
      full_name: `Paciente ${word}`,
      source_attachment_id: String(exam.id),
    });
    assert.ok(post.idempotencyKey?.startsWith(`${exam.id}:`));
    assert.match(post.idempotencyKey ?? "", /:retry:\d+$/); // after a failure the retry carries its own key
    assert.notEqual(post.idempotencyKey, firstKey);

    // asking again while the job runs does not send the file a second time
    assert.equal((await startMeuExameExecution(input(exam.id))).id, started.id);
    assert.equal(service.requests.filter((request) => request.method === "POST").length, 1);

    // polling: processing keeps it open, completed stores the summary and the whole result
    assert.equal((await refreshMeuExameExecution(input(exam.id))).status, "processing");
    const done = await refreshMeuExameExecution(input(exam.id));
    assert.equal(done.status, "completed");
    assert.equal(done.summary, "Hemoglobina 13,1 g/dL.");
    assert.ok(done.completedAt);
    assert.equal((await refreshMeuExameExecution(input(exam.id))).status, "completed"); // closed: no further calls
    assert.equal(service.requests.length, 4);
    service.restore();

    // a job the service gave up on, and a completed one without a summary, both end as readable failures
    for (const [job, expected] of [
      [{ error: "Não foi possível processar o arquivo.", status: "failed" }, "Não foi possível processar o arquivo."],
      [{ status: "completed" }, "Resultado inválido retornado pelo MeuExame."],
    ] as const) {
      const other = await attach(patient.id);
      ids.attachments.push(other.id);
      service = scriptedService((sent) => {
        if (sent.method === "POST") return { body: { job_id: "job-x", status: "queued" }, status: 202 };
        return sent.path.endsWith("/result") ? { body: { document: {} }, status: 200 } : { body: job, status: 200 };
      });
      await startMeuExameExecution(input(other.id));
      if (job.status === "failed") {
        assert.equal((await refreshMeuExameExecution(input(other.id))).error, expected);
      } else {
        await assert.rejects(refreshMeuExameExecution(input(other.id)), new RegExp(expected));
      }
      service.restore();
    }
  } finally {
    service?.restore();
    await prisma.attachmentPluginExecution.deleteMany({ where: { attachmentId: { in: ids.attachments } } });
    await prisma.clinicalAttachment.deleteMany({ where: { id: { in: ids.attachments } } });
    await removePluginCredential({ pluginId: "meuexame", userId: user.id }).catch(() => undefined);
    await prisma.identifier.deleteMany({ where: { patientId: patient.id } });
    await prisma.patient.deleteMany({ where: { id: { in: [patient.id, noBirthDate.id] } } });
    await prisma.authUser.deleteMany({ where: { id: user.id } });
    await prisma.$disconnect();
    storage?.close();
  }
});

test.after(() => storage?.close());
