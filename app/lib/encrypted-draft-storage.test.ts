import assert from "node:assert/strict";
import test from "node:test";

import { hasStoredDraft, patientDraftPrefix } from "./encrypted-draft-storage";

function fakeStorage(keys: string[]): Pick<Storage, "key" | "length"> {
  return { key: (index) => keys[index] ?? null, length: keys.length };
}

const EMPTY = fakeStorage([]);

test("finds a draft of the patient, whichever form it belongs to", () => {
  const local = fakeStorage(["encrypted-draft:patient:7:draft:soap"]);

  assert.equal(hasStoredDraft("patient:7:", { local, session: EMPTY }), true);
  assert.equal(hasStoredDraft("patient:7:", { local: fakeStorage(["encrypted-draft:patient:7:draft:narrative"]), session: EMPTY }), true);
  assert.equal(
    hasStoredDraft("patient:7:", { local: fakeStorage(["encrypted-draft:patient:7:appointment:3:draft:soap"]), session: EMPTY }),
    true,
  );
});

test("a draft of another patient is not a draft of this one, even when the ids share digits", () => {
  const local = fakeStorage(["encrypted-draft:patient:70:draft:soap", "encrypted-draft:patient:17:draft:soap"]);

  assert.equal(hasStoredDraft("patient:7:", { local, session: EMPTY }), false);
});

test("keys that are not drafts are ignored", () => {
  const local = fakeStorage(["theme", "patient:7:draft:soap", "encrypted-draft"]);

  assert.equal(hasStoredDraft("patient:7:", { local, session: EMPTY }), false);
});

test("only a key that starts with the prefix counts, not one that merely mentions it", () => {
  const local = fakeStorage(["other-encrypted-draft:patient:7:draft:soap"]);
  const session = fakeStorage(["cache-patient:7:draft:soap"]);

  assert.equal(hasStoredDraft("patient:7:", { local, session }), false);
});

test("the plain session draft used when Web Crypto is missing also counts", () => {
  const session = fakeStorage(["patient:7:draft:soap"]);

  assert.equal(hasStoredDraft("patient:7:", { local: EMPTY, session }), true);
  assert.equal(hasStoredDraft("patient:8:", { local: EMPTY, session }), false);
});

test("an empty or unreadable storage means no draft, never an error", () => {
  assert.equal(hasStoredDraft("patient:7:", { local: EMPTY, session: EMPTY }), false);

  const blocked = {
    get length(): number {
      throw new Error("storage blocked");
    },
    key: () => null,
  } as Pick<Storage, "key" | "length">;
  assert.equal(hasStoredDraft("patient:7:", { local: blocked, session: EMPTY }), false);
});

test("the patient draft prefix is the one every draft key of that patient starts with, and never matches another patient", () => {
  assert.equal(patientDraftPrefix(7), "patient:7:");

  const local = fakeStorage(["encrypted-draft:patient:70:draft:soap"]);
  assert.equal(hasStoredDraft(patientDraftPrefix(7), { local, session: EMPTY }), false);
  assert.equal(hasStoredDraft(patientDraftPrefix(70), { local, session: EMPTY }), true);
});
