import { ZodError } from "zod";

/**
 * O que o servidor lança (em inglês: a API FHIR repete estas mensagens para clientes externos) e o
 * que a interface mostra (em português). Qualquer falha fora das conhecidas vira a mensagem
 * genérica, sem vazar o erro interno.
 */
export const PATIENT_DUPLICATE_IDENTITY_MESSAGE = "A patient with this name and birth date already exists.";
export const PATIENT_MERGED_MESSAGE = "Cannot update a merged patient. Use the surviving record.";

export const PATIENT_MERGE_SAME_MESSAGE = "Select a different patient as the merge target.";
export const PATIENT_MERGE_NOT_FOUND_MESSAGE = "Patient not found.";
export const PATIENT_MERGE_ALREADY_MERGED_MESSAGE = "This patient has already been merged into another record.";
export const PATIENT_MERGE_TARGET_INACTIVE_MESSAGE = "The selected merge target is inactive.";

const SAVE_MESSAGES = new Map([
  [PATIENT_DUPLICATE_IDENTITY_MESSAGE, "Já existe um paciente ativo com este nome e esta data de nascimento."],
  [PATIENT_MERGED_MESSAGE, "Este cadastro foi mesclado em outro e não pode ser alterado. Use o cadastro que permaneceu."],
]);

const MERGE_MESSAGES = new Map([
  [PATIENT_MERGE_SAME_MESSAGE, "Escolha outro paciente como destino da mesclagem."],
  [PATIENT_MERGE_NOT_FOUND_MESSAGE, "Paciente não encontrado."],
  [PATIENT_MERGE_ALREADY_MERGED_MESSAGE, "Este cadastro já foi mesclado em outro."],
  [PATIENT_MERGE_TARGET_INACTIVE_MESSAGE, "O cadastro escolhido está inativo ou já foi mesclado em outro."],
]);

/** O que consertar, pelo campo que a validação recusou (o texto do esquema é da API e fica em inglês). */
const FIELD_MESSAGES: Record<string, string> = {
  birthDate: "Informe a data de nascimento, ou marque o cadastro como pendente.",
  contacts: "Preencha o nome e o parentesco de cada pessoa de contato, ou remova a linha.",
  identifiers: "Preencha o sistema e o valor de cada identificador, ou remova a linha.",
  name: "Informe o nome completo (ao menos 3 letras).",
  telecom: "Preencha o tipo e o valor de cada telefone ou e-mail, ou remova a linha.",
};

/** Texto, para a interface, de um erro ao salvar o cadastro de um paciente. */
export function patientSaveErrorMessage(error: unknown): string {
  if (error instanceof ZodError) {
    return FIELD_MESSAGES[String(error.issues[0]?.path[0])] ?? "Os dados do paciente não são válidos.";
  }

  return (error instanceof Error && SAVE_MESSAGES.get(error.message)) || "Não foi possível salvar o paciente. Confira se há identificadores repetidos.";
}

/** Texto, para a interface, de um erro ao mesclar dois cadastros. */
export function patientMergeErrorMessage(error: unknown): string {
  return (error instanceof Error && MERGE_MESSAGES.get(error.message)) || "Não foi possível mesclar os cadastros.";
}
