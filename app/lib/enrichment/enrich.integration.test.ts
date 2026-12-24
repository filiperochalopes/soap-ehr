import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { parseBackfillArgs } from "../../../scripts/enrich-backfill-args";
import { ENRICHMENT_RULES } from "./plan.server";

/**
 * Integration test of the enrichment against a REAL PostgreSQL. It runs only when INTEGRATION_DATABASE_URL points at a
 * disposable localhost database that already has the migrations applied (see reminders.integration.test.ts). Decisions
 * are append-only, so the rows it creates stay there; every run uses its own patients.
 */
const url = process.env.INTEGRATION_DATABASE_URL;
const skip = url ? false : "INTEGRATION_DATABASE_URL is not set";

if (url) {
  assert.match(new URL(url).hostname, /^(localhost|127\.0\.0\.1)$/, "integration tests only run against localhost");
  process.env.DATABASE_URL = url;
  process.env.API_DRY_RUN = "false";
}

const TAG = `it-enrich-${process.pid}`;
const OBJECTIVE = "PA 130x85 mmHg, peso 72 kg, altura 1,67 m";

async function world() {
  const { prisma } = await import("~/lib/prisma.server");
  const compositions = await import("~/lib/ehr/compositions.server");
  const enrich = await import("./enrich.server");
  const { getPatientMeasurements } = await import("./measurements.server");
  const { recordExtractionReview } = await import("./review.server");

  const user = () => prisma.authUser.create({ data: { crm: `${TAG}-${randomUUID().slice(0, 8)}`, crmUf: "BA", fullName: "Synthetic" } });
  const author = await user();
  const patient = (extra: { mergedIntoPatientId?: number } = {}) =>
    prisma.patient.create({ data: { birthDate: new Date("1990-01-01"), gender: "female", name: `${TAG} Zoelma Idenor`, ...extra } });
  const owner = await patient();

  const soap = async (objective: string, options: { appointmentId?: number; patientId?: number } = {}) => {
    const note = await compositions.createSoapComposition({
      appointmentId: options.appointmentId,
      assessment: "PA 999x999",
      authorUserId: author.id,
      encounteredAt: new Date("2026-03-12T13:05:00Z"),
      objective,
      patientId: options.patientId ?? owner.id,
      plan: "Meta: FC 70",
      subjective: "PA 180x110",
    });
    return note!;
  };
  const narrative = async (text: string) =>
    (await compositions.createNarrativeComposition({
      authorUserId: author.id,
      encounteredAt: new Date("2026-03-13T13:05:00Z"),
      patientId: owner.id,
      sections: [{ text, title: "Evolução" }],
    }))!;
  /** A new version of a note, optionally with another Objective. */
  const correct = async (noteId: string, from = "", to = "") => {
    const { id, ...note } = await prisma.compositionVersion.findUniqueOrThrow({ where: { id: noteId } });
    const content = JSON.parse(JSON.stringify(note.content).replace(from, to));
    return prisma.compositionVersion.create({
      data: {
        ...note,
        content,
        contentHash: compositions.contentHash(content),
        fhirCompositionId: `${TAG}-${randomUUID()}`,
        precedingVersionId: id,
        sourceMetadata: undefined,
        versionNumber: note.versionNumber + 1,
      },
    });
  };
  const versionsOf = async (noteId: string) => {
    const note = await prisma.compositionVersion.findUniqueOrThrow({ where: { id: noteId } });
    return prisma.compositionVersion.findMany({
      orderBy: { versionNumber: "asc" },
      where: { versionedCompositionId: enrich.enrichmentCompositionId(note.versionedCompositionId) },
    });
  };
  const series = async (patientId = owner.id) => (await getPatientMeasurements(patientId)).measurements;
  const summary = async (patientId = owner.id) =>
    (await series(patientId)).map((item) => `${item.kind} ${item.values.map((value) => Math.round(value.value * 10) / 10).join("/")} ${item.reviewState}`).sort();
  const review = async (patientId: number, kind: string, decision: "rejected" | "verified", expectedRevision = 0) => {
    const item = (await series(patientId)).find((candidate) => candidate.kind === kind)!;
    await recordExtractionReview(
      { compositionVersionId: item.compositionVersionId, decision, expectedRevision, idempotencyKey: randomUUID(), observationId: item.id, patientId },
      { scope: "full", userId: author.id },
    );
    return item;
  };
  const mark = (noteId: string) => prisma.enrichmentMark.findUnique({ where: { sourceVersionId: noteId } });
  const apply = (noteId: string) => enrich.enrichNote(noteId, { apply: true });

  /** Only this test's patient: other suites keep, count and delete their own notes in the same database. */
  const backfill = (options: { apply: boolean; limit?: number }) => enrich.runBackfill({ ...options, patientId: owner.id });

  return { ...compositions, ...enrich, apply, backfill, author, correct, getPatientMeasurements, mark, narrative, owner, patient, prisma, recordExtractionReview, review, series, soap, summary, versionsOf };
}

test("a saved note gives its measurements, unreviewed and in force, with the exact evidence", { skip }, async () => {
  const w = await world();
  const note = await w.soap(OBJECTIVE);
  assert.equal((await w.apply(note.id)).outcome, "extracted");
  assert.deepEqual(await w.summary(), [
    "blood_pressure 130/85 unverified",
    "body_height 167 unverified",
    "body_mass_index 25.8 unverified",
    "body_weight 72 unverified",
  ]);
  const pressure = (await w.series()).find((item) => item.kind === "blood_pressure")!;
  assert.ok(pressure.origin === "text-extraction");
  assert.equal(pressure.sourceVersionId, note.id);
  assert.equal(OBJECTIVE.slice(pressure.evidence.start, pressure.evidence.end), "PA 130x85 mmHg");
  assert.equal(pressure.effectiveAt, "2026-03-12T13:05:00.000Z");
  assert.equal((await w.getPatientMeasurements(w.owner.id)).unreadable, 0);
});

test("the note, its author, its appointment and the agenda are exactly as they were", { skip }, async () => {
  const w = await world();
  const appointment = await w.prisma.appointment.create({
    data: { appointmentType: "Consulta", end: new Date("2026-03-12T13:30:00Z"), patientId: w.owner.id, start: new Date("2026-03-12T13:00:00Z"), status: "booked" },
  });
  const note = await w.soap(OBJECTIVE, { appointmentId: appointment.id });
  const snapshot = async () => ({
    appointments: await w.prisma.appointment.findMany({ where: { patientId: w.owner.id } }),
    note: await w.prisma.compositionVersion.findUnique({ where: { id: note.id } }),
  });
  const before = await snapshot();
  await w.apply(note.id);
  assert.deepEqual(await snapshot(), before);

  const [enrichment] = await w.versionsOf(note.id);
  assert.equal(enrichment!.appointmentId, null, "it neither closes nor counts for an appointment");
  assert.notEqual(enrichment!.composerUserId, w.author.id, "the author of the note is not the extractor");
  const extractor = await w.prisma.authUser.findUniqueOrThrow({ include: { tokens: true }, where: { id: enrichment!.composerUserId } });
  assert.deepEqual([extractor.crm, extractor.isActive, extractor.tokens.length], ["EXTRACTOR", false, 0]);
});

test("an enrichment is never a note: history, reads by id, FHIR and MCP", { skip }, async () => {
  const w = await world();
  const { getFhirStore } = await import("~/lib/fhir/store.server");
  const { prismaRecords } = await import("~/lib/mcp/records.server");
  const { prismaPatientLookup } = await import("~/lib/mcp/patient-lookup.server");
  const soap = await w.soap(OBJECTIVE);
  const narrative = await w.narrative("PA 120x80 em narrativa");
  const read = async () => ({
    fhir: (await getFhirStore().searchRelatedResources({ patient: String(w.owner.id), resourceType: "Composition" })).map((item: { id?: string }) => item.id),
    history: (await w.getPatientClinicalCompositions(w.owner.id)).map((item) => [item.id, item.kind]),
    mcp: (await prismaRecords.list(w.owner.id, { limit: 50 })).map((item) => [item.id, item.kind]),
    mcpNarrative: (await prismaRecords.list(w.owner.id, { kind: "narrative", limit: 50 })).map((item) => item.id),
    records: (await prismaPatientLookup.findById(w.owner.id))?.recordCount,
  });
  const before = await read();
  assert.equal(before.history.length, 2);
  assert.deepEqual(before.mcpNarrative, [narrative.id]);
  await w.apply(soap.id);
  assert.deepEqual(await read(), before);

  const [enrichment] = await w.versionsOf(soap.id);
  assert.equal(await w.getCompositionByVersionId(enrichment!.id), null);
  assert.equal(await w.getCompositionByFhirId(enrichment!.fhirCompositionId), null);
  for (const [type, id] of [["Composition", `soap-note-${enrichment!.id}`], ["Composition", `narrative-note-${enrichment!.id}`], ["Observation", `soap-observation-${enrichment!.id}`]] as const) {
    assert.equal(await getFhirStore().getRelatedResource(type, id), null);
  }
  assert.equal((await w.getCompositionByVersionId(soap.id))?.kind, "soap");
});

test("only the Objective of SOAP notes is read: no narrative, no other section, no enrichment of an enrichment", { skip }, async () => {
  const w = await world();
  const note = await w.soap("BEG");
  assert.equal((await w.apply(note.id)).outcome, "empty", "the Subjective and the Assessment of this note have readings");
  assert.equal((await w.mark(note.id))?.outcome, "empty", "nothing found is remembered");
  assert.deepEqual(await w.versionsOf(note.id), [], "and stores no composition");

  const narrative = await w.narrative("PA 120x80");
  assert.equal((await w.apply(narrative.id)).outcome, "skipped");
  const other = await w.soap(OBJECTIVE);
  await w.apply(other.id);
  assert.equal((await w.apply((await w.versionsOf(other.id))[0]!.id)).outcome, "skipped");
  assert.equal((await w.apply(randomUUID())).outcome, "skipped");
});

test("processing twice, or from two processes at once, gives one version", { skip }, async () => {
  const w = await world();
  const note = await w.soap(OBJECTIVE);
  const outcomes = await Promise.all([w.apply(note.id), w.apply(note.id), w.apply(note.id)]);
  assert.deepEqual(outcomes.map((item) => item.outcome).sort(), ["extracted", "skipped", "skipped"]);
  assert.equal((await w.versionsOf(note.id)).length, 1);
  assert.equal(await w.prisma.auditLog.count({ where: { entityId: (await w.versionsOf(note.id))[0]!.id } }), 1);
});

test("a rejection removes the reading and what was calculated from it, and nothing else; undoing it brings both back", { skip }, async () => {
  const w = await world();
  const note = await w.soap(OBJECTIVE);
  await w.apply(note.id);
  const weight = await w.review(w.owner.id, "body_weight", "rejected");
  assert.deepEqual(await w.summary(), ["blood_pressure 130/85 unverified", "body_height 167 unverified"]);

  await w.recordExtractionReview(
    { compositionVersionId: weight.compositionVersionId, decision: "verified", expectedRevision: 1, idempotencyKey: randomUUID(), observationId: weight.id, patientId: w.owner.id },
    { scope: "full", userId: w.author.id },
  );
  assert.deepEqual(await w.summary(), [
    "blood_pressure 130/85 unverified",
    "body_height 167 unverified",
    "body_mass_index 25.8 unverified",
    "body_weight 72 verified",
  ]);
  await w.review(w.owner.id, "body_height", "verified");
  assert.ok((await w.summary()).includes("body_mass_index 25.8 verified"), "only when both inputs are");
});

test("newer rules with the same reading keep the version, the ids and the decisions", { skip }, async () => {
  const w = await world();
  const note = await w.soap(OBJECTIVE);
  await w.apply(note.id);
  await w.review(w.owner.id, "body_weight", "rejected");
  await w.prisma.enrichmentMark.update({ data: { rulesVersion: "older" }, where: { sourceVersionId: note.id } });
  await w.backfill({ apply: true }); // finds it by itself: the rules changed
  assert.equal((await w.versionsOf(note.id)).length, 1);
  assert.equal((await w.mark(note.id))?.rulesVersion, ENRICHMENT_RULES);
  assert.deepEqual(await w.summary(), ["blood_pressure 130/85 unverified", "body_height 167 unverified"]);
});

test("newer rules that change one reading make a new version where the others keep their decisions", { skip }, async () => {
  const w = await world();
  const { buildEnrichmentComposition, readEnrichmentComposition } = await import("~/lib/ehr/templates/enrichment.server");
  const note = await w.soap(OBJECTIVE);
  await w.apply(note.id);
  await w.review(w.owner.id, "blood_pressure", "verified");
  await w.review(w.owner.id, "body_height", "rejected");

  // as if an older rule had read 7.2 kg
  const [first] = await w.versionsOf(note.id);
  const older = readEnrichmentComposition(first!.content).map((item) =>
    item.kind === "body_weight" ? { ...item, id: randomUUID(), values: [{ component: "value", unit: "kg", value: 7.2 }] } : item,
  );
  const content = buildEnrichmentComposition({ composer: { id: first!.composerUserId, name: "x" }, encounteredAt: first!.encounteredAt, measurements: older });
  await w.prisma.compositionVersion.update({ data: { content }, where: { id: first!.id } });
  await w.prisma.enrichmentMark.update({ data: { rulesVersion: "older" }, where: { sourceVersionId: note.id } });

  assert.equal((await w.apply(note.id)).outcome, "extracted");
  const versions = await w.versionsOf(note.id);
  assert.deepEqual(versions.map((item) => [item.versionNumber, item.precedingVersionId]), [[1, null], [2, first!.id]]);
  assert.deepEqual(await w.summary(), ["blood_pressure 130/85 verified", "body_weight 72 unverified"], "the rejected height is still out, the new weight is unreviewed");

  const next = await w.review(w.owner.id, "blood_pressure", "rejected", 1);
  assert.equal(next.review?.revision, 1, "the trail goes on across versions");
});

test("a corrected note withdraws its measurements at once, and the new text brings its own", { skip }, async () => {
  const w = await world();
  const note = await w.soap(OBJECTIVE);
  await w.apply(note.id);
  await w.review(w.owner.id, "blood_pressure", "verified");

  const second = await w.correct(note.id, "130x85", "120x80");
  assert.deepEqual(await w.summary(), [], "not processed yet: nothing stale is shown");
  assert.equal((await w.apply(note.id)).outcome, "skipped", "the old version is no longer a source");
  await w.apply(second.id);
  assert.ok((await w.summary()).includes("blood_pressure 120/80 unverified"), "a decision on the other version is not inherited");

  const third = await w.correct(second.id, OBJECTIVE.replace("130x85", "120x80"), "BEG");
  assert.equal((await w.apply(third.id)).outcome, "empty");
  assert.deepEqual(await w.summary(), []);
  assert.deepEqual((await w.versionsOf(note.id)).map((item) => item.versionNumber), [1, 2, 3], "one line of versions, the last one empty");
});

test("a version corrected before it was ever processed is not a source", { skip }, async () => {
  const w = await world();
  const note = await w.soap(OBJECTIVE);
  await w.correct(note.id, "130x85", "120x80");
  assert.equal((await w.apply(note.id)).outcome, "skipped");
  assert.equal(await w.mark(note.id), null);
});

test("a note whose stored integrity no longer matches shows nothing", { skip }, async () => {
  const w = await world();
  const note = await w.soap(OBJECTIVE);
  await w.apply(note.id);
  await w.prisma.compositionVersion.update({ data: { contentHash: "f".repeat(64) }, where: { id: note.id } });
  assert.deepEqual(await w.summary(), []);
});

test("the measurements of a merged patient are read from the survivor", { skip }, async () => {
  const w = await world();
  const merged = await w.patient({ mergedIntoPatientId: w.owner.id });
  const note = await w.soap("FC 80 bpm", { patientId: merged.id });
  await w.apply(note.id);
  assert.deepEqual(await w.summary(), ["heart_rate 80 unverified"]);
  await w.review(w.owner.id, "heart_rate", "verified");
  assert.deepEqual(await w.summary(), ["heart_rate 80 verified"]);
  assert.deepEqual(await w.summary((await w.patient()).id), []);
});

test("a failure is marked with a code only, keeps the note and is retried a limited number of times", { skip }, async () => {
  const w = await world();
  const note = await w.soap(OBJECTIVE);
  const { content } = await w.prisma.compositionVersion.findUniqueOrThrow({ where: { id: note.id } });
  await w.prisma.compositionVersion.update({ data: { content: { broken: "Zoelma Idenor" } }, where: { id: note.id } });
  for (const attempts of [1, 2, 3]) {
    assert.equal((await w.backfill({ apply: true })).notes.failed, 1);
    const mark = await w.mark(note.id);
    assert.deepEqual([mark?.outcome, mark?.failureCode, mark?.attempts], ["failed", "content_invalid", attempts]);
  }
  await w.backfill({ apply: true });
  assert.equal((await w.mark(note.id))?.attempts, 3, "given up until the rules change");
  await w.prisma.compositionVersion.update({ data: { content: content as object }, where: { id: note.id } });
  assert.equal((await w.apply(note.id)).outcome, "extracted", "an explicit attempt still works");
  assert.equal((await w.mark(note.id))?.failureCode, null);
});

test("an unreadable enrichment is counted, never silently missing", { skip }, async () => {
  const w = await world();
  const note = await w.soap(OBJECTIVE);
  await w.apply(note.id);
  await w.prisma.compositionVersion.update({ data: { content: {} }, where: { id: (await w.versionsOf(note.id))[0]!.id } });
  assert.deepEqual(await w.getPatientMeasurements(w.owner.id), { measurements: [], unreadable: 1 });
});

test("backfill: the rehearsal writes nothing, and an interrupted run resumes to the same result", { skip }, async () => {
  const w = await world();
  const notes = [await w.soap(OBJECTIVE), await w.soap("FC 80 bpm, FR 18"), await w.soap("BEG")];
  const written = async () => ({
    marks: await w.prisma.enrichmentMark.findMany({ orderBy: { sourceVersionId: "asc" }, where: { sourceVersionId: { in: notes.map((note) => note.id) } } }),
    versions: await w.prisma.compositionVersion.count({ where: { versionedComposition: { ehr: { patientId: w.owner.id } } } }),
  });

  const rehearsal = await w.backfill({ apply: false });
  assert.deepEqual(await written(), { marks: [], versions: 3 });
  assert.equal(rehearsal.mode, "dry-run");
  assert.deepEqual(rehearsal.notes, { empty: 1, extracted: 2, failed: 0, skipped: 0, unchanged: 0 });
  assert.equal(rehearsal.measurements.body_mass_index!.created, 1);
  assert.deepEqual(rehearsal.skipped, { respiratory_rate: { ambiguous: 1, context: 0, implausible: 0 } });

  const first = await w.backfill({ apply: true, limit: 1 });
  assert.equal(Object.values(first.notes).reduce((sum, value) => sum + value, 0), 1, "the limit counts notes");
  const rest = await w.backfill({ apply: true });
  const result = { ...(await written()), series: await w.series() };
  assert.deepEqual(result.marks.map((item) => item.outcome).sort(), ["empty", "extracted", "extracted"]);
  assert.equal(result.versions, 5);
  assert.equal(result.series.length, 5);

  assert.deepEqual((await w.backfill({ apply: true })).notes, { empty: 0, extracted: 0, failed: 0, skipped: 0, unchanged: 0 });
  assert.deepEqual({ ...(await written()), series: await w.series() }, result, "nothing is processed twice");
  assert.equal(/Zoelma|130x85|mmHg/.test(JSON.stringify([rehearsal, first, rest])), false);
});

test("the enrichment composition and its audit carry no text of the note and no name", { skip }, async () => {
  const w = await world();
  const note = await w.soap(`${OBJECTIVE}. Aferido por Vilmar`);
  await w.apply(note.id);
  const [version] = await w.versionsOf(note.id);
  const audit = await w.prisma.auditLog.findMany({ where: { entityId: version!.id } });
  const written = JSON.stringify([version, audit]);
  assert.match(written, /blood_pressure/);
  for (const fragment of ["Zoelma", "Idenor", "Vilmar", "130x85", "Synthetic", "Aferido"]) {
    assert.equal(written.includes(fragment), false, fragment);
  }
});

test("scheduling is off by default and never throws at the caller", { skip }, async () => {
  const w = await world();
  const { env } = await import("~/lib/env.server");
  const { scheduleEnrichment } = await import("./schedule.server");
  const note = await w.soap(OBJECTIVE);
  assert.equal(env.ENRICHMENT_ENABLED, false);
  scheduleEnrichment(note.id);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(await w.mark(note.id), null);

  const dryRun = env.API_DRY_RUN;
  env.ENRICHMENT_ENABLED = true;
  env.API_DRY_RUN = true; // only about the FHIR API: a note saved in the interface is really saved
  try {
    assert.equal(scheduleEnrichment(note.id), undefined);
    assert.equal(await w.mark(note.id), null, "the caller goes on before anything is processed");
    for (let i = 0; i < 50 && !(await w.mark(note.id)); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal((await w.mark(note.id))?.outcome, "extracted");
  } finally {
    env.API_DRY_RUN = dryRun;
    env.ENRICHMENT_ENABLED = false;
  }
});

test("backfill arguments: only --apply writes, and anything unknown is refused", () => {
  assert.deepEqual(parseBackfillArgs([]), { apply: false, limit: undefined });
  assert.deepEqual(parseBackfillArgs(["--dry-run"]), { apply: false, limit: undefined });
  assert.deepEqual(parseBackfillArgs(["--apply", "--limit", "20"]), { apply: true, limit: 20 });
  for (const bad of [["--aply"], ["--apply", "--dry-run"], ["--apply", "--limit"], ["--limit", "0"], ["--limit", "-1"], ["--limit", "2", "--limit", "3"], ["apply"]]) {
    assert.equal(parseBackfillArgs(bad), null, bad.join(" "));
  }
});
