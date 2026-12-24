/**
 * The one reader of measurements, for every screen, API or projection that shows them. It decides what is in force:
 * a rejected reading, one whose note was corrected, and any calculation that depends on either are simply not returned.
 */
import type { Prisma, PrismaClient } from "@prisma/client";

import { ENRICHMENT_TEMPLATE_ID, readEnrichmentComposition, type Measurement } from "~/lib/ehr/templates/enrichment.server";
import { patientAndMergedIds } from "~/lib/mcp/patient-lookup.server";
import { prisma } from "~/lib/prisma.server";
import { UNREVIEWED, type ObservationReview, type ReviewState } from "./review";
import { resolveReviewStates } from "./review.server";

export type CurrentMeasurement = Measurement & {
  /** The enrichment version to send back in a review request. */
  compositionVersionId: string;
  /** The decision on this reading; null for a calculation, which nobody reviews directly. */
  review: ObservationReview | null;
  /** For a calculation, the state of its inputs: `verified` only when all of them are. */
  reviewState: Exclude<ReviewState, "rejected">;
};

/** Whether the exact version a measurement was read from is still the current one, unchanged. */
export async function currentSources(measurements: readonly Measurement[], db: PrismaClient | Prisma.TransactionClient = prisma) {
  const sources = await db.compositionVersion.findMany({
    select: { contentHash: true, id: true },
    where: { followingVersions: { none: {} }, id: { in: [...new Set(measurements.map((item) => item.sourceVersionId))] } },
  });
  const hashes = new Map(sources.map((source) => [source.id, source.contentHash]));
  return (measurement: Measurement) => hashes.get(measurement.sourceVersionId) === measurement.sourceHash;
}

export async function getPatientMeasurements(patientId: number): Promise<{
  measurements: CurrentMeasurement[];
  /** Enrichments that could not be read. Not zero means the series may be incomplete, and has to be said. */
  unreadable: number;
}> {
  const versions = await prisma.compositionVersion.findMany({
    select: { content: true, id: true },
    where: {
      followingVersions: { none: {} },
      templateId: ENRICHMENT_TEMPLATE_ID,
      versionedComposition: { ehr: { patientId: { in: await patientAndMergedIds(patientId) } } },
    },
  });
  let unreadable = 0;
  const stored = versions.flatMap((version) => {
    try {
      return readEnrichmentComposition(version.content).map((measurement) => ({ compositionVersionId: version.id, measurement }));
    } catch {
      unreadable += 1;
      return [];
    }
  });

  const all = stored.map(({ measurement }) => measurement);
  const [isCurrent, reviews] = await Promise.all([currentSources(all), resolveReviewStates(all.map((item) => item.id))]);
  const inForce = new Map<string, CurrentMeasurement>();
  for (const { compositionVersionId, measurement } of stored) {
    const review = reviews.get(measurement.id) ?? UNREVIEWED;
    if (measurement.origin === "text-extraction" && isCurrent(measurement) && review.state !== "rejected") {
      inForce.set(measurement.id, { ...measurement, compositionVersionId, review, reviewState: review.state });
    }
  }
  for (const { compositionVersionId, measurement } of stored) {
    if (measurement.origin === "calculation") {
      const inputs = measurement.inputs.map((id) => inForce.get(id));
      if (inputs.every((input) => input !== undefined)) {
        const verified = inputs.every((input) => input.reviewState === "verified");
        inForce.set(measurement.id, { ...measurement, compositionVersionId, review: null, reviewState: verified ? "verified" : "unverified" });
      }
    }
  }
  return {
    measurements: [...inForce.values()].sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt) || a.id.localeCompare(b.id)),
    unreadable,
  };
}
