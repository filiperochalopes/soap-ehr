/** Which cadastros make up one patient: merged ones resolve to the survivor. */
import { prisma } from "~/lib/prisma.server";

/** The patient itself plus every cadastro merged into it (directly or through other merges). */
export async function patientAndMergedIds(patientId: number): Promise<number[]> {
  const seen = new Set<number>([patientId]);
  let frontier = [patientId];

  while (frontier.length) {
    const merged = await prisma.patient.findMany({
      where: { mergedIntoPatientId: { in: frontier } },
      select: { id: true },
    });
    frontier = merged.map((patient) => patient.id).filter((id) => !seen.has(id));
    frontier.forEach((id) => seen.add(id));
  }

  return [...seen];
}

/** The active patient a cadastro resolves to, following merges; null when unknown, inactive or circular. */
export async function findCurrentPatient(patientId: number) {
  const visited = new Set<number>();
  let currentId = patientId;

  while (!visited.has(currentId)) {
    visited.add(currentId);
    const patient = await prisma.patient.findUnique({
      where: { id: currentId },
      select: { active: true, birthDate: true, gender: true, id: true, mergedIntoPatientId: true, name: true },
    });
    if (!patient) {
      return null;
    }
    if (!patient.mergedIntoPatientId) {
      return patient.active ? patient : null;
    }
    currentId = patient.mergedIntoPatientId;
  }

  return null; // circular merge link
}
