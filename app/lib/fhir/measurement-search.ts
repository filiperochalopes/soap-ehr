/** The search parameters of `GET /fhir/Observation`. Pure. A value it cannot honour is an error, never ignored. */
import type { CurrentMeasurement } from "~/lib/enrichment/measurements.server";
import { categoryOf, codingsOf } from "./measurement";
import { parsePatientPaging, PatientPagingError } from "./patient-paging";

export class MeasurementSearchError extends Error {}

type DateFilter = { day: string; prefix: "eq" | "ge" | "gt" | "le" | "lt" | "ne" };
type Token = { code: string; system: string | null };

export type MeasurementSearch = {
  categories: Token[] | null;
  codes: Token[] | null;
  dates: DateFilter[];
  limit: number;
  offset: number;
  statuses: Token[] | null;
};

/** `code`, `system|code` or `|code`, separated by commas. */
function readTokens(raw: string | null): Token[] | null {
  return raw === null
    ? null
    : raw.split(",").map((item) => {
        const separator = item.lastIndexOf("|");
        return { code: item.slice(separator + 1).trim(), system: separator > 0 ? item.slice(0, separator).trim() : null };
      });
}

function readDate(raw: string): DateFilter {
  const [, prefix = "eq", day] = /^(eq|ne|gt|lt|ge|le)?(\d{4}(?:-\d{2}(?:-\d{2})?)?)$/.exec(raw) ?? [];
  if (!day) {
    throw new MeasurementSearchError("date must be a day, month or year, optionally with eq, ne, gt, lt, ge or le.");
  }
  return { day, prefix: prefix as DateFilter["prefix"] };
}

export function parseMeasurementSearch(params: URLSearchParams): MeasurementSearch & { patientId: number } {
  const patient = /^(?:Patient\/)?(\d{1,9})$/.exec(params.get("patient") ?? "")?.[1];
  if (!patient || Number(patient) === 0) {
    throw new MeasurementSearchError("patient is required, as an id or Patient/id."); // one patient at a time: this is not a bulk export
  }
  try {
    return {
      ...parsePatientPaging(params),
      categories: readTokens(params.get("category")),
      codes: readTokens(params.get("code")),
      dates: params.getAll("date").map(readDate),
      patientId: Number(patient),
      statuses: readTokens(params.get("status")),
    };
  } catch (error) {
    throw error instanceof PatientPagingError ? new MeasurementSearchError(error.message) : error;
  }
}

/** Calendar comparison on `YYYY-MM-DD`: a shorter filter covers its whole month or year. */
function onDay(day: string, { day: wanted, prefix }: DateFilter) {
  const within = day.startsWith(wanted);
  switch (prefix) {
    case "eq":
      return within;
    case "ne":
      return !within;
    case "ge":
      return day >= wanted;
    case "gt":
      return day > wanted && !within;
    case "le":
      return day < wanted || within;
    case "lt":
      return day < wanted;
  }
}

export function matches(item: CurrentMeasurement, search: MeasurementSearch, timeZone: string) {
  const has = (tokens: Token[] | null, codings: Array<{ code: string; system: string }>) =>
    !tokens || tokens.some((token) => codings.some(({ code, system }) => code === token.code && (token.system === null || token.system === system)));
  // the day of the consultation in the clinic; a dated result has a day and no hour
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: item.timeBasis === "document-date" ? "UTC" : timeZone }).format(new Date(item.effectiveAt));
  return (
    has(search.categories, [{ code: categoryOf(item.kind), system: "http://terminology.hl7.org/CodeSystem/observation-category" }]) &&
    has(search.codes, codingsOf(item.kind)) &&
    has(search.statuses, [{ code: item.reviewState === "verified" ? "final" : "preliminary", system: "http://hl7.org/fhir/observation-status" }]) &&
    search.dates.every((filter) => onDay(day, filter))
  );
}
