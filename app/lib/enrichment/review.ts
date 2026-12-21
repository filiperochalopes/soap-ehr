/**
 * Review of values extracted from a note (step 7 of the v0.4 plan). Pure: no database.
 *
 * A review is optional and never gates anything. An extracted observation is `unverified` until a clinician decides;
 * the decision confirms the transcription, not a new measurement. The state is not stored on the observation: it is
 * the latest event of an append-only trail, so a reprocessing can never overwrite or resurrect a decision.
 */
import { z } from "zod";

export const REVIEW_DECISIONS = ["verified", "rejected"] as const;

export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];
export type ReviewState = "unverified" | ReviewDecision;

export type ReviewEvent = { decidedAt: Date; decision: ReviewDecision; revision: number };

/** What every reader gets for one observation: its state, how many decisions it has had and when the last was taken. */
export type ObservationReview = { decidedAt: Date | null; revision: number; state: ReviewState };

export const UNREVIEWED: ObservationReview = { decidedAt: null, revision: 0, state: "unverified" };

/** The current state is the latest event, whatever the order they arrive in; no event means unverified. */
export function deriveReviewState(events: readonly ReviewEvent[]): ObservationReview {
  let latest: ReviewEvent | undefined;
  for (const event of events) {
    if (!latest || event.revision > latest.revision) {
      latest = event;
    }
  }
  return latest ? { decidedAt: latest.decidedAt, revision: latest.revision, state: latest.decision } : UNREVIEWED;
}

/** Key of one observation of one composition version. The version id has a fixed length, so the join is unambiguous. */
export function reviewKey(compositionVersionId: string, observationId: string) {
  return `${compositionVersionId}:${observationId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Whether the composition holds an OBSERVATION whose logical id (`uid.value`) is `observationId`. The identity is that
 * id, assigned by the record: never an array index, a title or an archetype code. Reads raw JSON and never throws.
 */
export function hasObservation(content: unknown, observationId: string): boolean {
  if (!isRecord(content) || !Array.isArray(content.content)) {
    return false;
  }
  return content.content.some(
    (section) =>
      isRecord(section) &&
      Array.isArray(section.items) &&
      section.items.some(
        (entry) =>
          isRecord(entry) && entry._type === "OBSERVATION" && isRecord(entry.uid) && entry.uid.value === observationId,
      ),
  );
}

export type ReviewFailureCode =
  | "conflict" // somebody decided first: the caller's expected revision is stale
  | "forbidden"
  | "idempotency_conflict" // the key was already used for a different request
  | "invalid"
  | "not_found" // also for another patient's version: existence is not disclosed
  | "observation_not_found"
  | "superseded" // the version was replaced; its observations are no longer reviewable
  | "unchanged"; // the requested decision is already the current one

export class ReviewFailure extends Error {
  readonly code: ReviewFailureCode;
  /** On `conflict` and `unchanged`: the current state, so the caller refreshes only that point. */
  readonly current?: ObservationReview;

  constructor(code: ReviewFailureCode, current?: ObservationReview) {
    super(code);
    this.name = "ReviewFailure";
    this.code = code;
    this.current = current;
  }
}

/** The whole request: what was seen (version, observation, revision), what is decided and the retry key. */
export const reviewRequestSchema = z
  .object({
    compositionVersionId: z.string().uuid(),
    decision: z.enum(REVIEW_DECISIONS),
    expectedRevision: z.number().int().min(0),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,100}$/),
    observationId: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
    patientId: z.number().int().positive(),
  })
  .strict();

export type ReviewRequest = z.infer<typeof reviewRequestSchema>;

export function parseReviewRequest(raw: unknown): ReviewRequest {
  const parsed = reviewRequestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ReviewFailure("invalid"); // the issues can echo submitted values: never forwarded
  }
  return parsed.data;
}
