import { ZodError } from "zod";

/** Mensagens que a pessoa pode agir sobre; qualquer outra falha vira a genérica, sem vazar o erro interno. */
export const PATIENT_DUPLICATE_IDENTITY_MESSAGE = "A patient with this name and birth date already exists.";
export const PATIENT_MERGED_MESSAGE = "Cannot update a merged patient. Use the surviving record.";

const GENERIC_MESSAGE = "Could not update the patient. Check duplicated identifiers.";

/** Texto de erro ao salvar o cadastro de um paciente, igual para a página de cadastro e para a janela de detalhes. */
export function patientSaveErrorMessage(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues[0]?.message ?? "Invalid patient data.";
  }

  if (error instanceof Error && (error.message === PATIENT_MERGED_MESSAGE || error.message === PATIENT_DUPLICATE_IDENTITY_MESSAGE)) {
    return error.message;
  }

  return GENERIC_MESSAGE;
}
