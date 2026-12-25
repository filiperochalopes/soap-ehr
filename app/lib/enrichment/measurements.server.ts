/**
 * Reads the measurements of a patient. What is in force is decided in in-force.ts: a rejected reading, one whose note was
 * corrected, and any calculation that depends on either are simply not returned.
 */
import type { Prisma, PrismaClient } from "@prisma/client";

import { ENRICHMENT_TEMPLATE_ID, readEnrichmentComposition, type Measurement } from "~/lib/ehr/templates/enrichment.server";
import { patientAndMergedIds } from "~/lib/mcp/patient-lookup.server";
import { prisma } from "~/lib/prisma.server";
import { measurementsInForce, type CurrentMeasurement } from "./in-force";
import { resolveReviewStates } from "./review.server";

export type { CurrentMeasurement };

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
    orderBy: [{ encounteredAt: "asc" }, { id: "asc" }],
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
  return { measurements: measurementsInForce(stored, isCurrent, reviews), unreadable };
}
