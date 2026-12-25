/** The answers to the reads of a measurement and of its provenance. */
import { operationOutcome } from "~/lib/fhir/bundle";
import { fhirJson } from "~/lib/fhir/capability";
import { currentVersion, stateAt, toFhirMeasurement, toFhirProvenances } from "~/lib/fhir/measurement";
import { MeasurementSearchError, parseMeasurementSearch } from "~/lib/fhir/measurement-search";
import { getFhirStore } from "~/lib/fhir/store.server";

const PRIVATE = { "Cache-Control": "no-store" };
const refuse = (status: number, code: string, message: string) => fhirJson(operationOutcome("error", code, message), status, PRIVATE);
const notFound = (type: string) => refuse(404, "not-found", `${type} not found`);
const gone = () => refuse(410, "deleted", "This measurement was withdrawn: it was rejected, or the note it came from changed.");

/**
 * The current version, or one past version. A withdrawn measurement is gone (410), except one that had been `final`:
 * whoever stored it needs to be told it was an error, so it is answered as `entered-in-error`, without the value.
 */
export async function readMeasurement(fhirId: string, version?: string) {
  const history = await getFhirStore().getMeasurement(fhirId);
  if (!history) {
    return notFound("Observation");
  }
  const latest = currentVersion(history);
  const asked = version === undefined ? latest : /^[1-9]\d{0,8}$/.test(version) ? Number(version) : 0;
  if (asked < 1 || asked > latest) {
    return notFound("Observation version");
  }
  const rejected = stateAt(history, asked) === "rejected";
  if (version === undefined) {
    const wasFinal = Array.from({ length: latest }, (_, index) => stateAt(history, index + 1)).includes("verified");
    if (rejected ? !wasFinal : !history.inForce) {
      return gone();
    }
  } else if (rejected) {
    return gone();
  }
  return fhirJson(toFhirMeasurement(history, asked), 200, { ...PRIVATE, ETag: `W/"${asked}"` });
}

type Entry = { fullUrl?: string; resource: { id?: string; resourceType: string }; search: { mode: "match" | "outcome" } };

function searchset(url: URL, resources: Entry["resource"][], total: number, options: { extra?: Entry[]; next?: string } = {}) {
  const self = `${url.origin}${url.pathname}${url.search}`;
  return fhirJson(
    {
      resourceType: "Bundle",
      type: "searchset",
      total,
      link: [{ relation: "self", url: self }, ...(options.next ? [{ relation: "next", url: options.next }] : [])],
      entry: [
        ...resources.map((resource): Entry => ({ fullUrl: `${url.origin}/fhir/${resource.resourceType}/${resource.id}`, resource, search: { mode: "match" } })),
        ...(options.extra ?? []),
      ],
    },
    200,
    PRIVATE,
  );
}

export async function searchMeasurementBundle(url: URL) {
  let search;
  try {
    search = parseMeasurementSearch(url.searchParams);
  } catch (error) {
    if (error instanceof MeasurementSearchError) {
      return refuse(400, "invalid", error.message);
    }
    throw error;
  }
  const { histories, total, unread } = await getFhirStore().searchMeasurements(search.patientId, search);
  const after = search.offset + search.limit;
  const next = new URL(url);
  next.searchParams.set("_count", String(search.limit));
  next.searchParams.set("_offset", String(after));
  return searchset(url, histories.map((history) => toFhirMeasurement(history)), total, {
    extra: unread
      ? [{ resource: operationOutcome("warning", "incomplete", `Notes not read for measurements: ${unread}. The series may be incomplete.`), search: { mode: "outcome" } }]
      : [],
    next: after < total ? next.toString() : undefined,
  });
}

export async function searchProvenanceBundle(url: URL) {
  const target = /^(?:Observation\/)?(measurement-[0-9a-f-]{36})(?:\/_history\/\d+)?$/.exec(url.searchParams.get("target") ?? "")?.[1];
  if (!target) {
    return refuse(400, "invalid", "target is required, as Observation/measurement-{id}.");
  }
  const history = await getFhirStore().getMeasurement(target);
  const provenances = history ? toFhirProvenances(history) : [];
  return searchset(url, provenances, provenances.length);
}

export async function readProvenance(id: string) {
  const history = await getFhirStore().getMeasurementOfProvenance(id);
  const provenance = history && toFhirProvenances(history).find((item) => item.id === id);
  return provenance ? fhirJson(provenance, 200, PRIVATE) : notFound("Provenance");
}
