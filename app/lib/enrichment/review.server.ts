/**
 * Records and reads the human review of extracted observations (step 7 of the v0.4 plan).
 *
 * One decision is one append-only event, written in the same transaction as its audit row. It confirms the transcription
 * of a value, never changes the value, and is bound to the composition version the clinician actually saw.
 */
import { createHash } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";

import { writeAuditLog } from "~/lib/audit.server";
import { scopeAllows } from "~/lib/auth-scope";
import { resolveCurrentPatient } from "~/lib/patients.server";
import { prisma } from "~/lib/prisma.server";
import {
  deriveReviewState,
  hasObservation,
  reviewKey,
  ReviewFailure,
  UNREVIEWED,
  type ObservationReview,
  type ReviewEvent,
  type ReviewRequest,
} from "./review";

type ReviewClient = PrismaClient | Prisma.TransactionClient;

/** Who decides. Both come from the authenticated session on the server, never from the request body. */
export type ReviewActor = { scope: unknown; userId: number };

export type ReviewResult = {
  id: string;
  /** True when this was a retry of a request already recorded: the original result, nothing new written. */
  replayed: boolean;
  review: ObservationReview;
};

export type ReviewTarget = { compositionVersionId: string; observationId: string };

type ReviewOptions = { audit?: typeof writeAuditLog; db?: PrismaClient };

/** A stored row as an event; the table's CHECK already refuses any other decision, so this is a type guard. */
function toEvent(row: { decidedAt: Date; decision: string; revision: number }): ReviewEvent {
  if (row.decision !== "verified" && row.decision !== "rejected") {
    throw new Error("Unexpected review decision in the trail.");
  }
  return { decidedAt: row.decidedAt, decision: row.decision, revision: row.revision };
}

/** Serializes concurrent decisions on one observation; the lock is released with the transaction. */
async function lockTarget(tx: Prisma.TransactionClient, target: ReviewTarget) {
  const digest = createHash("sha256").update(reviewKey(target.compositionVersionId, target.observationId)).digest().readBigInt64BE(0);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${digest})`;
}

export async function recordExtractionReview(
  request: ReviewRequest,
  actor: ReviewActor,
  options: ReviewOptions = {},
): Promise<ReviewResult> {
  if (!scopeAllows(actor.scope, "full")) {
    throw new ReviewFailure("forbidden"); // reminders, report and agent tokens never review
  }
  const db = options.db ?? prisma;
  const audit = options.audit ?? writeAuditLog;

  return db.$transaction(async (tx) => {
    const reviewer = await tx.authUser.findUnique({ select: { isActive: true }, where: { id: actor.userId } });
    if (!reviewer?.isActive) {
      throw new ReviewFailure("forbidden");
    }
    await lockTarget(tx, request);

    const repeated = await tx.extractionReview.findUnique({
      where: { reviewerUserId_idempotencyKey: { idempotencyKey: request.idempotencyKey, reviewerUserId: actor.userId } },
    });
    if (repeated) {
      const sameRequest =
        repeated.compositionVersionId === request.compositionVersionId &&
        repeated.observationId === request.observationId &&
        repeated.decision === request.decision &&
        repeated.revision === request.expectedRevision + 1;
      if (!sameRequest) {
        throw new ReviewFailure("idempotency_conflict");
      }
      return { id: repeated.id, replayed: true, review: deriveReviewState([toEvent(repeated)]) };
    }

    const version = await tx.compositionVersion.findUnique({
      select: {
        content: true,
        followingVersions: { select: { id: true }, take: 1 },
        versionedComposition: { select: { ehr: { select: { patientId: true } } } },
      },
      where: { id: request.compositionVersionId },
    });
    if (!version) {
      throw new ReviewFailure("not_found");
    }
    const [owner, requested] = await Promise.all([
      resolveCurrentPatient(version.versionedComposition.ehr.patientId, tx),
      resolveCurrentPatient(request.patientId, tx),
    ]);
    if (!owner || !requested || owner.id !== requested.id) {
      throw new ReviewFailure("not_found"); // another patient's version: existence is not disclosed
    }
    if (version.followingVersions.length > 0) {
      throw new ReviewFailure("superseded");
    }
    if (!hasObservation(version.content, request.observationId)) {
      throw new ReviewFailure("observation_not_found");
    }

    const latest = await tx.extractionReview.findFirst({
      orderBy: { revision: "desc" },
      where: { compositionVersionId: request.compositionVersionId, observationId: request.observationId },
    });
    const current = latest ? deriveReviewState([toEvent(latest)]) : UNREVIEWED;
    if (current.revision !== request.expectedRevision) {
      throw new ReviewFailure("conflict", current);
    }
    if (current.state === request.decision) {
      throw new ReviewFailure("unchanged", current);
    }

    const created = await tx.extractionReview.create({
      data: {
        compositionVersionId: request.compositionVersionId,
        decision: request.decision,
        idempotencyKey: request.idempotencyKey,
        observationId: request.observationId,
        revision: current.revision + 1,
        reviewerUserId: actor.userId,
      },
    });
    await audit(tx, {
      action: `extraction_${request.decision}`,
      category: "clinical_review",
      entityId: created.id,
      entityType: "extraction_review",
      metadata: {
        compositionVersionId: created.compositionVersionId,
        decision: request.decision,
        observationId: created.observationId,
        revision: created.revision,
      },
      userId: actor.userId,
    });
    return {
      id: created.id,
      replayed: false,
      review: { decidedAt: created.decidedAt, revision: created.revision, state: request.decision },
    };
  });
}

/**
 * The state of many observations in one query, for every reader that shows or projects them. Every target gets an entry:
 * one nobody decided on is `unverified`. Read-only.
 */
export async function resolveReviewStates(
  targets: readonly ReviewTarget[],
  db: ReviewClient = prisma,
): Promise<Map<string, ObservationReview>> {
  const states = new Map<string, ObservationReview>(
    targets.map((target) => [reviewKey(target.compositionVersionId, target.observationId), UNREVIEWED]),
  );
  if (targets.length === 0) {
    return states;
  }
  const rows = await db.extractionReview.findMany({
    orderBy: { revision: "asc" },
    where: { compositionVersionId: { in: [...new Set(targets.map((target) => target.compositionVersionId))] } },
  });
  const events = new Map<string, ReviewEvent[]>();
  for (const row of rows) {
    const key = reviewKey(row.compositionVersionId, row.observationId);
    if (states.has(key)) {
      events.set(key, [...(events.get(key) ?? []), toEvent(row)]);
    }
  }
  for (const [key, list] of events) {
    states.set(key, deriveReviewState(list));
  }
  return states;
}
