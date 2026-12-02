import assert from "node:assert/strict";
import test from "node:test";

import { durationMinutes, formatLongDate, isDateValue, isTimeValue, shiftDate, weekDays } from "./agenda-date";

test("a date moves by days across month and year ends, and in leap years", () => {
  assert.equal(shiftDate("2026-11-12", 1), "2026-11-13");
  assert.equal(shiftDate("2026-11-12", -1), "2026-11-11");
  assert.equal(shiftDate("2026-11-30", 1), "2026-12-01");
  assert.equal(shiftDate("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDate("2027-01-01", -1), "2026-12-31");
  assert.equal(shiftDate("2024-02-28", 1), "2024-02-29");
  assert.equal(shiftDate("2026-02-28", 1), "2026-03-01");
  assert.equal(shiftDate("2026-11-12", 7), "2026-11-19");
  assert.equal(shiftDate("2026-11-12", 0), "2026-11-12");
});

test("the week is Monday to Sunday and holds the given day, whichever day it is", () => {
  const expected = ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"];

  for (const day of expected) {
    assert.deepEqual(weekDays(day), expected, day);
  }
});

test("a week can cross a month and a year", () => {
  assert.deepEqual(weekDays("2026-12-31"), ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  assert.deepEqual(weekDays("2026-12-01")[0], "2026-11-30");
});

test("the long date has the weekday, the day, the short month and the year", () => {
  assert.equal(formatLongDate("2026-11-12"), "Quinta-feira, 12 nov 2026");
  assert.equal(formatLongDate("2026-12-01"), "Terça-feira, 1 dez 2026");
  assert.equal(formatLongDate("2026-11-15"), "Domingo, 15 nov 2026");
  assert.equal(formatLongDate("2026-11-09"), "Segunda-feira, 9 nov 2026");
});

test("every weekday and every month has its own name", () => {
  const days = weekDays("2026-11-12").map((day) => formatLongDate(day).split(",")[0]);
  assert.deepEqual(days, ["Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado", "Domingo"]);

  const months = Array.from({ length: 12 }, (_, month) => formatLongDate(`2026-${String(month + 1).padStart(2, "0")}-15`).split(" ")[2]);
  assert.deepEqual(months, ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]);
});

test("an invalid date gives an empty long date, and is not a date value", () => {
  for (const bad of ["", "ontem", "2026-13-01", "2026-02-30", "2026-1-5", "12/11/2026", "2026-11-12T09:00"]) {
    assert.equal(formatLongDate(bad), "", bad);
    assert.equal(isDateValue(bad), false, bad);
  }
  assert.equal(isDateValue("2026-11-12"), true);
  assert.equal(isDateValue("2024-02-29"), true);
  assert.equal(isDateValue("2026-02-29"), false);
});

test("the duration is the minutes between two times of the same day", () => {
  assert.equal(durationMinutes("09:00", "09:30"), 30);
  assert.equal(durationMinutes("09:15", "10:45"), 90);
  assert.equal(durationMinutes("00:00", "23:59"), 1439);
  assert.equal(durationMinutes("09:00", "09:00"), 0);
});

test("an end before the start, or a time that is not a time, has no duration", () => {
  assert.equal(durationMinutes("10:00", "09:00"), null);
  for (const bad of ["", "9:00", "24:00", "09:60", "ab:cd", "09:00:00"]) {
    assert.equal(durationMinutes(bad, "10:00"), null, bad);
    assert.equal(durationMinutes("09:00", bad), null, bad);
  }
});

test("a time of the day is HH:mm with two digits each, from 00:00 to 23:59", () => {
  for (const good of ["00:00", "09:05", "12:30", "23:59"]) {
    assert.equal(isTimeValue(good), true, good);
  }
  for (const bad of ["", "9:00", "09:5", "24:00", "23:60", "09:00:00", " 09:00", "09:00 ", "0900", "aa:bb"]) {
    assert.equal(isTimeValue(bad), false, bad);
  }
});
