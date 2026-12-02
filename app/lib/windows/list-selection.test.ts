import assert from "node:assert/strict";
import test from "node:test";

import { moveSelection } from "./list-selection";

test("arrow down goes to the next row and arrow up to the previous one", () => {
  assert.equal(moveSelection(0, "ArrowDown", 5), 1);
  assert.equal(moveSelection(3, "ArrowUp", 5), 2);
});

test("the selection stops at the ends instead of wrapping around", () => {
  assert.equal(moveSelection(4, "ArrowDown", 5), 4);
  assert.equal(moveSelection(0, "ArrowUp", 5), 0);
});

test("an empty list always selects row zero", () => {
  assert.equal(moveSelection(0, "ArrowDown", 0), 0);
  assert.equal(moveSelection(3, "ArrowUp", 0), 0);
});

test("a selection past the end after the list shrank is pulled back into range", () => {
  assert.equal(moveSelection(9, "ArrowUp", 3), 1);
  assert.equal(moveSelection(9, "ArrowDown", 3), 2);
});

test("any other key keeps the selection, inside the range", () => {
  assert.equal(moveSelection(2, "Enter", 5), 2);
  assert.equal(moveSelection(7, "a", 3), 2);
});

test("a negative selection is treated as the first row", () => {
  assert.equal(moveSelection(-3, "Enter", 5), 0);
  assert.equal(moveSelection(-3, "ArrowDown", 5), 1);
  assert.equal(moveSelection(-1, "ArrowUp", 5), 0);
});
