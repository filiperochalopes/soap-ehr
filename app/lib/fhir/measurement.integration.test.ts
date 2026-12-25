import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

/** The FHIR routes of the measurements against a REAL PostgreSQL (see enrich.integration.test.ts for when it runs). */
const url = process.env.INTEGRATION_DATABASE_URL;
const skip = url ? false : "INTEGRATION_DATABASE_URL is not set";

if (url) {
  assert.match(new URL(url).hostname, /^(localhost|127\.0\.0\.1)$/, "integration tests only run against localhost");
  process.env.DATABASE_URL = url;
  process.env.API_DRY_RUN = "false";
}

const TAG = `it-fhir-${process.pid}`;
type Answer = { body: any; headers: Headers; status: number };

async function world() {
  const { prisma } = await import("~/lib/prisma.server");
  const { addTokenToUser } = await import("~/lib/auth.server");
  const { createSoapComposition } = await import("~/lib/ehr/compositions.server");
  const { enrichNote } = await import("~/lib/enrichment/enrich.server");
  const { getPatientMeasurements } = await import("~/lib/enrichment/measurements.server");
  const { recordExtractionReview } = await import("~/lib/enrichment/review.server");
  const routes: Array<[RegExp, { loader: (args: any) => Promise<Response> }]> = [
    [/^\/fhir\/Observation$/, await import("~/routes/fhir.Observation")],
    [/^\/fhir\/Observation\/(?<id>[^/]+)$/, await import("~/routes/fhir.Observation.$id")],
    [/^\/fhir\/Observation\/(?<id>[^/]+)\/_history\/(?<vid>[^/]+)$/, await import("~/routes/fhir.Observation.$id._history.$vid")],
    [/^\/fhir\/Provenance$/, await import("~/routes/fhir.Provenance")],
    [/^\/fhir\/Provenance\/(?<id>[^/]+)$/, await import("~/routes/fhir.Provenance.$id")],
    [/^\/fhir\/Composition\/(?<id>[^/]+)$/, await import("~/routes/fhir.Composition.$id")],
    [/^\/fhir\/Encounter\/(?<id>[^/]+)$/, await import("~/routes/fhir.Encounter.$id")],
    [/^\/fhir\/(?:CodeSystem|StructureDefinition|ValueSet)\/(?<id>[^/]+)$/, await import("~/routes/fhir.conformance.$id")],
  ];
  const author = await prisma.authUser.create({ data: { crm: `${TAG}-${randomUUID().slice(0, 8)}`, crmUf: "BA", fullName: "Dra. Sintética" } });
  const token = async (scope: "agent" | "full" | "reminders" | "report") => (await addTokenToUser(author.id, scope)).rawToken;
  const full = await token("full");
  const get = async (address: string, secret: string | null = full): Promise<Answer> => {
    const target = new URL(address, "http://ehr.test");
    const found = routes.map(([pattern, route]) => ({ match: pattern.exec(target.pathname), route })).find(({ match }) => match);
    assert.ok(found, `no route for ${address}`);
    const request = new Request(target, { headers: secret ? { authorization: ["Bearer", secret].join(" ") } : {} });
    try {
      const response = await found.route.loader({ params: { ...found.match!.groups }, request });
      return { body: await response.json(), headers: response.headers, status: response.status };
    } catch (thrown) {
      assert.ok(thrown instanceof Response);
      return { body: null, headers: thrown.headers, status: thrown.status };
    }
  };
  const patient = (data: Record<string, unknown> = {}) =>
    prisma.patient.create({ data: { birthDate: new Date("1990-01-01"), gender: "female", name: `${TAG} Zoelma`, ...data } });
  const owner = await patient();
  const note = async (objective: string, day = "2026-12-01", patientId = owner.id) => {
    const created = (await createSoapComposition({
      assessment: "", authorUserId: author.id, encounteredAt: new Date(`${day}T13:00:00Z`), objective, patientId, plan: "", subjective: "",
    }))!;
    assert.notEqual((await enrichNote(created.id, { apply: true })).outcome, "failed");
    return created;
  };
  const decide = async (kind: string, decision: "rejected" | "verified") => {
    const item = (await getPatientMeasurements(owner.id)).measurements.find((candidate) => candidate.kind === kind)!;
    await recordExtractionReview(
      { compositionVersionId: item.compositionVersionId, decision, expectedRevision: item.review!.revision, idempotencyKey: randomUUID(), observationId: item.id, patientId: owner.id },
      { scope: "full", userId: author.id },
    );
  };
  const search = async (query = "") => (await get(`/fhir/Observation?patient=${owner.id}${query}`)).body;
  return { author, decide, get, note, owner, patient, prisma, search, token };
}

const observations = (bundle: any) => bundle.entry.filter((entry: any) => entry.search.mode === "match").map((entry: any) => entry.resource);
const summary = (bundle: any) => Object.fromEntries(observations(bundle).map((item: any) => [item.code.text, item.status]));
const idOf = (bundle: any, label: string) => observations(bundle).find((item: any) => item.code.text === label).id as string;
const WEIGHT = "Peso";
const HEIGHT = "Altura";
const PRESSURE = "Pressão arterial";
const BMI = "Índice de massa corporal";

test("reference scenario: extract, verify the pressure, reject the weight, process again", { skip }, async () => {
  const w = await world();
  const created = await w.note("PA 130x85, peso 72 kg, altura 1,67 m");
  const start = await w.search();
  assert.deepEqual(summary(start), { [BMI]: "preliminary", [HEIGHT]: "preliminary", [PRESSURE]: "preliminary", [WEIGHT]: "preliminary" });
  assert.equal(start.total, 4);
  const [weight, bmi, height, pressure] = [WEIGHT, BMI, HEIGHT, PRESSURE].map((label) => idOf(start, label));

  await w.decide("blood_pressure", "verified");
  assert.deepEqual(summary(await w.search()), { [BMI]: "preliminary", [HEIGHT]: "preliminary", [PRESSURE]: "final", [WEIGHT]: "preliminary" });
  assert.deepEqual(summary(await w.search("&status=final")), { [PRESSURE]: "final" });
  assert.equal((await w.search()).total, 4, "a decision is not a new event");

  await w.decide("body_weight", "rejected");
  const after = { [HEIGHT]: "preliminary", [PRESSURE]: "final" };
  assert.deepEqual(summary(await w.search()), after);
  for (const id of [weight, bmi]) {
    const gone = await w.get(`/fhir/Observation/${id}`);
    assert.deepEqual([gone.status, gone.body.resourceType], [410, "OperationOutcome"]);
    assert.equal((await w.get(`/fhir/Observation/${id}/_history/1`)).body.status, "preliminary", "what was served before can still be read");
    assert.equal((await w.get(`/fhir/Observation/${id}/_history/2`)).status, 410);
  }
  assert.equal((await w.get(`/fhir/Observation/${height}`)).status, 200);

  await w.prisma.enrichmentMark.delete({ where: { sourceVersionId: created.id } });
  const { enrichNote } = await import("~/lib/enrichment/enrich.server");
  assert.equal((await enrichNote(created.id, { apply: true })).outcome, "unchanged");
  assert.deepEqual(summary(await w.search()), after);
  assert.equal(idOf(await w.search(), PRESSURE), pressure);
});

test("a measurement that had been final and is rejected answers entered-in-error, without the value", { skip }, async () => {
  const w = await world();
  await w.note("peso 72 kg, altura 1,67 m");
  const start = await w.search();
  await w.decide("body_weight", "verified");
  await w.decide("body_height", "verified");
  assert.equal(summary(await w.search())[BMI], "final", "calculated from verified inputs");
  await w.decide("body_weight", "rejected");
  for (const label of [WEIGHT, BMI]) {
    const { body, headers, status } = await w.get(`/fhir/Observation/${idOf(start, label)}`);
    assert.deepEqual([status, body.status, body.valueQuantity], [200, "entered-in-error", undefined], label);
    assert.equal(headers.get("etag"), `W/"${body.meta.versionId}"`);
  }
  assert.deepEqual(summary(await w.search()), { [HEIGHT]: "final" });
});

test("a corrected note withdraws what was read from it, and a copy is not a second result", { skip }, async () => {
  const w = await world();
  const lab = "Lab (20/11/2026) LDL 118";
  await w.note(lab, "2026-12-01");
  const first = observations(await w.search())[0];
  assert.deepEqual([first.effectiveDateTime, first.encounter], ["2026-11-20", undefined]);
  await w.note(lab, "2026-12-05");
  assert.equal((await w.search()).total, 1);

  const weighed = await w.note("peso 80 kg", "2026-12-06");
  const weight = idOf(await w.search(), WEIGHT);
  const { id, sourceMetadata: _metadata, ...row } = await w.prisma.compositionVersion.findUniqueOrThrow({ where: { id: weighed.id } });
  await w.prisma.compositionVersion.create({
    data: { ...row, content: row.content as object, fhirCompositionId: `soap-note-${randomUUID()}`, precedingVersionId: id, versionNumber: 2 },
  });
  assert.equal((await w.get(`/fhir/Observation/${weight}`)).status, 410);
  const bundle = await w.search();
  assert.equal(summary(bundle)[WEIGHT], undefined);
  const outcome = bundle.entry.find((entry: any) => entry.search.mode === "outcome");
  assert.match(outcome.resource.issue[0].details.text, /not read for measurements: 1\./, "the corrected note was not read yet, and that is said");
});

test("every reference resolves, to the same patient", { skip }, async () => {
  const w = await world();
  await w.note("PA 130x85, peso 72 kg, altura 1,67 m");
  await w.decide("body_weight", "verified");
  const bundle = await w.search();
  const references: string[] = [];
  for (const item of observations(bundle)) {
    assert.equal(item.subject.reference, `Patient/${w.owner.id}`);
    const provenances = (await w.get(`/fhir/Provenance?target=Observation/${item.id}`)).body;
    assert.equal(provenances.total, item.code.text === WEIGHT ? 2 : 1, item.code.text);
    references.push(item.encounter.reference, ...(item.derivedFrom ?? []).map((link: any) => link.reference));
    for (const { resource } of provenances.entry) {
      assert.deepEqual((await w.get(`/fhir/Provenance/${resource.id}`)).body, resource);
      references.push(resource.target[0].reference, ...resource.entity.map((entity: any) => entity.what.reference));
    }
    for (const { url: canonical } of item.extension) {
      assert.equal((await w.get(new URL(canonical).pathname)).body.url, canonical);
    }
  }
  assert.ok(references.length > 10);
  for (const reference of new Set(references)) {
    const { body, status } = await w.get(`/fhir/${reference}`);
    assert.deepEqual([status, body.subject.reference], [200, `Patient/${w.owner.id}`], reference);
  }
});

test("pages have stable links and never repeat or skip", { skip }, async () => {
  const w = await world();
  for (const day of ["01", "02", "03", "04", "05"]) {
    await w.note("peso 72 kg", `2026-12-${day}`);
  }
  const days: string[] = [];
  let next: string | undefined = `http://ehr.test/fhir/Observation?patient=${w.owner.id}&code=29463-7&_count=2`;
  while (next) {
    const { body }: Answer = await w.get(next);
    assert.equal(body.total, 5);
    days.push(...observations(body).map((item: any) => item.effectiveDateTime.slice(0, 10)));
    next = body.link.find((link: any) => link.relation === "next")?.url;
    assert.ok(days.length <= 5);
  }
  assert.deepEqual(days, ["2026-12-05", "2026-12-04", "2026-12-03", "2026-12-02", "2026-12-01"]);
  assert.deepEqual((await w.search("&_count=5")).link.map((link: any) => link.relation), ["self"], "a full last page has nothing after it");
});

test("a merged registration leads to the surviving patient, and nobody else's data comes along", { skip }, async () => {
  const w = await world();
  const old = await w.patient({ active: false, mergedIntoPatientId: w.owner.id });
  const stranger = await w.patient();
  await w.note("peso 72 kg", "2026-12-01", old.id);
  await w.note("peso 71 kg", "2026-12-02");
  await w.note("peso 99 kg", "2026-12-01", stranger.id);
  for (const id of [old.id, w.owner.id]) {
    const found = observations((await w.get(`/fhir/Observation?patient=${id}`)).body);
    assert.deepEqual(found.map((item: any) => [item.valueQuantity.value, item.subject.reference]), [71, 72].map((value) => [value, `Patient/${w.owner.id}`]));
  }
});

test("the contract of the note stays, bad requests are refused and only a full token gets in", { skip }, async () => {
  const w = await world();
  const created = await w.note("FC 80 bpm");
  const legacy = (await w.get(`/fhir/Observation/soap-observation-${created.id}`)).body;
  assert.deepEqual([legacy.status, legacy.valueString, legacy.extension], ["final", "FC 80 bpm", undefined]);
  const id = observations(await w.search())[0].id;
  for (const [address, status] of [
    ["/fhir/Observation", 400], ["/fhir/Observation?patient=x", 400], [`/fhir/Observation?patient=${w.owner.id}&date=ontem`, 400], ["/fhir/Provenance", 400],
    ["/fhir/Provenance?target=Observation/soap-observation-1", 400], [`/fhir/Observation/measurement-${randomUUID()}`, 404], ["/fhir/Observation/measurement-x'%5D", 404],
    [`/fhir/Observation/${id}/_history/0`, 404], [`/fhir/Observation/${id}/_history/2`, 404], [`/fhir/Observation/${id}/_history/1x`, 404],
    ["/fhir/Observation/soap-observation-1/_history/1", 404], ["/fhir/Provenance/review-x", 404], [`/fhir/Provenance/extraction-${randomUUID()}`, 404], ["/fhir/ValueSet/x", 404],
  ] as const) {
    const answer = await w.get(address);
    assert.deepEqual([answer.status, answer.body.resourceType], [status, "OperationOutcome"], address);
  }
  assert.equal((await w.get("/fhir/Observation?patient=2000000")).body.total, 0);
  const secrets = [null, await w.token("agent"), await w.token("report"), await w.token("reminders")];
  for (const secret of secrets) {
    for (const address of [`/fhir/Observation?patient=${w.owner.id}`, `/fhir/Observation/${id}`, `/fhir/Observation/${id}/_history/1`, `/fhir/Provenance?target=Observation/${id}`, "/fhir/Provenance/x", "/fhir/ValueSet/x"]) {
      assert.equal((await w.get(address, secret)).status, 401, address);
    }
  }
  assert.equal((await w.get(`/fhir/Observation?patient=${w.owner.id}`)).headers.get("cache-control"), "no-store");
});
