import assert from "node:assert/strict";
import test from "node:test";

import { formatEncounterDay } from "./encounter-date";

test("a datetime-local value becomes day, short month and year", () => {
  assert.equal(formatEncounterDay("2026-11-12T09:30"), "12 nov 2026");
  assert.equal(formatEncounterDay("2026-12-01T10:44"), "1 dez 2026");
  assert.equal(formatEncounterDay("2027-01-31T23:59"), "31 jan 2027");
});

test("every month has its own short name", () => {
  const names = Array.from({ length: 12 }, (_, month) => formatEncounterDay(`2026-${String(month + 1).padStart(2, "0")}-15T00:00`));
  assert.deepEqual(names, [
    "15 jan 2026", "15 fev 2026", "15 mar 2026", "15 abr 2026", "15 mai 2026", "15 jun 2026",
    "15 jul 2026", "15 ago 2026", "15 set 2026", "15 out 2026", "15 nov 2026", "15 dez 2026",
  ]);
});

test("the day is taken from the text, so the browser's time zone cannot move it", () => {
  assert.equal(formatEncounterDay("2026-03-01T00:00"), "1 mar 2026");
  assert.equal(formatEncounterDay("2026-03-31T23:59"), "31 mar 2026");
});

test("a date alone works, and anything that is not a date gives an empty text", () => {
  assert.equal(formatEncounterDay("2026-11-12"), "12 nov 2026");
  for (const bad of ["", "ontem", "2026-13-01T00:00", "2026-00-10", "2026-11-00", "2026-11-32", null, undefined]) {
    assert.equal(formatEncounterDay(bad as string), "", String(bad));
  }
});
