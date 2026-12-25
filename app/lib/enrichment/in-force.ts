/**
 * Which measurements are in force, from what is stored and what was decided. Pure, and the only place where that is
 * decided: the charts, FHIR and the nightly OMOP load all come through here.
 */
import type { Measurement } from "~/lib/ehr/templates/enrichment.server";
import { UNREVIEWED, type ObservationReview, type ReviewState } from "./review";

/** `compositionVersionId`: the enrichment version that holds it. */
export type StoredMeasurement = { compositionVersionId: string; measurement: Measurement };

export type CurrentMeasurement = Measurement & {
  /** The enrichment version to send back in a review request. */
  compositionVersionId: string;
  /** Other copies of the same dated result, which this one stands for. */
  copyIds: string[];
  /** The decision on this reading; null for a calculation, which nobody reviews directly. */
  review: ObservationReview | null;
  /** For a calculation, the state of its inputs: `verified` only when all of them are. */
  reviewState: Exclude<ReviewState, "rejected">;
};

type Reading = { item: CurrentMeasurement; rejected: boolean };

/**
 * A blood test copied from note to note is one result. Of its copies only one is returned, a verified one if there is
 * any; rejecting a copy withdraws all of them, because the same value of the same day would only come back.
 */
function withoutCopies(readings: readonly Reading[]) {
  const groups = new Map<string, Reading[]>();
  for (const reading of readings) {
    const { effectiveAt, id, kind, timeBasis, values } = reading.item;
    const key = timeBasis === "document-date" ? JSON.stringify([kind, effectiveAt, values.map((value) => value.value)]) : id;
    groups.set(key, [...(groups.get(key) ?? []), reading]);
  }
  return [...groups.values()].flatMap((copies) => {
    if (copies.some((copy) => copy.rejected)) {
      return [];
    }
    const { item } = copies.find((copy) => copy.item.reviewState === "verified") ?? copies[0]!;
    return [{ ...item, copyIds: copies.map((copy) => copy.item.id).filter((id) => id !== item.id) }];
  });
}

/** `stored` belongs to ONE patient, oldest first. `isCurrent`: the note version it was read from still stands, unchanged. */
export function measurementsInForce(
  stored: readonly StoredMeasurement[],
  isCurrent: (measurement: Measurement) => boolean,
  reviews: ReadonlyMap<string, ObservationReview>,
): CurrentMeasurement[] {
  const readings = stored.flatMap(({ compositionVersionId, measurement }): Reading[] => {
    if (measurement.origin !== "text-extraction" || !isCurrent(measurement)) {
      return [];
    }
    const review = reviews.get(measurement.id) ?? UNREVIEWED;
    const reviewState = review.state === "verified" ? "verified" : "unverified";
    return [{ item: { ...measurement, compositionVersionId, copyIds: [], review, reviewState }, rejected: review.state === "rejected" }];
  });
  const inForce = new Map<string, CurrentMeasurement>(withoutCopies(readings).map((item) => [item.id, item]));
  for (const { compositionVersionId, measurement } of stored) {
    if (measurement.origin === "calculation") {
      const inputs = measurement.inputs.map((id) => inForce.get(id));
      if (inputs.every((input) => input !== undefined)) {
        const reviewState = inputs.every((input) => input.reviewState === "verified") ? "verified" : "unverified";
        inForce.set(measurement.id, { ...measurement, compositionVersionId, copyIds: [], review: null, reviewState });
      }
    }
  }
  return [...inForce.values()].sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt) || a.id.localeCompare(b.id));
}
