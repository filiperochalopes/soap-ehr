import assert from "node:assert/strict";
import test from "node:test";

import { ZodError } from "zod";

import {
  PATIENT_DUPLICATE_IDENTITY_MESSAGE,
  PATIENT_MERGE_ALREADY_MERGED_MESSAGE,
  PATIENT_MERGE_NOT_FOUND_MESSAGE,
  PATIENT_MERGE_SAME_MESSAGE,
  PATIENT_MERGE_TARGET_INACTIVE_MESSAGE,
  PATIENT_MERGED_MESSAGE,
  patientMergeErrorMessage,
  patientSaveErrorMessage,
} from "./patient-save-error";
import { patientInputSchema } from "./validation/patients";

const BASE = { birthDate: new Date("1984-03-09"), contacts: [], gender: "female", identifiers: [], isDraft: false, name: "Marina Alves", telecom: [] };

function firstError(overrides: Record<string, unknown>) {
  const result = patientInputSchema.safeParse({ ...BASE, ...overrides });
  assert.equal(result.success, false);
  return result.error as ZodError;
}

test("a validation error says, in Portuguese, what to fix in the field that is wrong", () => {
  assert.equal(patientSaveErrorMessage(firstError({ name: "Al" })), "Informe o nome completo (ao menos 3 letras).");
  assert.equal(
    patientSaveErrorMessage(firstError({ birthDate: null })),
    "Informe a data de nascimento, ou marque o cadastro como pendente.",
  );
  assert.equal(
    patientSaveErrorMessage(firstError({ identifiers: [{ system: "cpf", value: "" }] })),
    "Preencha o sistema e o valor de cada identificador, ou remova a linha.",
  );
  assert.equal(
    patientSaveErrorMessage(firstError({ telecom: [{ system: "", value: "71999990000" }] })),
    "Preencha o tipo e o valor de cada telefone ou e-mail, ou remova a linha.",
  );
  assert.equal(
    patientSaveErrorMessage(firstError({ contacts: [{ name: "Ana", relationship: "" }] })),
    "Preencha o nome e o parentesco de cada pessoa de contato, ou remova a linha.",
  );
});

test("a validation error with no issues, or on an unknown field, still gives a message", () => {
  assert.equal(patientSaveErrorMessage(new ZodError([])), "Os dados do paciente não são válidos.");
  assert.equal(patientSaveErrorMessage(firstError({ gender: "robot" })), "Os dados do paciente não são válidos.");
});

test("the two messages the person can act on are translated, and the thrown ones stay as the FHIR API sends them", () => {
  assert.equal(
    patientSaveErrorMessage(new Error(PATIENT_DUPLICATE_IDENTITY_MESSAGE)),
    "Já existe um paciente ativo com este nome e esta data de nascimento.",
  );
  assert.equal(
    patientSaveErrorMessage(new Error(PATIENT_MERGED_MESSAGE)),
    "Este cadastro foi mesclado em outro e não pode ser alterado. Use o cadastro que permaneceu.",
  );
  assert.equal(PATIENT_DUPLICATE_IDENTITY_MESSAGE, "A patient with this name and birth date already exists.");
  assert.equal(PATIENT_MERGED_MESSAGE, "Cannot update a merged patient. Use the surviving record.");
});

test("any other failure gives a generic message and never leaks the internal one", () => {
  const generic = "Não foi possível salvar o paciente. Confira se há identificadores repetidos.";

  assert.equal(patientSaveErrorMessage(new Error("connect ECONNREFUSED 10.0.0.5:5432")), generic);
  assert.equal(patientSaveErrorMessage("boom"), generic);
  assert.equal(patientSaveErrorMessage(null), generic);
  assert.ok(!patientSaveErrorMessage(new Error("password authentication failed")).includes("password"));
});

test("each merge refusal the person can act on is translated", () => {
  assert.equal(patientMergeErrorMessage(new Error(PATIENT_MERGE_SAME_MESSAGE)), "Escolha outro paciente como destino da mesclagem.");
  assert.equal(patientMergeErrorMessage(new Error(PATIENT_MERGE_NOT_FOUND_MESSAGE)), "Paciente não encontrado.");
  assert.equal(patientMergeErrorMessage(new Error(PATIENT_MERGE_ALREADY_MERGED_MESSAGE)), "Este cadastro já foi mesclado em outro.");
  assert.equal(
    patientMergeErrorMessage(new Error(PATIENT_MERGE_TARGET_INACTIVE_MESSAGE)),
    "O cadastro escolhido está inativo ou já foi mesclado em outro.",
  );
});

test("any other merge failure gives a generic message and never leaks the internal one", () => {
  const generic = "Não foi possível mesclar os cadastros.";

  assert.equal(patientMergeErrorMessage(new Error("deadlock detected on patient_pkey")), generic);
  assert.equal(patientMergeErrorMessage(undefined), generic);
  assert.ok(!patientMergeErrorMessage(new Error("deadlock detected on patient_pkey")).includes("deadlock"));
});

test("the merge messages the server throws are English and distinct, so each one maps to one answer", () => {
  const thrown = [
    PATIENT_MERGE_SAME_MESSAGE,
    PATIENT_MERGE_NOT_FOUND_MESSAGE,
    PATIENT_MERGE_ALREADY_MERGED_MESSAGE,
    PATIENT_MERGE_TARGET_INACTIVE_MESSAGE,
  ];

  assert.equal(new Set(thrown).size, thrown.length);
  assert.ok(thrown.every((message) => /^[\x20-\x7e]+$/.test(message)));
});
