import { agentInitials } from "~/lib/privacy/agent-identity";
import { formatPatientAge } from "~/lib/utils";

/**
 * Como a janela de busca mostra um paciente. O mascaramento acontece aqui, no servidor: o
 * identificador completo nunca chega ao navegador na lista de resultados.
 */

const BULLET = "•";

/** CPF (11 dígitos, com ou sem pontuação) mostra só os seis do meio; qualquer outro, só os 4 últimos caracteres. */
export function maskIdentifier(value: string): string {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (/^[\d.\-\s]+$/.test(trimmed) && digits.length === 11) {
    return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  }

  if (trimmed.length <= 4) {
    return BULLET.repeat(trimmed.length);
  }

  return BULLET.repeat(trimmed.length - 4) + trimmed.slice(-4);
}

/** Primeira e última palavra do nome, sem acento nem conectivos ("da", "de"); "?" sem nome. */
export function avatarInitials(name: string): string {
  const letters = agentInitials(name);
  if (!letters) {
    return "?";
  }

  return letters.length > 1 ? letters[0] + letters[letters.length - 1] : letters;
}

/** "1984-03-09" -> "09/03/1984", sem passar por Date (o fuso do navegador não pode mudar o dia). */
export function formatBirthDate(value: string | null): string | null {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  return match ? `${match[3]}/${match[2]}/${match[1]}` : null;
}

/** "09/03/1984" ou "1984-03-09" (e só isso) vira "1984-03-09"; uma data que não existe (31/02) ou anterior a 1900 não conta. */
export function parseBirthDateQuery(query: string): string | null {
  const text = query.trim();
  const dayFirst = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const parts = dayFirst ? [dayFirst[3], dayFirst[2], dayFirst[1]] : iso ? [iso[1], iso[2], iso[3]] : null;
  if (!parts || Number(parts[0]) < 1900) {
    return null;
  }

  const candidate = `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
  const date = new Date(`${candidate}T00:00:00Z`);

  // Uma data que não existe (31/02) rola para o mês seguinte e deixa de bater com o texto.
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === candidate ? candidate : null;
}

export type PatientSearchRow = {
  age: string | null;
  birthDate: string | null;
  id: number;
  identifier: string | null;
  initials: string;
  isDraft: boolean;
  name: string;
};

export function toSearchRow(
  patient: {
    birthDate: Date | null;
    id: number;
    identifier: Array<{ value: string }>;
    isDraft: boolean;
    name: string;
  },
  options: { now?: Date | string; timeZone: string },
): PatientSearchRow {
  const identifier = patient.identifier[0] ? maskIdentifier(patient.identifier[0].value) : "";

  return {
    age: formatPatientAge(patient.birthDate, options),
    birthDate: patient.birthDate ? patient.birthDate.toISOString().slice(0, 10) : null,
    id: patient.id,
    identifier: identifier || null,
    initials: avatarInitials(patient.name),
    isDraft: patient.isDraft,
    name: patient.name,
  };
}
