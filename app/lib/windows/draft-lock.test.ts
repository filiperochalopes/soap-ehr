import assert from "node:assert/strict";
import test from "node:test";

import { decideOpenPatient, patientRecordPath } from "./draft-lock";

const BASE = { currentPatientId: 7, liveDraft: false, storedDraft: false, targetPatientId: 9 };

test("another patient with no draft opens straight away", () => {
  assert.equal(decideOpenPatient(BASE), "open");
});

test("another patient while there is text being written is locked", () => {
  assert.equal(decideOpenPatient({ ...BASE, liveDraft: true }), "lock");
});

test("another patient while a saved draft exists is locked, even if the form is not the open one", () => {
  assert.equal(decideOpenPatient({ ...BASE, storedDraft: true }), "lock");
});

test("opening the patient that is already open never locks", () => {
  assert.equal(decideOpenPatient({ ...BASE, liveDraft: true, storedDraft: true, targetPatientId: 7 }), "open");
});

test("with no record open (agenda, list, settings) there is nothing to lock", () => {
  assert.equal(decideOpenPatient({ ...BASE, currentPatientId: null, liveDraft: true, storedDraft: true }), "open");
});

test("the path of a record, with the appointment when there is one", () => {
  assert.equal(patientRecordPath(9), "/patients/9/soap");
  assert.equal(patientRecordPath(9, 31), "/patients/9/soap?appointmentId=31");
  assert.equal(patientRecordPath(9, null), "/patients/9/soap");
});
