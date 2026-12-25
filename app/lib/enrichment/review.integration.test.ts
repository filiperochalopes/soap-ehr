import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { ReviewFailure, UNREVIEWED, type ReviewFailureCode } from "./review";

/**
 * Integration test of the review decisions against a REAL PostgreSQL. It runs only when INTEGRATION_DATABASE_URL points
 * at a localhost database that already has the migrations applied (see reminders.integration.test.ts). The review table
 * is append-only, so the rows this test creates stay in that disposable database; every run uses its own ids.
 */
const url = process.env.INTEGRATION_DATABASE_URL;
const skip = url ? false : "INTEGRATION_DATABASE_URL is not set";

if (url) {
  assert.match(new URL(url).hostname, /^(localhost|127\.0\.0\.1)$/, "integration tests only run against localhost");
  process.env.DATABASE_URL = url;
  process.env.API_DRY_RUN = "false";
}

const TAG = `it-review-${process.pid}`;
let sequence = 0;
const nextKey = () => `${TAG}-key-${(sequence += 1)}-${randomUUID().slice(0, 8)}`;

async function world() {
  const { prisma } = await import("~/lib/prisma.server");
  const { createSoapComposition } = await import("~/lib/ehr/compositions.server");
  const { enrichmentCompositionId, enrichNote } = await import("./enrich.server");
  const { readEnrichmentComposition } = await import("~/lib/ehr/templates/enrichment.server");
  const { recordExtractionReview, resolveReviewStates } = await import("./review.server");

  const user = (suffix: string, isActive = true) =>
    prisma.authUser.create({ data: { crm: `${TAG}-${suffix}-${randomUUID().slice(0, 6)}`, crmUf: "BA", fullName: `Synthetic ${suffix}`, isActive } });
  const patient = (name: string, extra: { mergedIntoPatientId?: number } = {}) =>
    prisma.patient.create({ data: { birthDate: new Date("1990-01-01"), gender: "female", name: `${TAG} ${name}`, ...extra } });

  /** The current enrichment of a note, as a reader would find it. */
  async function enrichmentOf(noteId: string) {
    assert.notEqual((await enrichNote(noteId, { apply: true })).outcome, "failed");
    const note = await prisma.compositionVersion.findUniqueOrThrow({ where: { id: noteId } });
    const current = await prisma.compositionVersion.findFirstOrThrow({
      where: { followingVersions: { none: {} }, versionedCompositionId: enrichmentCompositionId(note.versionedCompositionId) },
    });
    return { id: current.id, ids: readEnrichmentComposition(current.content).map((item) => item.id), noteId };
  }

  /** The enrichment of a new note with that many heart rates in its Objective. */
  async function version(input: { authorId: number; objective?: string; observations: number; patientId: number }) {
    const objective = input.objective ?? Array.from({ length: input.observations }, (_, index) => `FC ${60 + index} bpm`).join(". ");
    const note = await createSoapComposition({
      assessment: "",
      authorUserId: input.authorId,
      encounteredAt: new Date("2026-03-12T13:00:00Z"),
      objective,
      patientId: input.patientId,
      plan: "",
      subjective: "",
    });
    return enrichmentOf(note!.id);
  }

  /** Corrects a note: the same text in a new version, not yet processed. */
  async function correctNote(noteId: string) {
    const { id, ...note } = await prisma.compositionVersion.findUniqueOrThrow({ where: { id: noteId } });
    return prisma.compositionVersion.create({
      data: {
        ...note,
        content: note.content as object,
        fhirCompositionId: `${TAG}-${randomUUID()}`,
        id: randomUUID(),
        precedingVersionId: id,
        sourceMetadata: undefined,
        versionNumber: note.versionNumber + 1,
      },
    });
  }

  const reviewer = async () => ({ scope: "full" as const, userId: (await user("reviewer")).id });
  const request = (target: { id: string; ids?: string[] }, patientId: number, overrides: Record<string, unknown> = {}) => ({
    compositionVersionId: target.id,
    decision: "verified" as const,
    expectedRevision: 0,
    idempotencyKey: nextKey(),
    observationId: target.ids?.[0] ?? "obs-1",
    patientId,
    ...overrides,
  });
  const failure = async (promise: Promise<unknown>): Promise<ReviewFailure> => {
    try {
      await promise;
    } catch (error) {
      assert.ok(error instanceof ReviewFailure, "expected a ReviewFailure");
      return error;
    }
    return assert.fail("expected the request to be refused");
  };
  const refusedWith = async (promise: Promise<unknown>, code: ReviewFailureCode) => assert.equal((await failure(promise)).code, code);
  const count = (compositionVersionId: string) => prisma.extractionReview.count({ where: { compositionVersionId } });

  return { correctNote, count, enrichmentOf, failure, prisma, patient, recordExtractionReview, refusedWith, request, resolveReviewStates, reviewer, user, version };
}

test("verifying records one event, derives the state and audits it", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 2, patientId: owner.id });
  const actor = await w.reviewer();

  const before = await w.resolveReviewStates([target.ids[0]!]);
  assert.deepEqual([...before.values()], [UNREVIEWED], "no review: unverified, and reading wrote nothing");
  assert.equal(await w.count(target.id), 0);

  const result = await w.recordExtractionReview(w.request(target, owner.id), actor);
  assert.equal(result.replayed, false);
  assert.equal(result.review.state, "verified");
  assert.equal(result.review.revision, 1);

  const states = await w.resolveReviewStates(target.ids);
  assert.deepEqual([...states.values()].map((review) => review.state), ["verified", "unverified"], "only the decided point changed");

  const stored = await w.prisma.extractionReview.findFirstOrThrow({ where: { compositionVersionId: target.id } });
  assert.equal(stored.reviewerUserId, actor.userId, "the actor comes from the server, not the request");
  assert.ok(Math.abs(stored.decidedAt.getTime() - Date.now()) < 60_000, "the time is the server's");
  const audit = await w.prisma.auditLog.findMany({ where: { entityId: stored.id } });
  assert.equal(audit.length, 1);
  assert.equal(audit[0]?.userId, actor.userId);
  assert.deepEqual(audit[0]?.metadata, { compositionVersionId: target.id, decision: "verified", observationId: target.ids[0], revision: 1 });
});

test("a clinician who did not write the note can review it", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const result = await w.recordExtractionReview(w.request(target, owner.id), await w.reviewer());
  assert.equal(result.review.state, "verified");
  assert.notEqual(result.review.revision, 0);
});

test("a repeated request returns the original result and writes nothing more", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const actor = await w.reviewer();
  const request = w.request(target, owner.id);

  const first = await w.recordExtractionReview(request, actor);
  const again = await w.recordExtractionReview(request, actor);
  assert.equal(again.replayed, true);
  assert.equal(again.id, first.id);
  assert.deepEqual(again.review, first.review);
  assert.equal(await w.count(target.id), 1);
  assert.equal(await w.prisma.auditLog.count({ where: { entityId: first.id } }), 1);

  await w.refusedWith(w.recordExtractionReview({ ...request, decision: "rejected" }, actor), "idempotency_conflict");
  await w.refusedWith(w.recordExtractionReview({ ...request, observationId: "obs-9" }, actor), "idempotency_conflict");
  await w.refusedWith(w.recordExtractionReview({ ...request, expectedRevision: 3 }, actor), "idempotency_conflict");
  assert.equal(await w.count(target.id), 1);
});

test("a replay still answers after the version has been superseded", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const actor = await w.reviewer();
  const request = w.request(target, owner.id);
  const first = await w.recordExtractionReview(request, actor);
  await w.enrichmentOf((await w.correctNote(target.noteId)).id);
  assert.equal((await w.recordExtractionReview(request, actor)).id, first.id);
});

test("two sessions deciding at once: one wins, the other gets a conflict and nothing is overwritten", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const [a, b] = [await w.reviewer(), await w.reviewer()];

  // the first transaction is held open, after its insert, until the second request has been made
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held = () => {};
  const isHeld = new Promise<void>((resolve) => (held = resolve));
  const { writeAuditLog } = await import("~/lib/audit.server");
  const first = w.recordExtractionReview(w.request(target, owner.id, { decision: "verified" }), a, {
    audit: async (client, input) => {
      await writeAuditLog(client, input);
      held();
      await gate;
    },
  });
  await isHeld;
  const second = w.recordExtractionReview(w.request(target, owner.id, { decision: "rejected" }), b);
  await new Promise((resolve) => setTimeout(resolve, 300)); // long enough for the second to reach the lock or the insert
  release();
  const outcomes = await Promise.allSettled([first, second]);
  const won = outcomes.filter((outcome) => outcome.status === "fulfilled");
  const lost = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
  assert.equal(won.length, 1);
  assert.equal(lost.length, 1);
  assert.ok(lost[0]!.reason instanceof ReviewFailure && lost[0]!.reason.code === "conflict");
  assert.equal(lost[0]!.reason.current?.revision, 1, "the conflict carries the winner's state");
  assert.equal(await w.count(target.id), 1);
});

test("a stale expected revision is a conflict that reports the current state", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const actor = await w.reviewer();
  await w.recordExtractionReview(w.request(target, owner.id), actor);

  const stale = await w.failure(w.recordExtractionReview(w.request(target, owner.id, { decision: "rejected", expectedRevision: 0 }), actor));
  assert.equal(stale.code, "conflict");
  assert.deepEqual(stale.current?.state, "verified");
  assert.equal(stale.current?.revision, 1);

  await w.refusedWith(w.recordExtractionReview(w.request(target, owner.id, { decision: "rejected", expectedRevision: 5 }), actor), "conflict");
  assert.equal(await w.count(target.id), 1);
});

test("a decision can be rectified by a new event; repeating the current one is refused", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const actor = await w.reviewer();
  await w.recordExtractionReview(w.request(target, owner.id), actor);

  const same = await w.failure(w.recordExtractionReview(w.request(target, owner.id, { decision: "verified", expectedRevision: 1 }), actor));
  assert.equal(same.code, "unchanged");

  const rejected = await w.recordExtractionReview(w.request(target, owner.id, { decision: "rejected", expectedRevision: 1 }), actor);
  assert.equal(rejected.review.state, "rejected");
  assert.equal(rejected.review.revision, 2);
  const restored = await w.recordExtractionReview(w.request(target, owner.id, { decision: "verified", expectedRevision: 2 }), actor);
  assert.equal(restored.review.revision, 3);
  assert.equal(await w.count(target.id), 3, "the trail keeps every decision");
});

test("a version of another patient is not found, and nothing is written", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const stranger = await w.patient("stranger");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  await w.refusedWith(w.recordExtractionReview(w.request(target, stranger.id), await w.reviewer()), "not_found");
  assert.equal(await w.count(target.id), 0);
  await w.refusedWith(w.recordExtractionReview(w.request({ id: randomUUID() }, owner.id), await w.reviewer()), "not_found");
});

test("a merged patient and its destination are the same patient for a review", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const destination = await w.patient("destination");
  const merged = await w.patient("merged", { mergedIntoPatientId: destination.id });
  const target = await w.version({ authorId: author.id, observations: 1, patientId: merged.id });
  const result = await w.recordExtractionReview(w.request(target, destination.id), await w.reviewer());
  assert.equal(result.review.state, "verified");
});

test("an observation that is not in the version is refused", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  await w.refusedWith(w.recordExtractionReview(w.request(target, owner.id, { observationId: "obs-404" }), await w.reviewer()), "observation_not_found");
  assert.equal(await w.count(target.id), 0);
});

test("a superseded version cannot be reviewed: the clinician saw evidence that no longer stands", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const first = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const second = await w.enrichmentOf((await w.correctNote(first.noteId)).id);
  const actor = await w.reviewer();
  await w.refusedWith(w.recordExtractionReview(w.request(first, owner.id), actor), "superseded");
  assert.equal(await w.count(first.id), 0);
  assert.equal((await w.recordExtractionReview(w.request(second, owner.id), actor)).review.state, "verified");
  assert.equal(await w.count(second.id), 1, "a decision is on the version that was seen, never copied to the next");
});

test("only a full clinical session of an active clinician may decide", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const active = await w.user("active");
  for (const scope of ["reminders", "report", "agent", "root", "", undefined, null]) {
    await w.refusedWith(w.recordExtractionReview(w.request(target, owner.id), { scope, userId: active.id }), "forbidden");
  }
  const inactive = await w.user("inactive", false);
  await w.refusedWith(w.recordExtractionReview(w.request(target, owner.id), { scope: "full", userId: inactive.id }), "forbidden");
  await w.refusedWith(w.recordExtractionReview(w.request(target, owner.id), { scope: "full", userId: 2_000_000_000 }), "forbidden");
  assert.equal(await w.count(target.id), 0);
});

test("if the audit cannot be written the decision is not either", { skip }, async () => {
  const w = await world();
  const { writeAuditLog } = await import("~/lib/audit.server");
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const down = async () => {
    throw new Error("audit down");
  };
  await assert.rejects(w.recordExtractionReview(w.request(target, owner.id), await w.reviewer(), { audit: down }), /audit down/);
  assert.equal(await w.count(target.id), 0);

  const actor = await w.reviewer();
  const failsAfterWriting = async (client: Parameters<typeof writeAuditLog>[0], input: Parameters<typeof writeAuditLog>[1]) => {
    await writeAuditLog(client, input);
    throw new Error("after the audit row");
  };
  await assert.rejects(w.recordExtractionReview(w.request(target, owner.id), actor, { audit: failsAfterWriting }), /after the audit row/);
  assert.equal(await w.count(target.id), 0);
  assert.equal(await w.prisma.auditLog.count({ where: { category: "clinical_review", userId: actor.userId } }), 0, "the audit row went with the decision");
});

test("the trail cannot be rewritten or removed, even by direct SQL", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const { id } = await w.recordExtractionReview(w.request(target, owner.id), await w.reviewer());
  await assert.rejects(w.prisma.$executeRaw`UPDATE "ExtractionReview" SET "decision" = 'rejected' WHERE "id" = ${id}`, /append-only/);
  await assert.rejects(w.prisma.$executeRaw`DELETE FROM "ExtractionReview" WHERE "id" = ${id}`, /append-only/);
  await assert.rejects(
    w.prisma.$executeRaw`INSERT INTO "ExtractionReview" ("id","composition_version_id","observation_id","revision","decision","reviewer_user_id","idempotency_key") VALUES (${randomUUID()}, ${target.id}, 'obs-1', 7, 'maybe', ${(await w.user("x")).id}, ${nextKey()})`,
    /decision_check/,
  );
  assert.equal((await w.resolveReviewStates([target.ids[0]!])).get(target.ids[0]!)?.state, "verified");
});

test("reading states for many points takes one query and never writes", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 30, patientId: owner.id });
  await w.recordExtractionReview(w.request(target, owner.id, { observationId: target.ids[7] }), await w.reviewer());
  const before = await w.prisma.extractionReview.count();
  const states = await w.resolveReviewStates(target.ids);
  assert.equal(states.size, 30);
  assert.equal([...states.values()].filter((review) => review.state !== "unverified").length, 1);
  assert.equal(await w.prisma.extractionReview.count(), before);
  assert.equal((await w.resolveReviewStates([])).size, 0);

  await w.recordExtractionReview(w.request(target, owner.id, { observationId: target.ids[8] }), await w.reviewer());
  const subset = await w.resolveReviewStates([target.ids[7]!]);
  assert.deepEqual([...subset.keys()], [target.ids[7]], "decisions on points nobody asked about are not returned");
});

test("a corrected note closes the review at once, before the enrichment has caught up", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  await w.correctNote(target.noteId);
  await w.refusedWith(w.recordExtractionReview(w.request(target, owner.id), await w.reviewer()), "source_changed");
  assert.equal(await w.count(target.id), 0);
});

test("evidence that no longer matches the stored note cannot be verified", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const hash = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  await w.prisma.compositionVersion.update({ data: { contentHash: "f".repeat(64) }, where: { id: hash.noteId } });
  await w.refusedWith(w.recordExtractionReview(w.request(hash, owner.id), await w.reviewer()), "source_changed");

  const range = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  const note = await w.prisma.compositionVersion.findUniqueOrThrow({ where: { id: range.noteId } });
  const shorter = JSON.parse(JSON.stringify(note.content).replace("FC 60 bpm", "FC 60"));
  await w.prisma.compositionVersion.update({ data: { content: shorter }, where: { id: range.noteId } });
  await w.refusedWith(w.recordExtractionReview(w.request(range, owner.id), await w.reviewer()), "source_changed");
});

test("a calculated value is not reviewed: its inputs are", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, objective: "Peso 72 kg, altura 1,67 m", observations: 0, patientId: owner.id });
  assert.equal(target.ids.length, 3);
  await w.refusedWith(w.recordExtractionReview(w.request(target, owner.id, { observationId: target.ids[2] }), await w.reviewer()), "not_reviewable");
  assert.equal((await w.recordExtractionReview(w.request(target, owner.id), await w.reviewer())).review.state, "verified");
});

test("a clinical note is not a set of measurements to review", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observations: 1, patientId: owner.id });
  await w.refusedWith(w.recordExtractionReview(w.request({ id: target.noteId, ids: target.ids }, owner.id), await w.reviewer()), "observation_not_found");
});
