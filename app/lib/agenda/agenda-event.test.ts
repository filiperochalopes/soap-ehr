import assert from "node:assert/strict";
import test from "node:test";

import { APPOINTMENT_STATUSES, DEFAULT_APPOINTMENT_TYPE, parseEventForm } from "./agenda-event";

function form(overrides: Record<string, string | null> = {}) {
  const base: Record<string, string> = {
    appointmentId: "",
    date: "2026-11-12",
    end: "09:30",
    patientId: "7",
    start: "09:00",
    status: "booked",
  };
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...base, ...overrides })) {
    if (value !== null) {
      data.append(key, value);
    }
  }
  return data;
}

test("a complete form gives the event, with the default type for a new one", () => {
  assert.deepEqual(parseEventForm(form()), {
    ok: true,
    value: { appointmentId: null, appointmentType: DEFAULT_APPOINTMENT_TYPE, date: "2026-11-12", end: "09:30", patientId: 7, start: "09:00", status: "booked" },
  });
});

test("an existing event keeps its id and its type, and the type is trimmed", () => {
  const parsed = parseEventForm(form({ appointmentId: "31", appointmentType: "  Retorno  " }));

  assert.ok(parsed.ok);
  assert.equal(parsed.value.appointmentId, 31);
  assert.equal(parsed.value.appointmentType, "Retorno");
});

test("a blank type falls back to the default", () => {
  const parsed = parseEventForm(form({ appointmentType: "   " }));

  assert.ok(parsed.ok);
  assert.equal(parsed.value.appointmentType, DEFAULT_APPOINTMENT_TYPE);
});

test("a patient is required, and must be a positive whole number", () => {
  for (const bad of ["", "0", "-4", "1.5", "abc", "7x", "0x10", "1e3", " "]) {
    assert.deepEqual(parseEventForm(form({ patientId: bad })), { error: "patient", ok: false }, bad);
  }
  assert.deepEqual(parseEventForm(form({ patientId: null })), { error: "patient", ok: false });
});

test("the date must be a real date", () => {
  for (const bad of ["", "2026-02-30", "12/11/2026", "2026-11-12T09:00"]) {
    assert.deepEqual(parseEventForm(form({ date: bad })), { error: "date", ok: false }, bad);
  }
});

test("the times must be times of the day", () => {
  for (const bad of ["", "9:00", "24:00", "09:60", "09:00:00"]) {
    assert.deepEqual(parseEventForm(form({ start: bad })), { error: "time", ok: false }, `start ${bad}`);
    assert.deepEqual(parseEventForm(form({ end: bad })), { error: "time", ok: false }, `end ${bad}`);
  }
});

test("the end must be later than the start", () => {
  assert.deepEqual(parseEventForm(form({ end: "09:00" })), { error: "order", ok: false });
  assert.deepEqual(parseEventForm(form({ end: "08:59" })), { error: "order", ok: false });
  assert.equal(parseEventForm(form({ end: "09:01" })).ok, true);
});

test("the status must be one of the known statuses", () => {
  for (const status of APPOINTMENT_STATUSES) {
    assert.equal(parseEventForm(form({ status })).ok, true, status);
  }
  for (const bad of ["", "Booked", "agendado", "done", "booked "]) {
    assert.deepEqual(parseEventForm(form({ status: bad })), { error: "status", ok: false }, bad);
  }
});

test("the first problem found is the one reported, in the order patient, date, time, order, status", () => {
  assert.deepEqual(parseEventForm(form({ date: "x", patientId: "", status: "x" })), { error: "patient", ok: false });
  assert.deepEqual(parseEventForm(form({ date: "x", end: "08:00", status: "x" })), { error: "date", ok: false });
  assert.deepEqual(parseEventForm(form({ end: "08:00", start: "xx", status: "x" })), { error: "time", ok: false });
  assert.deepEqual(parseEventForm(form({ end: "08:00", status: "x" })), { error: "order", ok: false });
});

test("the known statuses are the FHIR appointment statuses the agenda page already offered", () => {
  assert.deepEqual([...APPOINTMENT_STATUSES], [
    "proposed", "pending", "booked", "arrived", "fulfilled", "cancelled", "noshow", "entered-in-error", "checked-in", "waitlist",
  ]);
});
