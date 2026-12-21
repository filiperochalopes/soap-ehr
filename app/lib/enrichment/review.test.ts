import assert from "node:assert/strict";
import test from "node:test";

import {
  deriveReviewState,
  hasObservation,
  parseReviewRequest,
  reviewKey,
  ReviewFailure,
  UNREVIEWED,
  type ReviewEvent,
} from "./review";

const T1 = new Date("2026-03-12T13:00:00Z");
const T2 = new Date("2026-03-13T13:00:00Z");
const event = (revision: number, decision: ReviewEvent["decision"], decidedAt = T1): ReviewEvent => ({ decidedAt, decision, revision });

test("no event means unverified, with no decision time", () => {
  assert.deepEqual(deriveReviewState([]), UNREVIEWED);
  assert.equal(UNREVIEWED.state, "unverified");
  assert.equal(UNREVIEWED.revision, 0);
  assert.equal(UNREVIEWED.decidedAt, null);
});

test("the state is the latest event, whatever order they arrive in", () => {
  const events = [event(2, "rejected", T2), event(1, "verified", T1)];
  assert.deepEqual(deriveReviewState(events), { decidedAt: T2, revision: 2, state: "rejected" });
  assert.deepEqual(deriveReviewState([...events].reverse()), { decidedAt: T2, revision: 2, state: "rejected" });
});

test("a rejection can be rectified by a later verification, and the other way round", () => {
  assert.equal(deriveReviewState([event(1, "rejected"), event(2, "verified")]).state, "verified");
  assert.equal(deriveReviewState([event(1, "verified"), event(2, "rejected")]).state, "rejected");
});

test("a single verification", () => {
  assert.deepEqual(deriveReviewState([event(1, "verified")]), { decidedAt: T1, revision: 1, state: "verified" });
});

const composition = (uid: unknown, type = "OBSERVATION") => ({
  content: [{ items: [{ _type: type, uid: { value: uid } }] }],
});

test("an observation is found by its logical id, in any section", () => {
  const content = {
    content: [
      { items: [{ _type: "OBSERVATION", uid: { value: "obs-a" } }] },
      { items: [{ _type: "EVALUATION" }, { _type: "OBSERVATION", uid: { value: "obs-b" } }] },
    ],
  };
  assert.equal(hasObservation(content, "obs-a"), true);
  assert.equal(hasObservation(content, "obs-b"), true);
  assert.equal(hasObservation(content, "obs-c"), false);
});

test("only an OBSERVATION counts, and only through its uid", () => {
  assert.equal(hasObservation(composition("x", "EVALUATION"), "x"), false);
  assert.equal(hasObservation({ content: [{ items: [{ _type: "OBSERVATION", archetype_node_id: "x" }] }] }, "x"), false);
  assert.equal(hasObservation({ content: [{ items: [{ _type: "OBSERVATION", name: { value: "x" } }] }] }, "x"), false);
  assert.equal(hasObservation(composition(0), "0"), false, "ids are compared as strings, never coerced");
});

test("malformed content never throws and never matches", () => {
  for (const content of [null, undefined, "text", 7, [], {}, { content: "x" }, { content: [null] }, { content: [{ items: "x" }] }, { content: [{ items: [null, 3] }] }]) {
    assert.equal(hasObservation(content, "obs"), false);
  }
});

test("the key joins the version and the observation", () => {
  const version = "11111111-1111-4111-8111-111111111111";
  assert.equal(reviewKey(version, "obs-1"), `${version}:obs-1`);
  assert.notEqual(reviewKey(version, "obs-1"), reviewKey(version, "obs-2"));
});

const valid = {
  compositionVersionId: "11111111-1111-4111-8111-111111111111",
  decision: "verified",
  expectedRevision: 0,
  idempotencyKey: "abcdefghijklmnop",
  observationId: "obs-1",
  patientId: 12,
};

test("a well-formed request is accepted as is", () => {
  assert.deepEqual(parseReviewRequest(valid), valid);
});

test("every field is validated and failures carry only the fixed code", () => {
  const bad: Array<[string, unknown]> = [
    ["decision", "approved"],
    ["decision", "unverified"],
    ["expectedRevision", -1],
    ["expectedRevision", 1.5],
    ["expectedRevision", "0"],
    ["idempotencyKey", "short"],
    ["idempotencyKey", "has spaces in it, too long to be safe ".repeat(3)],
    ["observationId", ""],
    ["observationId", "a b"],
    ["observationId", "x".repeat(101)],
    ["compositionVersionId", "not-a-uuid"],
    ["patientId", 0],
    ["patientId", "12"],
  ];
  for (const [field, value] of bad) {
    assert.throws(
      () => parseReviewRequest({ ...valid, [field]: value }),
      (error) => error instanceof ReviewFailure && error.code === "invalid" && error.message === "invalid",
      `${field}=${String(value)}`,
    );
  }
});

test("unknown and missing fields are refused: the client never sets the actor, the time or the value", () => {
  for (const extra of ["reviewerUserId", "decidedAt", "value", "text"]) {
    assert.throws(() => parseReviewRequest({ ...valid, [extra]: "x" }), ReviewFailure);
  }
  for (const field of Object.keys(valid)) {
    const { [field as keyof typeof valid]: _omitted, ...rest } = valid;
    assert.throws(() => parseReviewRequest(rest), ReviewFailure, field);
  }
  assert.throws(() => parseReviewRequest(null), ReviewFailure);
});
