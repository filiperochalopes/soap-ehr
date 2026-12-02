/** Dia do atendimento na barra do paciente, como "12 nov 2026". Lê o texto do valor, sem passar por `Date`, para o fuso do navegador não mudar o dia. */
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export function formatEncounterDay(value: string | null | undefined): string {
  const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(value) : null;
  if (!match) {
    return "";
  }

  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return "";
  }

  return `${day} ${MONTHS[month - 1]} ${match[1]}`;
}
