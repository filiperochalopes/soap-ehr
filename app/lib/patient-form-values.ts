/**
 * Valores do formulário de cadastro do paciente, sem React nem servidor: ler o formulário, saber se
 * há alterações não salvas e ler com segurança um rascunho guardado no navegador.
 */

import { toDateInputValue } from "~/lib/utils";

export type PairItem = { left: string; right: string };
export type ContactItem = { name: string; relationship: string };

/** O que o médico edita no cadastro. `active` é a situação (ativo ou inativo) e só aparece no formulário de um paciente já cadastrado. */
export type PatientEditableValues = {
  active: boolean;
  birthDate: string;
  contacts: ContactItem[];
  gender: string;
  identifiers: PairItem[];
  isDraft: boolean;
  name: string;
  telecom: PairItem[];
};

/** O ponto de partida de um cadastro novo: ativo e em branco, com o sexo que o formulário oferece primeiro. */
export const EMPTY_PATIENT_VALUES: PatientEditableValues = {
  active: true,
  birthDate: "",
  contacts: [],
  gender: "female",
  identifiers: [],
  isDraft: false,
  name: "",
  telecom: [],
};

/** Os valores do formulário de cadastro a partir do registro do paciente (janela de detalhes). */
export function toPatientEditableValues(patient: {
  active: boolean;
  birthDate: Date | null;
  contacts: Array<{ name: string; relationship: string }>;
  gender: string;
  identifier: Array<{ system: string; value: string }>;
  isDraft: boolean;
  name: string;
  telecom: Array<{ system: string; value: string }>;
}): PatientEditableValues {
  return {
    active: patient.active,
    birthDate: toDateInputValue(patient.birthDate),
    contacts: patient.contacts.map((contact) => ({ name: contact.name, relationship: contact.relationship })),
    gender: patient.gender.toLowerCase(),
    identifiers: patient.identifier.map((identifier) => ({ left: identifier.system, right: identifier.value })),
    isDraft: patient.isDraft,
    name: patient.name,
    telecom: patient.telecom.map((contactPoint) => ({ left: contactPoint.system, right: contactPoint.value })),
  };
}

function text(value: FormDataEntryValue | null) {
  return typeof value === "string" ? value : "";
}

function pairs(data: FormData, left: string, right: string): PairItem[] {
  const lefts = data.getAll(left).map(text);
  const rights = data.getAll(right).map(text);

  return lefts.map((item, index) => ({ left: item, right: rights[index] ?? "" }));
}

export function formDataToValues(data: FormData): PatientEditableValues {
  const contactNames = data.getAll("contactName").map(text);
  const contactRelationships = data.getAll("contactRelationship").map(text);

  return {
    // Só "false" inativa: um formulário sem o campo de situação (paciente novo) é ativo.
    active: data.get("active") !== "false",
    birthDate: text(data.get("birthDate")),
    contacts: contactNames.map((name, index) => ({ name, relationship: contactRelationships[index] ?? "" })),
    gender: text(data.get("gender")),
    identifiers: pairs(data, "identifierSystem", "identifierValue"),
    isDraft: data.get("isDraft") === "on",
    name: text(data.get("name")),
    telecom: pairs(data, "telecomSystem", "telecomValue"),
  };
}

/** Sem espaços nas pontas e sem as linhas em branco que o formulário mantém de reserva; linha com um lado só fica. */
export function normalizeValues(values: PatientEditableValues): PatientEditableValues {
  const pair = (item: PairItem) => ({ left: item.left.trim(), right: item.right.trim() });
  const contact = (item: ContactItem) => ({ name: item.name.trim(), relationship: item.relationship.trim() });

  return {
    active: values.active,
    birthDate: values.birthDate.trim(),
    contacts: values.contacts.map(contact).filter((item) => item.name || item.relationship),
    gender: values.gender.trim(),
    identifiers: values.identifiers.map(pair).filter((item) => item.left || item.right),
    isDraft: values.isDraft,
    name: values.name.trim(),
    telecom: values.telecom.map(pair).filter((item) => item.left || item.right),
  };
}

export function hasPatientChanges(saved: PatientEditableValues, current: PatientEditableValues): boolean {
  return JSON.stringify(normalizeValues(saved)) !== JSON.stringify(normalizeValues(current));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringPairList<K extends string, V extends string>(value: unknown, first: K, second: V) {
  return (
    Array.isArray(value) &&
    value.every((item) => isRecord(item) && typeof item[first] === "string" && typeof item[second] === "string")
  );
}

/** Lê o rascunho guardado; qualquer coisa fora do formato esperado vira `null`, nunca um erro. */
export function parseStoredValues(stored: string): PatientEditableValues | null {
  let data: unknown;
  try {
    data = JSON.parse(stored);
  } catch {
    return null;
  }

  if (
    !isRecord(data) ||
    typeof data.active !== "boolean" ||
    typeof data.name !== "string" ||
    typeof data.birthDate !== "string" ||
    typeof data.gender !== "string" ||
    typeof data.isDraft !== "boolean" ||
    !isStringPairList(data.identifiers, "left", "right") ||
    !isStringPairList(data.telecom, "left", "right") ||
    !isStringPairList(data.contacts, "name", "relationship")
  ) {
    return null;
  }

  const pair = (item: PairItem) => ({ left: item.left, right: item.right });
  const contact = (item: ContactItem) => ({ name: item.name, relationship: item.relationship });

  return {
    active: data.active,
    birthDate: data.birthDate,
    contacts: (data.contacts as ContactItem[]).map(contact),
    gender: data.gender,
    identifiers: (data.identifiers as PairItem[]).map(pair),
    isDraft: data.isDraft,
    name: data.name,
    telecom: (data.telecom as PairItem[]).map(pair),
  };
}
