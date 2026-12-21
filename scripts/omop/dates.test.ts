import assert from "node:assert/strict";
import test from "node:test";

import {
  DATE_SHIFT_MAX_DAYS,
  DATE_SHIFT_MIN_DAYS,
  birthYearAfterShift,
  clinicWallTime,
  randomShiftDays,
} from "./dates";

const TZ = "America/Bahia"; // UTC-3 all year

test("a shift is never zero, never small, and covers both directions within the range", () => {
  const seen = new Set<number>();
  for (let round = 0; round < 4000; round += 1) {
    const days = randomShiftDays();
    assert.ok(Number.isInteger(days));
    assert.ok(Math.abs(days) >= DATE_SHIFT_MIN_DAYS && Math.abs(days) <= DATE_SHIFT_MAX_DAYS, String(days));
    seen.add(Math.sign(days));
  }
  assert.deepEqual([...seen].sort(), [-1, 1]);
});

test("an injected random source decides the sign and the magnitude", () => {
  const source = (draws: number[]) => (min: number, max: number) => {
    assert.ok(max > min);
    return draws.shift() as number;
  };
  assert.equal(randomShiftDays(source([0, 40])), -(DATE_SHIFT_MIN_DAYS + 40));
  assert.equal(randomShiftDays(source([1, 40])), DATE_SHIFT_MIN_DAYS + 40);
  assert.equal(randomShiftDays(source([0, 0])), -DATE_SHIFT_MIN_DAYS);
  assert.equal(randomShiftDays(source([1, DATE_SHIFT_MAX_DAYS - DATE_SHIFT_MIN_DAYS])), DATE_SHIFT_MAX_DAYS);
});

test("wall time is the clinic's, not UTC's", () => {
  // 01:30 UTC on the 2nd is 22:30 on the 1st in UTC-3
  const wall = clinicWallTime(new Date("2026-03-02T01:30:15.123Z"), 0, TZ);
  assert.deepEqual(wall, { date: "2026-03-01", timestamp: "2026-03-01 22:30:15.123" });
});

test("shifting moves the calendar day and keeps the time of day", () => {
  const wall = clinicWallTime(new Date("2026-03-02T13:05:00.000Z"), -60, TZ);
  assert.deepEqual(wall, { date: "2026-01-01", timestamp: "2026-01-01 10:05:00.000" });
});

test("shifting keeps the interval between two events", () => {
  const start = new Date("2026-02-27T12:00:00.000Z");
  const end = new Date("2026-03-01T12:30:00.000Z"); // crosses the end of a non-leap February
  for (const days of [-300, 45, 365]) {
    const a = clinicWallTime(start, days, TZ);
    const b = clinicWallTime(end, days, TZ);
    const elapsed = Date.parse(`${b.timestamp.replace(" ", "T")}Z`) - Date.parse(`${a.timestamp.replace(" ", "T")}Z`);
    assert.equal(elapsed, end.getTime() - start.getTime(), String(days));
  }
});

test("a shift across a leap day lands on the right calendar day", () => {
  assert.equal(clinicWallTime(new Date("2028-03-01T15:00:00Z"), -1, TZ).date, "2028-02-29");
  assert.equal(clinicWallTime(new Date("2027-03-01T15:00:00Z"), -1, TZ).date, "2027-02-28");
  assert.equal(clinicWallTime(new Date("2027-12-31T15:00:00Z"), 1, TZ).date, "2028-01-01");
});

test("the birth year comes from the shifted birth date, with no month or day", () => {
  assert.equal(birthYearAfterShift(new Date("1984-08-14T00:00:00Z"), 0), 1984);
  assert.equal(birthYearAfterShift(new Date("1984-01-10T00:00:00Z"), -31), 1983);
  assert.equal(birthYearAfterShift(new Date("1984-12-30T00:00:00Z"), 40), 1985);
});

test("an invalid time zone fails instead of silently using UTC", () => {
  assert.throws(() => clinicWallTime(new Date("2026-03-02T01:30:00Z"), 0, "Not/AZone"));
});
