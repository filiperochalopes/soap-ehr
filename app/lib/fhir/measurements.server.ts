/**
 * Finds the measurements behind the FHIR reads. What is in force is decided by the same reader as the charts
 * (enrichment/measurements.server.ts); this only adds the trail of decisions and the names a FHIR resource carries.
 */
import { ENRICHMENT_TEMPLATE_ID, readEnrichmentComposition, type Measurement } from "~/lib/ehr/templates/enrichment.server";
import { countUnreadNotes } from "~/lib/enrichment/enrich.server";
import { getPatientMeasurements } from "~/lib/enrichment/measurements.server";
import { resolveCurrentPatient } from "~/lib/patients.server";
import { prisma } from "~/lib/prisma.server";
import { getUiTimeZone } from "~/lib/settings.server";
import { parseMeasurementFhirId } from "./ids";
import { orderDecisions, reviewedIds, type Decision, type MeasurementHistory } from "./measurement";
import { matches, type MeasurementSearch } from "./measurement-search";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function withTrails(patient: { id: number; name: string }, items: ReadonlyArray<{ inForce: boolean; measurement: Measurement }>): Promise<MeasurementHistory[]> {
  const [reviews, sources] = await Promise.all([
    prisma.extractionReview.findMany({
      include: { reviewer: { select: { crm: true, crmUf: true, fullName: true } } },
      where: { observationId: { in: [...new Set(items.flatMap(({ measurement }) => reviewedIds(measurement)))] } },
    }),
    prisma.compositionVersion.findMany({
      select: { fhirCompositionId: true, id: true },
      where: { id: { in: [...new Set(items.map(({ measurement }) => measurement.sourceVersionId))] } },
    }),
  ]);
  const trail = new Map<string, Decision[]>();
  for (const { decidedAt, decision, id, observationId, reviewer, revision } of reviews) {
    const entry: Decision = { decidedAt, decision: decision === "verified" ? "verified" : "rejected", id, observationId, reviewer, revision };
    trail.set(observationId, [...(trail.get(observationId) ?? []), entry]);
  }
  const compositionIds = new Map(sources.map((source) => [source.id, source.fhirCompositionId]));
  return items.map(({ inForce, measurement }) => ({
    decisions: orderDecisions(reviewedIds(measurement).flatMap((id) => trail.get(id) ?? [])),
    inForce,
    measurement,
    patient: { id: patient.id, name: patient.name },
    sourceFhirCompositionId: compositionIds.get(measurement.sourceVersionId)!,
  }));
}

/** One page, newest first. `unread` counts what may be missing from the series, which has to be said. */
export async function searchMeasurements(patientId: number, search: MeasurementSearch): Promise<{ histories: MeasurementHistory[]; total: number; unread: number }> {
  const patient = await resolveCurrentPatient(patientId);
  if (!patient) {
    return { histories: [], total: 0, unread: 0 };
  }
  const [{ measurements, unreadable }, { failed, pending }, timeZone] = await Promise.all([
    getPatientMeasurements(patient.id),
    countUnreadNotes(patient.id),
    getUiTimeZone(),
  ]);
  const found = measurements.filter((item) => matches(item, search, timeZone)).reverse();
  const page = found.slice(search.offset, search.offset + search.limit);
  return {
    histories: await withTrails(patient, page.map((measurement) => ({ inForce: true, measurement }))),
    total: found.length,
    unread: unreadable + failed + pending,
  };
}

/** One measurement ever recorded, in force or not. Null when the id was never one. */
export async function findMeasurement(fhirId: string): Promise<MeasurementHistory | null> {
  const id = parseMeasurementFhirId(fhirId);
  if (!id || !UUID.test(id)) {
    return null;
  }
  // ponytail: scans the enrichments of the clinic; a GIN index on content is the upgrade if reads by id become frequent
  const [version] = await prisma.compositionVersion.findMany({
    orderBy: { versionNumber: "desc" },
    select: { content: true, versionedComposition: { select: { ehr: { select: { patientId: true } } } } },
    take: 1,
    where: { content: { array_contains: [{ uid: { value: id } }], path: ["content"] }, templateId: ENRICHMENT_TEMPLATE_ID },
  });
  const measurement = version && readEnrichmentComposition(version.content).find((item) => item.id === id);
  const patient = measurement && (await resolveCurrentPatient(version.versionedComposition.ehr.patientId));
  if (!patient) {
    return null;
  }
  const { measurements } = await getPatientMeasurements(patient.id);
  return (await withTrails(patient, [{ inForce: measurements.some((item) => item.id === id), measurement }]))[0]!;
}

/** The measurement a Provenance id is about. */
export async function findMeasurementOfProvenance(provenanceId: string): Promise<MeasurementHistory | null> {
  if (provenanceId.startsWith("extraction-")) {
    return findMeasurement(`measurement-${provenanceId.slice("extraction-".length)}`);
  }
  const review = provenanceId.startsWith("review-")
    ? await prisma.extractionReview.findUnique({ select: { observationId: true }, where: { id: provenanceId.slice("review-".length) } })
    : null;
  return review ? findMeasurement(`measurement-${review.observationId}`) : null;
}
