import assert from "node:assert/strict";
import test from "node:test";

import {
  CASCADE_STEP,
  clampPosition,
  closeTopWindow,
  closeWindow,
  focusWindow,
  moveWindow,
  openWindow,
  parsePatientWindowId,
  patientWindowId,
  type WindowEntry,
} from "./window-state";

const AREA = { height: 600, left: 0, top: 56, width: 1000 };
const SIZE = { height: 300, width: 400 };

const ids = (windows: WindowEntry[]) => windows.map((entry) => entry.id);

test("opening puts the window on top, and the last one opened is the topmost", () => {
  let windows = openWindow([], "search", { x: 100, y: 100 });
  windows = openWindow(windows, "agenda", { x: 200, y: 200 });

  assert.deepEqual(ids(windows), ["search", "agenda"]);
});

test("several windows can be open at once, with their own positions", () => {
  const windows = openWindow(openWindow([], "a", { x: 8, y: 64 }), "b", { x: 40, y: 96 });

  assert.deepEqual(windows.map((entry) => [entry.x, entry.y]), [[8, 64], [40, 96]]);
});

test("opening a window that is already open focuses it and keeps where the user put it", () => {
  let windows = openWindow([], "search", { x: 100, y: 100 });
  windows = openWindow(windows, "agenda", { x: 200, y: 200 });
  windows = openWindow(windows, "search", { x: 999, y: 999 });

  assert.deepEqual(ids(windows), ["agenda", "search"]);
  assert.deepEqual([windows[1].x, windows[1].y], [100, 100]);
});

test("a window opened later cascades from the previous one instead of covering it", () => {
  const first = openWindow([], "a", undefined);
  const second = openWindow(first, "b", undefined);

  assert.ok(second[1].x > second[0].x && second[1].y > second[0].y, "the new window is offset, not on top of the previous one");
  assert.equal(second[1].x - second[0].x, CASCADE_STEP);
  assert.equal(second[1].y - second[0].y, CASCADE_STEP);
  assert.equal(CASCADE_STEP % 8, 0);
});

test("focusing brings a window to the front and leaves the order of the others", () => {
  let windows = ["a", "b", "c"].reduce((acc, id) => openWindow(acc, id, { x: 0, y: 0 }), [] as WindowEntry[]);
  windows = focusWindow(windows, "a");

  assert.deepEqual(ids(windows), ["b", "c", "a"]);
});

test("focusing the window already on top, or one that does not exist, changes nothing", () => {
  const windows = ["a", "b"].reduce((acc, id) => openWindow(acc, id, { x: 0, y: 0 }), [] as WindowEntry[]);

  assert.equal(focusWindow(windows, "b"), windows);
  assert.equal(focusWindow(windows, "zzz"), windows);
});

test("closing removes only that window", () => {
  const windows = ["a", "b", "c"].reduce((acc, id) => openWindow(acc, id, { x: 0, y: 0 }), [] as WindowEntry[]);

  assert.deepEqual(ids(closeWindow(windows, "b")), ["a", "c"]);
  assert.deepEqual(ids(closeWindow(windows, "zzz")), ["a", "b", "c"]);
});

test("esc closes the topmost window, one at a time, and does nothing with none open", () => {
  let windows = ["a", "b"].reduce((acc, id) => openWindow(acc, id, { x: 0, y: 0 }), [] as WindowEntry[]);
  windows = closeTopWindow(windows);
  assert.deepEqual(ids(windows), ["a"]);
  windows = closeTopWindow(windows);
  assert.deepEqual(ids(windows), []);
  assert.deepEqual(closeTopWindow(windows), []);
});

test("moving keeps the window inside the visible area, on every side", () => {
  assert.deepEqual(clampPosition({ x: -500, y: -500 }, SIZE, AREA), { x: 0, y: 56 });
  assert.deepEqual(clampPosition({ x: 5000, y: 5000 }, SIZE, AREA), { x: 600, y: 356 });
  assert.deepEqual(clampPosition({ x: 300, y: 200 }, SIZE, AREA), { x: 300, y: 200 });
});

test("the edges themselves are allowed", () => {
  assert.deepEqual(clampPosition({ x: 0, y: 56 }, SIZE, AREA), { x: 0, y: 56 });
  assert.deepEqual(clampPosition({ x: 600, y: 356 }, SIZE, AREA), { x: 600, y: 356 });
});

test("a window bigger than the area is pinned to its top left corner", () => {
  assert.deepEqual(clampPosition({ x: 300, y: 300 }, { height: 900, width: 1400 }, AREA), { x: 0, y: 56 });
});

test("the area need not start at zero", () => {
  const area = { height: 500, left: 40, top: 80, width: 800 };

  assert.deepEqual(clampPosition({ x: 0, y: 0 }, SIZE, area), { x: 40, y: 80 });
  assert.deepEqual(clampPosition({ x: 9999, y: 9999 }, SIZE, area), { x: 440, y: 280 });
});

test("moving clamps, focuses the moved window and leaves the others alone", () => {
  const start = ["a", "b"].reduce((acc, id) => openWindow(acc, id, { x: 10, y: 70 }), [] as WindowEntry[]);
  const moved = moveWindow(start, "a", { x: 5000, y: 100 }, SIZE, AREA);

  assert.deepEqual(ids(moved), ["b", "a"]);
  assert.deepEqual([moved[1].x, moved[1].y], [600, 100]);
  assert.deepEqual([moved[0].x, moved[0].y], [10, 70]);
  assert.deepEqual(start.map((entry) => entry.x), [10, 10], "the input is not changed");
});

test("moving a window that does not exist changes nothing", () => {
  const windows = openWindow([], "a", { x: 10, y: 70 });

  assert.equal(moveWindow(windows, "zzz", { x: 1, y: 1 }, SIZE, AREA), windows);
});

test("each patient has its own details window id, and it reads back to the patient", () => {
  assert.equal(patientWindowId(12), "patient:12");
  assert.equal(parsePatientWindowId("patient:12"), 12);
  assert.equal(parsePatientWindowId(patientWindowId(7)), 7);
  assert.notEqual(patientWindowId(1), patientWindowId(2));
});

test("an id that is not a valid patient window gives null", () => {
  for (const other of ["search", "patient:", "patient:0", "patient:-3", "patient:1.5", "patient:12x", "patient:abc", " patient:1", "Patient:1", "patient:1:2", "", "patient: 1", "patient:1 ", "patient:0x10", "patient:1e3", "patient:+5", "patient:99999999999999999999"]) {
    assert.equal(parsePatientWindowId(other), null, other);
  }
});
