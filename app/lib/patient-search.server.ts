import { parseBirthDateQuery, toSearchRow, type PatientSearchRow } from "~/lib/patient-search-view";
import { searchActivePatientIds, sortByIdOrder } from "~/lib/patients.server";
import { prisma } from "~/lib/prisma.server";

export const PATIENT_SEARCH_LIMIT = 20;

const include = { identifier: { select: { value: true }, take: 1 } } as const;

/**
 * Busca da janela "Buscar paciente": um campo só, para nome (aproximado, o mais próximo primeiro),
 * CPF/identificador ou data de nascimento. Sem texto, lista os cadastros ativos em ordem alfabética.
 * Devolve só o que a lista mostra, com o identificador já mascarado.
 */
export async function searchPatientRows(
  query: string,
  options: { limit?: number; now?: Date | string; timeZone: string },
): Promise<{ patients: PatientSearchRow[]; total: number }> {
  const limit = options.limit ?? PATIENT_SEARCH_LIMIT;
  const text = query.trim();
  const birthDate = parseBirthDateQuery(text);
  const viewOptions = { now: options.now, timeZone: options.timeZone };

  if (!text || birthDate) {
    const where = { active: true, ...(birthDate ? { birthDate: new Date(birthDate) } : {}) };
    const [rows, total] = await Promise.all([
      prisma.patient.findMany({ where, include, orderBy: { name: "asc" }, take: limit }),
      prisma.patient.count({ where }),
    ]);

    return { patients: rows.map((row) => toSearchRow(row, viewOptions)), total };
  }

  const rankedIds = await searchActivePatientIds(text, { matchIdentifier: true });
  const pageIds = rankedIds.slice(0, limit);
  const rows = sortByIdOrder(pageIds, await prisma.patient.findMany({ where: { id: { in: pageIds } }, include }));

  return { patients: rows.map((row) => toSearchRow(row, viewOptions)), total: rankedIds.length };
}
