import assert from "node:assert/strict";
import test from "node:test";

import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_FORM_WIDTH,
  PANEL_MIN_WIDTH,
  clampPanelWidth,
  keyboardPanelWidth,
  parseStoredPanelWidth,
  pointerPanelWidth,
} from "./panel-width";

const WIDE = 1536;

test("the default width is on the 8-point grid and inside the limits", () => {
  assert.equal(PANEL_DEFAULT_WIDTH % 8, 0);
  assert.ok(PANEL_DEFAULT_WIDTH >= PANEL_MIN_WIDTH && PANEL_DEFAULT_WIDTH <= PANEL_MAX_WIDTH);
});

test("a width inside the limits is kept, snapped to the 8-point grid", () => {
  assert.equal(clampPanelWidth(480, WIDE), 480);
  assert.equal(clampPanelWidth(483, WIDE), 480);
  assert.equal(clampPanelWidth(485, WIDE), 488);
});

test("never narrower than the minimum, never wider than the maximum", () => {
  assert.equal(clampPanelWidth(100, WIDE), PANEL_MIN_WIDTH);
  assert.equal(clampPanelWidth(-50, WIDE), PANEL_MIN_WIDTH);
  assert.equal(clampPanelWidth(5000, WIDE), PANEL_MAX_WIDTH);
});

test("the form always keeps its minimum room, even on a narrow window", () => {
  assert.equal(clampPanelWidth(PANEL_MAX_WIDTH, 1024), 1024 - PANEL_MIN_FORM_WIDTH);
  assert.equal(clampPanelWidth(PANEL_MAX_WIDTH, 1100), 1100 - PANEL_MIN_FORM_WIDTH);
});

test("when the window is too small for both minimums, the panel minimum wins", () => {
  assert.equal(clampPanelWidth(500, 700), PANEL_MIN_WIDTH);
});

test("a value that is not a finite number falls back to the default", () => {
  assert.equal(clampPanelWidth(Number.NaN, WIDE), PANEL_DEFAULT_WIDTH);
  assert.equal(clampPanelWidth(Number.POSITIVE_INFINITY, WIDE), PANEL_DEFAULT_WIDTH);
});

test("the pointer sets the width as the distance to the right edge of the container", () => {
  assert.equal(pointerPanelWidth({ containerRight: 1500, pointerX: 1004 }, WIDE), 496);
  assert.equal(pointerPanelWidth({ containerRight: 1500, pointerX: 1000 }, WIDE), 504, "snapped to the grid");
  assert.equal(pointerPanelWidth({ containerRight: 1500, pointerX: 1400 }, WIDE), PANEL_MIN_WIDTH);
  assert.equal(pointerPanelWidth({ containerRight: 1500, pointerX: 100 }, WIDE), PANEL_MAX_WIDTH);
});

test("left widens the panel and right narrows it, in steps of 8 (32 with shift)", () => {
  assert.equal(keyboardPanelWidth({ key: "ArrowLeft", shiftKey: false }, 456, WIDE), 464);
  assert.equal(keyboardPanelWidth({ key: "ArrowRight", shiftKey: false }, 456, WIDE), 448);
  assert.equal(keyboardPanelWidth({ key: "ArrowLeft", shiftKey: true }, 456, WIDE), 488);
  assert.equal(keyboardPanelWidth({ key: "ArrowRight", shiftKey: true }, 456, WIDE), 424);
});

test("Home goes to the widest, End to the narrowest, and the steps stop at the limits", () => {
  assert.equal(keyboardPanelWidth({ key: "Home", shiftKey: false }, 456, WIDE), PANEL_MAX_WIDTH);
  assert.equal(keyboardPanelWidth({ key: "End", shiftKey: false }, 456, WIDE), PANEL_MIN_WIDTH);
  assert.equal(keyboardPanelWidth({ key: "ArrowLeft", shiftKey: false }, PANEL_MAX_WIDTH, WIDE), PANEL_MAX_WIDTH);
  assert.equal(keyboardPanelWidth({ key: "ArrowRight", shiftKey: false }, PANEL_MIN_WIDTH, WIDE), PANEL_MIN_WIDTH);
});

test("Home goes to the widest the window allows, not past it", () => {
  assert.equal(keyboardPanelWidth({ key: "Home", shiftKey: false }, 456, 1100), 1100 - PANEL_MIN_FORM_WIDTH);
});

test("other keys change nothing (null)", () => {
  assert.equal(keyboardPanelWidth({ key: "Enter", shiftKey: false }, 456, WIDE), null);
  assert.equal(keyboardPanelWidth({ key: "ArrowUp", shiftKey: false }, 456, WIDE), null);
});

test("a stored width is read only if it is a plain number inside the limits", () => {
  assert.equal(parseStoredPanelWidth("512"), 512);
  assert.equal(parseStoredPanelWidth(null), null);
  assert.equal(parseStoredPanelWidth(""), null);
  assert.equal(parseStoredPanelWidth("abc"), null);
  assert.equal(parseStoredPanelWidth("512px"), null);
  assert.equal(parseStoredPanelWidth("100"), null);
  assert.equal(parseStoredPanelWidth("9999"), null);
  assert.equal(parseStoredPanelWidth("NaN"), null);
  assert.equal(parseStoredPanelWidth("0x200"), null, "hex");
  assert.equal(parseStoredPanelWidth("512.5"), null, "fraction");
  assert.equal(parseStoredPanelWidth(" 512"), null, "spaces");
  assert.equal(parseStoredPanelWidth("-512"), null, "sign");
});

test("the stored limits are inclusive", () => {
  assert.equal(parseStoredPanelWidth(String(PANEL_MIN_WIDTH)), PANEL_MIN_WIDTH);
  assert.equal(parseStoredPanelWidth(String(PANEL_MIN_WIDTH - 1)), null);
  assert.equal(parseStoredPanelWidth(String(PANEL_MAX_WIDTH)), PANEL_MAX_WIDTH);
  assert.equal(parseStoredPanelWidth(String(PANEL_MAX_WIDTH + 1)), null);
});
