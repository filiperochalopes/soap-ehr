import { patientSaveErrorMessage } from "~/lib/patient-save-error";
import type { PatientEditableValues } from "~/lib/patient-form-values";
import { savePatient } from "~/lib/patients.server";
import { prisma } from "~/lib/prisma.server";
import { parsePatientForm } from "~/lib/validation/patients";
import { toDateInputValue } from "~/lib/utils";

export type PatientDetails = {
  patient: {
    active: boolean;
    id: number;
    isDraft: boolean;
    mergedInto: { id: number; name: string } | null;
    name: string;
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
    },
    values: {
      birthDate: toDateInputValue(patient.birthDate),
      contacts: patient.contacts.map((contact) => ({ name: contact.name, relationship: contact.relationship })),
      gender: patient.gender.toLowerCase(),
      identifiers: patient.identifier.map((identifier) => ({ left: identifier.system, right: identifier.value })),
      isDraft: patient.isDraft,
      name: patient.name,
      telecom: patient.telecom.map((contactPoint) => ({ left: contactPoint.system, right: contactPoint.value })),
    },
  };
}

/**
 * Salva o cadastro vindo da janela de detalhes. Devolve o resultado em vez de redirecionar: um
 * redirecionamento tiraria o médico do prontuário. Não mexe em `active` (ativar e inativar é da
 * página de cadastro), então um paciente inativo continua inativo.
 */
export async function savePatientDetails(
  formData: FormData,
  actorUserId: number,
  patientId: number,
): Promise<{ ok: true } | { error: string }> {
  try {
    await savePatient(parsePatientForm(formData), actorUserId, patientId, {});
    return { ok: true };
  } catch (error) {
    return { error: patientSaveErrorMessage(error) };
  }
}
