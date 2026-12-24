import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

/** The route behind the charts, against a REAL PostgreSQL (see enrich.integration.test.ts for when it runs). */
const url = process.env.INTEGRATION_DATABASE_URL;
const skip = url ? false : "INTEGRATION_DATABASE_URL is not set";

if (url) {
  assert.match(new URL(url).hostname, /^(localhost|127\.0\.0\.1)$/, "integration tests only run against localhost");
  process.env.DATABASE_URL = url;
  process.env.API_DRY_RUN = "false";
}

const TAG = `it-measure-${process.pid}`;

type Body = { enabled: boolean; error?: string; incomplete: number; measurements: Array<Record<string, unknown> & { id: string; kind: string }>; pending: number };

async function world() {
  const { prisma } = await import("~/lib/prisma.server");
  const { env } = await import("~/lib/env.server");
  const { addTokenToUser } = await import("~/lib/auth.server");
  const { createSoapComposition } = await import("~/lib/ehr/compositions.server");
  const { enrichNote } = await import("./enrich.server");
  const route = await import("~/routes/app.patients.$patientId.measurements");
  const user = async () => {
    const row = await prisma.authUser.create({ data: { crm: `${TAG}-${randomUUID().slice(0, 8)}`, crmUf: "BA", fullName: "Synthetic" } });
    return { id: row.id, token: async (scope: "agent" | "full" | "report" = "full") => (await addTokenToUser(row.id, scope)).rawToken };
  };
  const author = await user();
  const patient = () => prisma.patient.create({ data: { birthDate: new Date("1990-01-01"), gender: "female", name: `${TAG} Zoelma` } });
  const owner = await patient();
  const note = async (objective: string, day = "2026-12-01") =>
    (await createSoapComposition({
      assessment: "", authorUserId: author.id, encounteredAt: new Date(`${day}T13:00:00Z`), objective, patientId: owner.id, plan: "", subjective: "",
    }))!;
  const token = await author.token();
  const call = async (handler: "action" | "loader", options: { body?: unknown; patientId?: number | string; token?: string } = {}) => {
    const request = new Request("http://ehr.test/x", {
      body: handler === "action" ? JSON.stringify(options.body) : undefined,
      headers: { cookie: `${env.COOKIE_NAME}=${options.token ?? token}` },
      method: handler === "action" ? "POST" : "GET",
    });
    try {
      const response = await route[handler]({ params: { patientId: String(options.patientId ?? owner.id) }, request });
      return { body: (await response.json()) as Body, headers: response.headers, status: response.status };
    } catch (thrown) {
      assert.ok(thrown instanceof Response, "nothing but a redirect to the login is thrown");
      return { body: {} as Body, headers: thrown.headers, status: thrown.status };
    }
  };
  const get = async () => (await call("loader")).body;
  const decide = async (kind: string, decision: string, overrides: Record<string, unknown> = {}, options: { patientId?: number; token?: string } = {}) => {
    const item = (await get()).measurements.find((candidate) => candidate.kind === kind)!;
    return call("action", {
      body: { compositionVersionId: item.compositionVersionId, decision, expectedRevision: item.revision, idempotencyKey: randomUUID(), observationId: item.id, ...overrides },
      ...options,
    });
  };
  return { author, call, decide, enrich: (id: string) => enrichNote(id, { apply: true }), get, note, owner, patient, prisma, user };
}

const kinds = (body: Body) => body.measurements.map((item) => item.kind).sort();

test("the chart gets what is in force, and nothing it does not need", { skip }, async () => {
  const w = await world();
  const note = await w.note("PA 130x85, peso 72 kg, altura 1,67 m");
  assert.equal((await w.get()).measurements.length, 0);
  await w.enrich(note.id);
  const { body, headers } = await w.call("loader");
  assert.equal(headers.get("cache-control"), "no-store");
  assert.deepEqual(kinds(body), ["blood_pressure", "body_height", "body_mass_index", "body_weight"]);
  assert.deepEqual(Object.keys(body.measurements[0]!).sort(), [
    "compositionVersionId", "effectiveAt", "evidence", "id", "inputs", "kind", "reviewState", "revision", "sourceVersionId", "timeBasis", "values",
  ]);
  assert.doesNotMatch(JSON.stringify(body), /Zoelma|130x85|Synthetic|regex/);
});

test("another active clinician decides, and rejecting the weight takes the BMI but not the height", { skip }, async () => {
  const w = await world();
  await w.enrich((await w.note("PA 130x85, peso 72 kg, altura 1,67 m")).id);
  const colleague = await (await w.user()).token();
  assert.equal((await w.decide("blood_pressure", "verified", {}, { token: colleague })).status, 200);
  assert.equal((await w.get()).measurements.find((item) => item.kind === "blood_pressure")!.reviewState, "verified");
  assert.equal((await w.decide("body_weight", "rejected", {}, { token: colleague })).status, 200);
  assert.deepEqual(kinds(await w.get()), ["blood_pressure", "body_height"]);
});

test("who may not, what is stale and what is malformed are refused with a code, and nothing is written", { skip }, async () => {
  const w = await world();
  await w.enrich((await w.note("FC 80 bpm")).id);
  const other = await w.patient();
  for (const scope of ["agent", "report"] as const) {
    const token = await w.author.token(scope);
    assert.equal((await w.call("loader", { token })).status, 302, scope);
    assert.equal((await w.decide("heart_rate", "verified", {}, { token })).status, 302, scope);
  }
  assert.deepEqual([(await w.decide("heart_rate", "verified", {}, { patientId: other.id })).status], [404]);
  const cases: Array<[Record<string, unknown>, number, string]> = [
    [{ expectedRevision: 3 }, 409, "conflict"],
    [{ decision: "maybe" }, 400, "invalid"],
    [{ patientId: other.id }, 200, ""],
  ];
  for (const [overrides, status, error] of cases.slice(0, 2)) {
    const refused = await w.decide("heart_rate", "verified", overrides);
    assert.deepEqual([refused.status, refused.body.error], [status, error]);
  }
  assert.equal((await w.call("action", { body: "text" })).status, 400);
  assert.equal((await w.get()).measurements[0]!.revision, 0);
  // a patient in the body is ignored: the one of the address counts
  assert.equal((await w.decide("heart_rate", "verified", cases[2]![0])).status, 200);
  assert.equal((await w.call("loader", { patientId: 2_000_000_000 })).status, 404);
  assert.equal((await w.call("loader", { patientId: "1 or 1" })).status, 404);
});

test("the same result copied into several notes is one point, and rejecting it removes them all", { skip }, async () => {
  const w = await world();
  const lab = "Lab (20/11/2026) LDL 118 HDL 50";
  for (const [objective, day] of [[lab, "2026-12-01"], [`BEG. ${lab}`, "2026-12-05"], ["Lab (20/11/2026) LDL 118", "2026-12-10"]] as const) {
    await w.enrich((await w.note(objective, day)).id);
  }
  const before = await w.get();
  assert.deepEqual(kinds(before), ["hdl_cholesterol", "ldl_cholesterol"]);
  assert.equal(before.measurements[0]!.effectiveAt, "2026-11-20T12:00:00.000Z");
  assert.equal((await w.decide("ldl_cholesterol", "rejected")).status, 200);
  assert.deepEqual(kinds(await w.get()), ["hdl_cholesterol"]);

  // the same number in two consultations is two measurements
  await w.enrich((await w.note("Peso 72 kg", "2026-12-01")).id);
  await w.enrich((await w.note("Peso 72 kg", "2026-12-05")).id);
  assert.equal((await w.get()).measurements.filter((item) => item.kind === "body_weight").length, 2);
  // and so is one repeated in the same consultation
  await w.enrich((await w.note("PA 120x80. Após repouso, PA 120x80", "2026-12-06")).id);
  assert.equal((await w.get()).measurements.filter((item) => item.kind === "blood_pressure").length, 2);
});

test("notes not read yet are announced only when reading is on; failures always", { skip }, async () => {
  const w = await world();
  const { env } = await import("~/lib/env.server");
  const note = await w.note("FC 80 bpm");
  assert.deepEqual(await w.get(), { enabled: false, incomplete: 0, measurements: [], pending: 0 });
  env.ENRICHMENT_ENABLED = true;
  try {
    assert.equal((await w.get()).pending, 1);
    await w.enrich(note.id);
    assert.equal((await w.get()).pending, 0);
  } finally {
    env.ENRICHMENT_ENABLED = false;
  }
  await w.prisma.enrichmentMark.update({ data: { failureCode: "content_invalid", outcome: "failed" }, where: { sourceVersionId: note.id } });
  assert.equal((await w.get()).incomplete, 1);
});
