/**
 * Datas da janela de agenda, como texto `AAAA-MM-DD` e `HH:mm`. Tudo por aritmética de calendário em
 * UTC, sem `Date` local, para o fuso do navegador não mudar o dia.
 */

const WEEKDAYS = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function parseDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }

  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  // Uma data que não existe (30 de fevereiro) rola para o mês seguinte e deixa de bater com o texto.
  return date.toISOString().slice(0, 10) === value ? date : null;
}

export function isDateValue(value: string): boolean {
  return parseDate(value) !== null;
}

export function shiftDate(value: string, days: number): string {
  const date = parseDate(value);
  if (!date) {
    throw new Error(`Invalid date: ${value}`);
  }

  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** A semana (segunda a domingo) que contém o dia. */
export function weekDays(value: string): string[] {
  const date = parseDate(value);
  if (!date) {
    throw new Error(`Invalid date: ${value}`);
  }

  const sinceMonday = (date.getUTCDay() + 6) % 7;
  const monday = shiftDate(value, -sinceMonday);
  return Array.from({ length: 7 }, (_, index) => shiftDate(monday, index));
}

/** "Quinta-feira, 12 nov 2026"; vazio se não é uma data. */
export function formatLongDate(value: string): string {
  const date = parseDate(value);
  if (!date) {
    return "";
  }

  return `${WEEKDAYS[date.getUTCDay()]}, ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function minutesOfDay(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function isTimeValue(value: string): boolean {
  return minutesOfDay(value) !== null;
}

/** Minutos entre dois horários do mesmo dia; `null` se algum não é um horário ou se o fim é anterior ao início. */
export function durationMinutes(start: string, end: string): number | null {
  const from = minutesOfDay(start);
  const to = minutesOfDay(end);

  return from === null || to === null || to < from ? null : to - from;
}
