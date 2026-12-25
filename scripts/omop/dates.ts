/**
 * Date policy of the de-identified projection (docs/plano-v0.4.md, 4.3). Pure, no I/O.
 *
 * Every event of one person moves by the SAME private number of whole calendar days, so intervals, order and the time
 * of day survive and nothing real is exposed. The number is stored in `soap_ehr_etl` and never leaves it. The range and
 * the "year only" birth rule are defaults pending the deployment decision on granularity (docs/omop.md).
 */
import { randomInt } from "node:crypto";

export const DATE_SHIFT_MIN_DAYS = 31;
export const DATE_SHIFT_MAX_DAYS = 365;

type RandomInt = (min: number, max: number) => number;

/** A non-zero shift in whole days, sign and magnitude uniform: -365..-31 or 31..365. */
export function randomShiftDays(random: RandomInt = randomInt): number {
  const negative = random(0, 2) === 0;
  const magnitude = DATE_SHIFT_MIN_DAYS + random(0, DATE_SHIFT_MAX_DAYS - DATE_SHIFT_MIN_DAYS + 1);
  return negative ? -magnitude : magnitude;
}

function pad(value: number, width = 2) {
  return String(value).padStart(width, "0");
}

/** Clinic wall-clock time of an instant, moved by `shiftDays` calendar days, as OMOP's `TIMESTAMP WITHOUT TIME ZONE`. */
export function clinicWallTime(instant: Date, shiftDays: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(instant);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const moved = new Date(Date.UTC(value("year"), value("month") - 1, value("day") + shiftDays));
  const date = `${pad(moved.getUTCFullYear(), 4)}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
  const time = `${pad(value("hour"))}:${pad(value("minute"))}:${pad(value("second"))}.${pad(instant.getUTCMilliseconds(), 3)}`;
  return { date, timestamp: `${date} ${time}` };
}

/** Only the year of the shifted birth date is released. `birthDate` is a calendar date stored at UTC midnight. */
export function birthYearAfterShift(birthDate: Date, shiftDays: number): number {
  return new Date(
    Date.UTC(birthDate.getUTCFullYear(), birthDate.getUTCMonth(), birthDate.getUTCDate() + shiftDays),
  ).getUTCFullYear();
}
