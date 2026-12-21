import assert from "node:assert/strict";
import test from "node:test";

import { genderConceptId, resolveCanonicalPatientIds } from "./transform";

test("maps the supported gender source values and preserves unknown as concept 0", () => {
  assert.equal(genderConceptId("female"), 8532);
  assert.equal(genderConceptId("MALE"), 8507);
  assert.equal(genderConceptId("unknown"), 0);
});

test("resolves transitive patient merges", () => {
  const resolved = resolveCanonicalPatientIds([
    { id: 1, mergedIntoPatientId: null },
    { id: 2, mergedIntoPatientId: 1 },
    { id: 3, mergedIntoPatientId: 2 },
  ]);
  assert.equal(resolved.get(1), 1);
  assert.equal(resolved.get(2), 1);
  assert.equal(resolved.get(3), 1);
});
