import assert from "node:assert/strict";
import test from "node:test";

import {
  EMPTY_PATIENT_VALUES,
  formDataToValues,
  hasPatientChanges,
  normalizeValues,
  parseStoredValues,
  toPatientEditableValues,
  type PatientEditableValues,
} from "./patient-form-values";

const BASE: PatientEditableValues = {
  active: true,
  birthDate: "1984-03-09",
  contacts: [{ name: "Ana Alves", relationship: "mãe" }],
  gender: "female",
  identifiers: [{ left: "cpf", right: "11144477735" }],
  isDraft: false,
  name: "Marina Alves",
  telecom: [{ left: "phone", right: "71999990000" }],
};

function form(entries: Array<[string, string]>) {
  const data = new FormData();
  for (const [key, value] of entries) {
    data.append(key, value);
  }
  return data;
}

test("a form is read into values, with repeated fields kept in pairs and in order", () => {
  const values = formDataToValues(
    form([
      ["name", "Marina Alves"],
      ["birthDate", "1984-03-09"],
      ["gender", "female"],
      ["isDraft", "on"],
      ["identifierSystem", "cpf"], ["identifierValue", "111"],
      ["identifierSystem", "cns"], ["identifierValue", "222"],
      ["telecomSystem", "phone"], ["telecomValue", "7199"],
      ["contactName", "Ana"], ["contactRelationship", "mãe"],
    ]),
  );

  assert.deepEqual(values, {
    active: true,
    birthDate: "1984-03-09",
    contacts: [{ name: "Ana", relationship: "mãe" }],
    gender: "female",
    identifiers: [{ left: "cpf", right: "111" }, { left: "cns", right: "222" }],
    isDraft: true,
    name: "Marina Alves",
    telecom: [{ left: "phone", right: "7199" }],
  });
});

test("an unchecked draft box is absent from the form, and means not a draft", () => {
  assert.equal(formDataToValues(form([["name", "A"]])).isDraft, false);
  assert.equal(formDataToValues(form([["isDraft", "on"]])).isDraft, true);
});

test("missing fields give empty values, never undefined", () => {
  assert.deepEqual(formDataToValues(form([])), {
    active: true,
    birthDate: "",
    contacts: [],
    gender: "",
    identifiers: [],
    isDraft: false,
    name: "",
    telecom: [],
  });
});

test("normalizing trims text and drops rows that are empty on both sides", () => {
  const values = normalizeValues({
    ...BASE,
    contacts: [{ name: " ", relationship: "" }],
    identifiers: [{ left: " cpf ", right: " 111 " }, { left: "", right: "" }],
    name: "  Marina Alves ",
    telecom: [],
  });

  assert.deepEqual(values.identifiers, [{ left: "cpf", right: "111" }]);
  assert.deepEqual(values.contacts, []);
  assert.equal(values.name, "Marina Alves");
});

test("a row with only one side filled is kept, so the server can say what is missing", () => {
  assert.deepEqual(normalizeValues({ ...BASE, identifiers: [{ left: "cpf", right: "" }] }).identifiers, [{ left: "cpf", right: "" }]);
  assert.deepEqual(normalizeValues({ ...BASE, telecom: [{ left: "", right: "7199" }] }).telecom, [{ left: "", right: "7199" }]);
});

test("the same data is not a change, even with a blank spare row or stray spaces", () => {
  const same = { ...BASE, identifiers: [...BASE.identifiers, { left: "", right: "" }], name: "Marina Alves " };

  assert.equal(hasPatientChanges(BASE, same), false);
  assert.equal(hasPatientChanges(BASE, BASE), false);
});

test("every kind of edit is a change", () => {
  const edits: PatientEditableValues[] = [
    { ...BASE, name: "Marina Almeida" },
    { ...BASE, birthDate: "1984-03-10" },
    { ...BASE, gender: "male" },
    { ...BASE, isDraft: true },
    { ...BASE, identifiers: [{ left: "cpf", right: "11144477736" }] },
    { ...BASE, identifiers: [{ left: "cns", right: "11144477735" }] },
    { ...BASE, identifiers: [] },
    { ...BASE, identifiers: [...BASE.identifiers, { left: "cns", right: "1" }] },
    { ...BASE, telecom: [{ left: "phone", right: "71999990001" }] },
    { ...BASE, telecom: [{ left: "email", right: "71999990000" }] },
    { ...BASE, contacts: [{ name: "Ana Alves", relationship: "tia" }] },
    { ...BASE, contacts: [{ name: "Ana", relationship: "mãe" }] },
    { ...BASE, contacts: [] },
  ];

  for (const edited of edits) {
    assert.equal(hasPatientChanges(BASE, edited), true, JSON.stringify(edited));
  }
});

test("the order of the rows matters", () => {
  const two = { ...BASE, identifiers: [{ left: "a", right: "1" }, { left: "b", right: "2" }] };
  const swapped = { ...BASE, identifiers: [{ left: "b", right: "2" }, { left: "a", right: "1" }] };

  assert.equal(hasPatientChanges(two, swapped), true);
});

test("a stored draft is read back only when it has exactly the expected shape", () => {
  assert.deepEqual(parseStoredValues(JSON.stringify(BASE)), BASE);
  assert.deepEqual(parseStoredValues(JSON.stringify({ ...BASE, identifiers: [], telecom: [], contacts: [] })), {
    ...BASE,
    contacts: [],
    identifiers: [],
    telecom: [],
  });
});

test("anything else in storage is ignored instead of breaking the form", () => {
  for (const bad of [
    "",
    "not json",
    "null",
    "[]",
    "42",
    JSON.stringify({ ...BASE, name: 5 }),
    JSON.stringify({ ...BASE, isDraft: "yes" }),
    JSON.stringify({ ...BASE, identifiers: "x" }),
    JSON.stringify({ ...BASE, identifiers: [{ left: "a" }] }),
    JSON.stringify({ ...BASE, contacts: [{ name: "a", relationship: 3 }] }),
    JSON.stringify({ ...BASE, telecom: [null] }),
    JSON.stringify({ name: "only a name" }),
  ]) {
    assert.equal(parseStoredValues(bad), null, bad);
  }
});

test("reading a stored draft drops fields it was not asked to keep", () => {
  const parsed = parseStoredValues(JSON.stringify({ ...BASE, extra: "x" }));

  assert.deepEqual(parsed, BASE);
  assert.ok(parsed && !("extra" in parsed));
});

test("a stored draft keeps the status it was saved with, and one without a true/false status is not trusted", () => {
  assert.equal(parseStoredValues(JSON.stringify({ ...BASE, active: false }))?.active, false);
  assert.equal(parseStoredValues(JSON.stringify({ ...BASE, active: "false" })), null);

  const { active: _active, ...withoutStatus } = BASE;
  assert.equal(parseStoredValues(JSON.stringify(withoutStatus)), null);
});

test("only the value \"false\" means inactive; a form with no status field is active", () => {
  assert.equal(formDataToValues(form([["active", "false"]])).active, false);
  assert.equal(formDataToValues(form([["active", "true"]])).active, true);
  assert.equal(formDataToValues(form([["name", "x"]])).active, true);
});

test("changing only the status is a change, and so is changing it back and forth correctly", () => {
  assert.equal(hasPatientChanges(BASE, { ...BASE, active: false }), true);
  assert.equal(hasPatientChanges({ ...BASE, active: false }, { ...BASE, active: false }), false);
  assert.equal(normalizeValues({ ...BASE, active: false }).active, false);
});

test("only the box value \"on\" means a draft", () => {
  assert.equal(formDataToValues(form([["isDraft", "false"]])).isDraft, false);
  assert.equal(formDataToValues(form([["isDraft", ""]])).isDraft, false);
});

test("a field sent more times on one side than the other keeps the pair, with an empty other side", () => {
  const values = formDataToValues(
    form([
      ["identifierSystem", "cpf"], ["identifierSystem", "cns"], ["identifierValue", "111"],
      ["contactName", "Ana"], ["contactName", "Bia"], ["contactRelationship", "mãe"],
    ]),
  );

  assert.deepEqual(values.identifiers, [{ left: "cpf", right: "111" }, { left: "cns", right: "" }]);
  assert.deepEqual(values.contacts, [{ name: "Ana", relationship: "mãe" }, { name: "Bia", relationship: "" }]);
});

test("normalizing also trims the birth date and the gender", () => {
  const values = normalizeValues({ ...BASE, birthDate: " 1984-03-09 ", gender: " female " });

  assert.equal(values.birthDate, "1984-03-09");
  assert.equal(values.gender, "female");
  assert.equal(hasPatientChanges(BASE, { ...BASE, birthDate: " 1984-03-09 ", gender: " female " }), false);
});

test("a blank spare row is dropped from every list, and a half-filled contact is kept", () => {
  const values = normalizeValues({
    ...BASE,
    contacts: [{ name: "Ana", relationship: "" }, { name: "", relationship: "mãe" }, { name: "", relationship: "" }],
    telecom: [{ left: "", right: "" }, { left: "phone", right: "7199" }],
  });

  assert.deepEqual(values.telecom, [{ left: "phone", right: "7199" }]);
  assert.deepEqual(values.contacts, [{ name: "Ana", relationship: "" }, { name: "", relationship: "mãe" }]);
});

test("a stored draft whose birth date, gender or list rows are the wrong type is ignored", () => {
  for (const bad of [
    JSON.stringify({ ...BASE, birthDate: 19840309 }),
    JSON.stringify({ ...BASE, birthDate: null }),
    JSON.stringify({ ...BASE, gender: 1 }),
    JSON.stringify({ ...BASE, gender: undefined }),
    JSON.stringify({ ...BASE, identifiers: [{ right: "only the right side" }] }),
    JSON.stringify({ ...BASE, telecom: [{ right: "7199" }] }),
    JSON.stringify({ ...BASE, contacts: [{ relationship: "mãe" }] }),
    JSON.stringify({ ...BASE, identifiers: [[]] }),
  ]) {
    assert.equal(parseStoredValues(bad), null, bad);
  }
});

test("a stored row with an extra field comes back with only the known ones", () => {
  const stored = JSON.stringify({
    ...BASE,
    contacts: [{ name: "Ana", relationship: "mãe", extra: 1 }],
    identifiers: [{ left: "cpf", right: "111", extra: 1 }],
    telecom: [{ left: "phone", right: "7199", extra: 1 }],
  });

  assert.deepEqual(parseStoredValues(stored), {
    ...BASE,
    contacts: [{ name: "Ana", relationship: "mãe" }],
    identifiers: [{ left: "cpf", right: "111" }],
    telecom: [{ left: "phone", right: "7199" }],
  });
});

test("a patient record becomes the form values: date as a field value, lower-case gender, pairs for identifiers and telecom", () => {
  const values = toPatientEditableValues({
    active: true,
    birthDate: new Date("1984-03-09T00:00:00.000Z"),
    contacts: [{ name: "Ana Alves", relationship: "mãe" }],
    gender: "FEMALE",
    identifier: [{ system: "cpf", value: "12345678901" }],
    isDraft: false,
    name: "Marina Alves",
    telecom: [{ system: "phone", value: "11999990000" }],
  });

  assert.deepEqual(values, {
    active: true,
    birthDate: "1984-03-09",
    contacts: [{ name: "Ana Alves", relationship: "mãe" }],
    gender: "female",
    identifiers: [{ left: "cpf", right: "12345678901" }],
    isDraft: false,
    name: "Marina Alves",
    telecom: [{ left: "phone", right: "11999990000" }],
  });
});

test("a patient without a birth date gives an empty field, and extra record fields are not copied", () => {
  const values = toPatientEditableValues({
    birthDate: null,
    contacts: [],
    gender: "unknown",
    identifier: [],
    isDraft: true,
    name: "Sem nascimento",
    telecom: [],
    ...({ id: 7 } as object),
    active: false,
  });

  assert.equal(values.birthDate, "");
  assert.equal(values.isDraft, true);
  assert.equal(values.active, false);
  assert.ok(!("id" in values));
});

test("a new-patient form starts active and blank, and its blank spare rows are not a change", () => {
  assert.equal(EMPTY_PATIENT_VALUES.active, true);
  assert.equal(EMPTY_PATIENT_VALUES.name, "");
  // O mesmo valor da primeira opção do campo Sexo: se divergisse, o cadastro novo já nasceria "com alterações".
  assert.equal(EMPTY_PATIENT_VALUES.gender, "female");
  assert.equal(
    hasPatientChanges(EMPTY_PATIENT_VALUES, {
      ...EMPTY_PATIENT_VALUES,
      contacts: [{ name: "", relationship: "" }],
      identifiers: [{ left: "", right: "" }],
      telecom: [{ left: "", right: "" }],
    }),
    false,
  );
  assert.equal(hasPatientChanges(EMPTY_PATIENT_VALUES, { ...EMPTY_PATIENT_VALUES, name: "M" }), true);
});
