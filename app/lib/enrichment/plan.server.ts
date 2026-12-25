/**
 * Decides what the enrichment of one note should contain. Pure: no database, no clock of its own.
 *
 * The id of an observation is derived from its evidence and its interpretation (source version, section, range, kind,
 * value, time). Same evidence read the same way is the same observation, so its human decision still holds; a corrected
 * value or another version of the note is another observation, which nobody has reviewed.
 */
import { createHash } from "node:crypto";

import type { CalculatedMeasurement, ExtractedMeasurement, Measurement, MeasurementValue } from "~/lib/ehr/templates/enrichment.server";
import type { MeasurementKind } from "./catalog";
import { LABS_EXTRACTOR, readLabs, type LabFact } from "./labs";
import { readVitals, VITALS_EXTRACTOR, type SkippedMeasurement, type VitalFact } from "./vitals";

export const BMI_FORMULA = "bmi-kg-m2@1";
/** What has to change for a note already processed to be processed again. */
export const ENRICHMENT_RULES = `${VITALS_EXTRACTOR}+${LABS_EXTRACTOR}+${BMI_FORMULA}`;

const BMI_LIMITS = { min: 5, max: 150 }; // outside it, one of the two inputs is wrong

/** A UUID (version 8, custom) that is always the same for the same parts. */
export function stableUuid(...parts: Array<number | string>) {
  const hex = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  const variant = ((parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export type EnrichmentSource = {
  contentHash: string;
  encounteredAt: Date;
  id: string;
  nodeId: string;
  text: string;
};

export type EnrichmentPlan = {
  /** Readings that match an earlier observation in more than one way: left out of the series and counted. */
  conflicts: MeasurementKind[];
  created: MeasurementKind[];
  kept: MeasurementKind[];
  measurements: Measurement[];
  /** Of the previous version: no longer there, or read differently now. */
  replaced: MeasurementKind[];
  skipped: SkippedMeasurement[];
};

type Fact = LabFact | VitalFact;

function valuesOf(fact: Fact): MeasurementValue[] {
  return fact.kind === "blood_pressure"
    ? [
        { component: "systolic", unit: fact.unit, value: fact.systolic },
        { component: "diastolic", unit: fact.unit, value: fact.diastolic },
      ]
    : [{ component: "value", unit: fact.unit, value: fact.value }];
}

const valueKey = (values: readonly MeasurementValue[]) => JSON.stringify(values.map(({ component, unit, value }) => [component, unit, value]));

function toMeasurement(fact: Fact, source: EnrichmentSource, recordedAt: string): ExtractedMeasurement {
  const values = valuesOf(fact);
  // only the day of a result is known: midday in UTC is the same day in Brazil, and `timeBasis` says the hour means nothing
  const documentDate = "date" in fact ? `${fact.date}T12:00:00.000Z` : null;
  const effectiveAt = documentDate ?? source.encounteredAt.toISOString();
  return {
    effectiveAt,
    engine: fact.extractor,
    evidence: { end: fact.end, nodeId: source.nodeId, start: fact.start },
    id: stableUuid("observation", source.id, source.nodeId, fact.start, fact.end, fact.kind, valueKey(values), effectiveAt),
    kind: fact.kind,
    origin: "text-extraction",
    recordedAt,
    sourceHash: source.contentHash,
    sourceVersionId: source.id,
    timeBasis: documentDate ? "document-date" : "encounter",
    values,
  };
}

/** The same reading of the same version of the note, even if a newer rule draws its borders elsewhere. */
function sameReading(before: ExtractedMeasurement, now: ExtractedMeasurement) {
  return (
    before.kind === now.kind &&
    before.sourceVersionId === now.sourceVersionId &&
    before.sourceHash === now.sourceHash &&
    before.effectiveAt === now.effectiveAt &&
    before.evidence.nodeId === now.evidence.nodeId &&
    before.evidence.start < now.evidence.end &&
    now.evidence.start < before.evidence.end &&
    valueKey(before.values) === valueKey(now.values)
  );
}

/** Weight over squared height, only from the single weight and the single height of the same note. */
function bodyMassIndex(readings: readonly ExtractedMeasurement[], source: EnrichmentSource, recordedAt: string): CalculatedMeasurement[] {
  const weights = readings.filter((reading) => reading.kind === "body_weight");
  const heights = readings.filter((reading) => reading.kind === "body_height");
  if (weights.length !== 1 || heights.length !== 1) {
    return []; // with two weights there is no telling which one goes with the height
  }
  const [weight, height] = [weights[0]!, heights[0]!];
  const value = weight.values[0]!.value / (height.values[0]!.value / 100) ** 2;
  if (value < BMI_LIMITS.min || value > BMI_LIMITS.max) {
    return [];
  }
  return [
    {
      effectiveAt: weight.effectiveAt,
      engine: BMI_FORMULA,
      id: stableUuid("calculation", BMI_FORMULA, weight.id, height.id),
      inputs: [weight.id, height.id],
      kind: "body_mass_index",
      origin: "calculation",
      recordedAt,
      sourceHash: source.contentHash,
      sourceVersionId: source.id,
      timeBasis: "encounter",
      values: [{ component: "value", unit: "kg/m2", value }], // full precision; rounding belongs to whoever shows it
    },
  ];
}

export function planEnrichment(source: EnrichmentSource, previous: readonly Measurement[], now: Date): EnrichmentPlan {
  const recordedAt = now.toISOString();
  const vitals = readVitals(source.text);
  const labs = readLabs(source.text, source.encounteredAt.toISOString().slice(0, 10));
  const facts: Fact[] = [...vitals.facts, ...labs.facts].sort((a, b) => a.start - b.start);
  const skipped = [...vitals.skipped, ...labs.skipped];
  const before = previous.filter((item): item is ExtractedMeasurement => item.origin === "text-extraction");

  const candidates = facts.map((fact) => {
    const reading = toMeasurement(fact, source, recordedAt);
    return { earlier: before.filter((item) => sameReading(item, reading)), reading };
  });
  const claims = new Map<string, number>();
  for (const item of candidates.flatMap(({ earlier }) => earlier)) {
    claims.set(item.id, (claims.get(item.id) ?? 0) + 1);
  }

  const conflicts: MeasurementKind[] = [];
  const readings: ExtractedMeasurement[] = [];
  for (const { earlier, reading } of candidates) {
    if (earlier.length > 1 || earlier.some((item) => claims.get(item.id)! > 1)) {
      conflicts.push(reading.kind);
    } else {
      readings.push(earlier[0] ?? reading); // the earlier one as it is: same id, same evidence, same decision
    }
  }
  const earlierById = new Map(previous.map((item) => [item.id, item]));
  const measurements: Measurement[] = [
    ...readings,
    ...bodyMassIndex(readings, source, recordedAt).map((item) => earlierById.get(item.id) ?? item),
  ];
  const ids = new Set(measurements.map((item) => item.id));
  return {
    conflicts,
    created: measurements.filter((item) => !earlierById.has(item.id)).map((item) => item.kind),
    kept: measurements.filter((item) => earlierById.has(item.id)).map((item) => item.kind),
    measurements,
    replaced: previous.filter((item) => !ids.has(item.id)).map((item) => item.kind),
    skipped,
  };
}
