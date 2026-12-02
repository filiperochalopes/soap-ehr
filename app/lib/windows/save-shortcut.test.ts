import assert from "node:assert/strict";
import test from "node:test";

import { canSaveFrom, isSaveShortcut } from "./save-shortcut";

const KEY = { altKey: false, ctrlKey: false, isComposing: false, key: "Enter", metaKey: false, repeat: false, shiftKey: false };

test("command+enter and control+enter save", () => {
  assert.equal(isSaveShortcut({ ...KEY, metaKey: true }), true);
  assert.equal(isSaveShortcut({ ...KEY, ctrlKey: true }), true);
});

test("enter alone, or another key with the modifier, does not save", () => {
  assert.equal(isSaveShortcut(KEY), false);
  assert.equal(isSaveShortcut({ ...KEY, key: "s", metaKey: true }), false);
  assert.equal(isSaveShortcut({ ...KEY, key: "k", ctrlKey: true }), false);
  assert.equal(isSaveShortcut({ ...KEY, key: " ", metaKey: true }), false);
});

test("extra modifiers (shift, alt) are some other shortcut, not this one", () => {
  assert.equal(isSaveShortcut({ ...KEY, metaKey: true, shiftKey: true }), false);
  assert.equal(isSaveShortcut({ ...KEY, altKey: true, ctrlKey: true }), false);
});

test("holding the keys down does not save again and again", () => {
  assert.equal(isSaveShortcut({ ...KEY, metaKey: true, repeat: true }), false);
});

test("an enter that confirms an input method composition (accents, CJK) is not a save", () => {
  assert.equal(isSaveShortcut({ ...KEY, ctrlKey: true, isComposing: true }), false);
});

test("typing in a floating window or a confirmation never saves the encounter behind it", () => {
  const inside = (selector: string) => ({ closest: (wanted: string) => (wanted.split(",").map((part) => part.trim()).includes(selector) ? {} : null) });

  assert.equal(canSaveFrom(inside("[role=dialog]")), false);
  assert.equal(canSaveFrom(inside("[role=alertdialog]")), false);
  assert.equal(canSaveFrom(inside("form")), true);
});

test("a target that is not an element (the page itself) can save", () => {
  assert.equal(canSaveFrom(null), true);
  assert.equal(canSaveFrom({}), true);
});
