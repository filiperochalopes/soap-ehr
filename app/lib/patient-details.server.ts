import { patientMergeErrorMessage, patientSaveErrorMessage } from "~/lib/patient-save-error";
import { toPatientEditableValues, type PatientEditableValues } from "~/lib/patient-form-values";
import { mergePatientRecords, savePatient } from "~/lib/patients.server";
import { prisma } from "~/lib/prisma.server";
import { parsePatientForm } from "~/lib/validation/patients";

export type PatientDetails = {
  patient: {
    active: boolean;
    id: number;
    isDraft: boolean;
    mergedInto: { id: number; name: string } | null;
    name: string;
    /** Cadastros que foram mesclados neste. */
    replaces: Array<{ id: number; name: string }>;
  };
  values: PatientEditableValues;
};

/** O cadastro como a janela de detalhes o edita. `null` se o paciente não existe. */
export async function loadPatientDetails(patientId: number): Promise<PatientDetails | null> {
  const patient = await prisma.patient.findUnique({
    where: { id: patientId },
    include: {
      contacts: true,
      identifier: true,
      mergedInto: { select: { id: true, name: true } },
      replaces: { orderBy: { name: "asc" }, select: { id: true, name: true } },
      telecom: true,
    },
  });

  if (!patient) {
    return null;
  }

  return {
    patient: {
      active: patient.active,
      id: patient.id,
      isDraft: patient.isDraft,
      mergedInto: patient.mergedInto,
      name: patient.name,
      replaces: patient.replaces,
    },
    values: toPatientEditableValues(patient),
  };
}

/**
 * Salva o cadastro vindo da janela de detalhes. Devolve o resultado em vez de redirecionar: um
 * redirecionamento tiraria o médico do prontuário. A situação (ativo/inativo) só muda se o
 * formulário trouxer o campo `active`; sem ele, um paciente inativo continua inativo.
 */
export async function savePatientDetails(
  formData: FormData,
  actorUserId: number,
  patientId: number,
): Promise<{ ok: true } | { error: string }> {
  try {
    const status = formData.get("active");
    await savePatient(parsePatientForm(formData), actorUserId, patientId, status === null ? {} : { active: status !== "false" });
    return { ok: true };
  } catch (error) {
    return { error: patientSaveErrorMessage(error) };
  }
}

/** Cadastra um paciente novo, sempre ativo (o formulário de cadastro não tem campo de situação). */
export async function createPatientDetails(
  formData: FormData,
  actorUserId: number,
): Promise<{ ok: true; patientId: number } | { error: string }> {
  try {
    const patient = await savePatient(parsePatientForm(formData), actorUserId);
    return { ok: true, patientId: patient.id };
  } catch (error) {
    return { error: patientSaveErrorMessage(error) };
  }
}

/** Mescla o paciente no destino escolhido (o campo `targetPatientId`); ele fica inativo e aponta para o destino. */
export async function mergePatientDetails(
  formData: FormData,
  actorUserId: number,
  patientId: number,
): Promise<{ ok: true; targetPatientId: number } | { error: string }> {
  const targetPatientId = Number(formData.get("targetPatientId"));
  if (!Number.isInteger(targetPatientId) || targetPatientId <= 0) {
    return { error: "Escolha o paciente de destino." };
  }

  try {
    await mergePatientRecords({ actorUserId, sourcePatientId: patientId, targetPatientId });
    return { ok: true, targetPatientId };
  } catch (error) {
    return { error: patientMergeErrorMessage(error) };
  }
}
