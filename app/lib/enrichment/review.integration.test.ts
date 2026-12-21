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
  const { ensureClinicalKnowledge } = await import("~/lib/ehr/knowledge.server");
  const { SOAP_TEMPLATE_ID, ENCOUNTER_ARCHETYPE_ID } = await import("~/lib/ehr/templates/soap");
  const { recordExtractionReview, resolveReviewStates } = await import("./review.server");
  await ensureClinicalKnowledge(prisma);

  const user = (suffix: string, isActive = true) =>
    prisma.authUser.create({ data: { crm: `${TAG}-${suffix}-${randomUUID().slice(0, 6)}`, crmUf: "BA", fullName: `Synthetic ${suffix}`, isActive } });
  const patient = (name: string, extra: { mergedIntoPatientId?: number } = {}) =>
    prisma.patient.create({ data: { birthDate: new Date("1990-01-01"), gender: "female", name: `${TAG} ${name}`, ...extra } });

  /** A version whose content carries the given observation ids, as the enrichment step will write them. */
  async function version(input: { authorId: number; observationIds: string[]; patientId: number; previous?: { id: string; versionedCompositionId: string; versionNumber: number } }) {
    const ehr = await prisma.ehrRecord.upsert({ create: { patientId: input.patientId }, update: {}, where: { patientId: input.patientId } });
    const versionedCompositionId =
      input.previous?.versionedCompositionId ?? (await prisma.versionedComposition.create({ data: { ehrId: ehr.id } })).id;
    const contribution = await prisma.contribution.create({ data: { committerUserId: input.authorId, ehrId: ehr.id } });
    const content = {
      content: [{ items: input.observationIds.map((id) => ({ _type: "OBSERVATION", uid: { value: id } })) }],
    };
    const created = await prisma.compositionVersion.create({
      data: {
        archetypeId: ENCOUNTER_ARCHETYPE_ID,
        composerUserId: input.authorId,
        content,
        contentHash: "0".repeat(64),
        contributionId: contribution.id,
        encounteredAt: new Date("2026-03-12T13:00:00Z"),
        fhirCompositionId: `${TAG}-${randomUUID()}`,
        precedingVersionId: input.previous?.id,
        templateId: SOAP_TEMPLATE_ID,
        title: "synthetic",
        versionedCompositionId,
        versionNumber: (input.previous?.versionNumber ?? 0) + 1,
      },
    });
    return { ...created, observationIds: input.observationIds };
  }

  const reviewer = async () => ({ scope: "full" as const, userId: (await user("reviewer")).id });
  const request = (target: { id: string }, patientId: number, overrides: Record<string, unknown> = {}) => ({
    compositionVersionId: target.id,
    decision: "verified" as const,
    expectedRevision: 0,
    idempotencyKey: nextKey(),
    observationId: "obs-1",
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

  return { count, failure, prisma, patient, recordExtractionReview, refusedWith, request, resolveReviewStates, reviewer, user, version };
}

test("verifying records one event, derives the state and audits it", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1", "obs-2"], patientId: owner.id });
  const actor = await w.reviewer();

  const before = await w.resolveReviewStates([{ compositionVersionId: target.id, observationId: "obs-1" }]);
  assert.deepEqual([...before.values()], [UNREVIEWED], "no review: unverified, and reading wrote nothing");
  assert.equal(await w.count(target.id), 0);

  const result = await w.recordExtractionReview(w.request(target, owner.id), actor);
  assert.equal(result.replayed, false);
  assert.equal(result.review.state, "verified");
  assert.equal(result.review.revision, 1);

  const states = await w.resolveReviewStates([
    { compositionVersionId: target.id, observationId: "obs-1" },
    { compositionVersionId: target.id, observationId: "obs-2" },
  ]);
  assert.deepEqual([...states.values()].map((review) => review.state), ["verified", "unverified"], "only the decided point changed");

  const stored = await w.prisma.extractionReview.findFirstOrThrow({ where: { compositionVersionId: target.id } });
  assert.equal(stored.reviewerUserId, actor.userId, "the actor comes from the server, not the request");
  assert.ok(Math.abs(stored.decidedAt.getTime() - Date.now()) < 60_000, "the time is the server's");
  const audit = await w.prisma.auditLog.findMany({ where: { entityId: stored.id } });
  assert.equal(audit.length, 1);
  assert.equal(audit[0]?.userId, actor.userId);
  assert.deepEqual(audit[0]?.metadata, { compositionVersionId: target.id, decision: "verified", observationId: "obs-1", revision: 1 });
});

test("a clinician who did not write the note can review it", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
  const result = await w.recordExtractionReview(w.request(target, owner.id), await w.reviewer());
  assert.equal(result.review.state, "verified");
  assert.notEqual(result.review.revision, 0);
});

test("a repeated request returns the original result and writes nothing more", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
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
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
  const actor = await w.reviewer();
  const request = w.request(target, owner.id);
  const first = await w.recordExtractionReview(request, actor);
  await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id, previous: target });
  assert.equal((await w.recordExtractionReview(request, actor)).id, first.id);
});

test("two sessions deciding at once: one wins, the other gets a conflict and nothing is overwritten", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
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
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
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
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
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
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
  await w.refusedWith(w.recordExtractionReview(w.request(target, stranger.id), await w.reviewer()), "not_found");
  assert.equal(await w.count(target.id), 0);
  await w.refusedWith(w.recordExtractionReview(w.request({ id: randomUUID() }, owner.id), await w.reviewer()), "not_found");
});

test("a merged patient and its destination are the same patient for a review", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const destination = await w.patient("destination");
  const merged = await w.patient("merged", { mergedIntoPatientId: destination.id });
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: merged.id });
  const result = await w.recordExtractionReview(w.request(target, destination.id), await w.reviewer());
  assert.equal(result.review.state, "verified");
});

test("an observation that is not in the version is refused", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
  await w.refusedWith(w.recordExtractionReview(w.request(target, owner.id, { observationId: "obs-404" }), await w.reviewer()), "observation_not_found");
  assert.equal(await w.count(target.id), 0);
});

test("a superseded version cannot be reviewed: the clinician saw evidence that no longer stands", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const first = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
  const second = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id, previous: first });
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
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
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
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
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
  const target = await w.version({ authorId: author.id, observationIds: ["obs-1"], patientId: owner.id });
  const { id } = await w.recordExtractionReview(w.request(target, owner.id), await w.reviewer());
  await assert.rejects(w.prisma.$executeRaw`UPDATE "ExtractionReview" SET "decision" = 'rejected' WHERE "id" = ${id}`, /append-only/);
  await assert.rejects(w.prisma.$executeRaw`DELETE FROM "ExtractionReview" WHERE "id" = ${id}`, /append-only/);
  await assert.rejects(
    w.prisma.$executeRaw`INSERT INTO "ExtractionReview" ("id","composition_version_id","observation_id","revision","decision","reviewer_user_id","idempotency_key") VALUES (${randomUUID()}, ${target.id}, 'obs-1', 7, 'maybe', ${(await w.user("x")).id}, ${nextKey()})`,
    /decision_check/,
  );
  assert.equal((await w.resolveReviewStates([{ compositionVersionId: target.id, observationId: "obs-1" }])).values().next().value?.state, "verified");
});

test("reading states for many points takes one query and never writes", { skip }, async () => {
  const w = await world();
  const author = await w.user("author");
  const owner = await w.patient("owner");
  const ids = Array.from({ length: 30 }, (_, index) => `obs-${index}`);
  const target = await w.version({ authorId: author.id, observationIds: ids, patientId: owner.id });
  await w.recordExtractionReview(w.request(target, owner.id, { observationId: "obs-7" }), await w.reviewer());
  const before = await w.prisma.extractionReview.count();
  const states = await w.resolveReviewStates(ids.map((observationId) => ({ compositionVersionId: target.id, observationId })));
  assert.equal(states.size, 30);
  assert.equal([...states.values()].filter((review) => review.state !== "unverified").length, 1);
  assert.equal(await w.prisma.extractionReview.count(), before);
  assert.equal((await w.resolveReviewStates([])).size, 0);

  await w.recordExtractionReview(w.request(target, owner.id, { observationId: "obs-8" }), await w.reviewer());
  const subset = await w.resolveReviewStates([{ compositionVersionId: target.id, observationId: "obs-7" }]);
  assert.deepEqual([...subset.keys()], [`${target.id}:obs-7`], "decisions on points nobody asked about are not returned");
});
