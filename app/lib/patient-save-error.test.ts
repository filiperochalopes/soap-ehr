import assert from "node:assert/strict";
import test from "node:test";

import { ZodError } from "zod";

import { PATIENT_DUPLICATE_IDENTITY_MESSAGE, PATIENT_MERGED_MESSAGE, patientSaveErrorMessage } from "./patient-save-error";
import { patientInputSchema } from "./validation/patients";

test("a validation error gives the first thing that is wrong", () => {
  const result = patientInputSchema.safeParse({
    birthDate: null,
    contacts: [],
    gender: "female",
    identifiers: [],
    isDraft: false,
    name: "Al",
    telecom: [],
  });
  assert.equal(result.success, false);

  assert.equal(patientSaveErrorMessage(result.error), "Name is required");
});

test("a validation error with no issues still gives a message", () => {
  assert.equal(patientSaveErrorMessage(new ZodError([])), "Invalid patient data.");
});

test("the two messages the person can act on are passed through", () => {
  assert.equal(patientSaveErrorMessage(new Error(PATIENT_DUPLICATE_IDENTITY_MESSAGE)), PATIENT_DUPLICATE_IDENTITY_MESSAGE);
  assert.equal(patientSaveErrorMessage(new Error(PATIENT_MERGED_MESSAGE)), PATIENT_MERGED_MESSAGE);
  assert.equal(PATIENT_MERGED_MESSAGE, "Cannot update a merged patient. Use the surviving record.");
});

test("any other failure gives a generic message and never leaks the internal one", () => {
  const generic = "Could not update the patient. Check duplicated identifiers.";

  assert.equal(patientSaveErrorMessage(new Error("connect ECONNREFUSED 10.0.0.5:5432")), generic);
  assert.equal(patientSaveErrorMessage("boom"), generic);
  assert.equal(patientSaveErrorMessage(null), generic);
  assert.ok(!patientSaveErrorMessage(new Error("password authentication failed")).includes("password"));
});
