/**
 * A measurement read from a note, as FHIR R4 resources: an Observation and the Provenance of how it came to be. Pure.
 *
 * Nothing here is stored. An observation never changes; what changes is what people decided about it, so its FHIR
 * version is 1 plus the number of decisions, and any past version can be rebuilt from the trail. `preliminary` means
 * nobody checked the transcription yet, `final` that somebody did; the origin stays "text-extraction" either way.
 */
import type { Measurement, MeasurementValue } from "~/lib/ehr/templates/enrichment.server";
import { MEASUREMENT_CATALOG, type MeasurementKind } from "~/lib/enrichment/catalog";
import type { ReviewDecision, ReviewState } from "~/lib/enrichment/review";
import { componentCode, MEASUREMENT_CODES, type StandardCode } from "~/lib/enrichment/terminology";
import { toMeasurementFhirId, toSoapEncounterFhirId } from "./ids";

/** Permanent once published: consumers recognise our extensions by it. */
export const FHIR_CANONICAL_BASE = "https://ehr.filipelopes.med.br/fhir";
export const EXTENSION_URLS = {
  captureOrigin: `${FHIR_CANONICAL_BASE}/StructureDefinition/capture-origin`,
  extractionReview: `${FHIR_CANONICAL_BASE}/StructureDefinition/extraction-review`,
  inputReview: `${FHIR_CANONICAL_BASE}/StructureDefinition/input-review`,
} as const;
export const CODE_SYSTEM_URLS = {
  captureOrigin: `${FHIR_CANONICAL_BASE}/CodeSystem/capture-origin`,
  extractionReview: `${FHIR_CANONICAL_BASE}/CodeSystem/extraction-review`,
} as const;

export type Decision = {
  decidedAt: Date;
  decision: ReviewDecision;
  id: string;
  observationId: string;
  reviewer: { crm: string; crmUf: string; fullName: string };
  revision: number;
};

export type MeasurementHistory = {
  /** The decisions on this reading or, for a calculation, on its inputs. In the order they were taken. */
  decisions: readonly Decision[];
  /** False when it was replaced: the note was corrected, or another copy of the same result stands for it. */
  inForce: boolean;
  measurement: Measurement;
  patient: { id: number; name: string };
  sourceFhirCompositionId: string;
};

const HL7 = "http://terminology.hl7.org/CodeSystem";
const WITHDRAWN = { coding: [{ code: "error", system: `${HL7}/data-absent-reason` }] };
const PROFILES: Partial<Record<MeasurementKind, string>> = {
  blood_pressure: "bp",
  body_height: "bodyheight",
  body_mass_index: "bmi",
  body_temperature: "bodytemp",
  body_weight: "bodyweight",
  heart_rate: "heartrate",
  oxygen_saturation: "oxygensat",
  respiratory_rate: "resprate",
};

/** Merges the trails of several observations by time, each one kept in the order of its own revisions. */
export function orderDecisions(decisions: readonly Decision[]): Decision[] {
  const trails = new Map<string, Decision[]>();
  for (const decision of [...decisions].sort((a, b) => a.revision - b.revision)) {
    trails.set(decision.observationId, [...(trails.get(decision.observationId) ?? []), decision]);
  }
  const heads = [...trails.values()];
  const ordered: Decision[] = [];
  while (ordered.length < decisions.length) {
    const next = heads.filter((trail) => trail.length).sort((a, b) => a[0]!.decidedAt.getTime() - b[0]!.decidedAt.getTime() || a[0]!.id.localeCompare(b[0]!.id))[0]!;
    ordered.push(next.shift()!);
  }
  return ordered;
}

export const reviewedIds = (measurement: Measurement) => (measurement.origin === "calculation" ? measurement.inputs : [measurement.id]);

export const currentVersion = (history: MeasurementHistory) => history.decisions.length + 1;

/** The state at one version. A calculation is rejected with any of its inputs and verified only with all of them. */
export function stateAt(history: MeasurementHistory, version: number): ReviewState {
  const latest = new Map<string, ReviewDecision>();
  for (const { decision, observationId } of history.decisions.slice(0, version - 1)) {
    latest.set(observationId, decision);
  }
  const states = reviewedIds(history.measurement).map((id) => latest.get(id));
  return states.includes("rejected") ? "rejected" : states.every((state) => state === "verified") ? "verified" : "unverified";
}

export function categoryOf(kind: MeasurementKind): "exam" | "laboratory" | "vital-signs" {
  if (PROFILES[kind]) {
    return "vital-signs";
  }
  return kind === "waist_circumference" || kind === "abdominal_circumference" ? "exam" : "laboratory";
}

const coding = ({ code, display, system }: StandardCode) => ({ code, display, system });

/** The R4 vital sign profiles ask for the generic code next to a more precise one. */
const GENERIC_CODES: Partial<Record<MeasurementKind, ReturnType<typeof coding>>> = {
  body_temperature: { code: "8310-5", display: "Body temperature", system: "http://loinc.org" },
  oxygen_saturation: { code: "2708-6", display: "Oxygen saturation in Arterial blood", system: "http://loinc.org" },
};

export function codingsOf(kind: MeasurementKind) {
  const generic = GENERIC_CODES[kind];
  return [coding(MEASUREMENT_CODES[kind]), ...(generic ? [generic] : [])];
}

const quantity = ({ unit, value }: MeasurementValue) => ({ code: unit, system: "http://unitsofmeasure.org", unit, value });

/** The day alone when only the day is known. */
export const effectiveOf = ({ effectiveAt, timeBasis }: Measurement) => (timeBasis === "document-date" ? effectiveAt.slice(0, 10) : effectiveAt);

function noteOf(measurement: Measurement, state: ReviewState) {
  if (state === "rejected") {
    return "Retirada: um profissional rejeitou a leitura. Não usar.";
  }
  if (measurement.origin === "calculation") {
    return state === "verified"
      ? "Calculado a partir de medidas extraídas do texto da nota e conferidas."
      : "Calculado a partir de medidas extraídas automaticamente do texto da nota e ainda não conferidas. Sujeito a erros.";
  }
  return state === "verified"
    ? "Extraído automaticamente do texto da nota; transcrição conferida por um profissional."
    : "Extraído automaticamente do texto da nota e ainda não conferido. Sujeito a erros.";
}

/**
 * The Observation at one version. A rejected one keeps its identity and loses its value: that is only for a reading that
 * had been `final` before, which FHIR calls `entered-in-error`.
 */
export function toFhirMeasurement(history: MeasurementHistory, version = currentVersion(history)) {
  const { measurement, patient } = history;
  const state = stateAt(history, version);
  const withdrawn = state === "rejected";
  const profile = PROFILES[measurement.kind];
  const availableAt = history.decisions[version - 2]?.decidedAt.toISOString() ?? measurement.recordedAt;
  const valueOf = (item: MeasurementValue): { dataAbsentReason?: typeof WITHDRAWN; valueQuantity?: ReturnType<typeof quantity> } =>
    withdrawn ? { dataAbsentReason: WITHDRAWN } : { valueQuantity: quantity(item) };
  const value: ReturnType<typeof valueOf> & { component?: Array<{ code: { coding: Array<ReturnType<typeof coding>> } } & ReturnType<typeof valueOf>> } =
    measurement.values.length > 1
      ? { component: measurement.values.map((item) => ({ code: { coding: [coding(componentCode(measurement.kind, item.component))] }, ...valueOf(item) })) }
      : valueOf(measurement.values[0]!);
  return {
    resourceType: "Observation",
    id: toMeasurementFhirId(measurement.id),
    meta: {
      lastUpdated: availableAt,
      versionId: String(version),
      ...(profile && !withdrawn ? { profile: [`http://hl7.org/fhir/StructureDefinition/${profile}`] } : {}),
    },
    extension: [
      { url: EXTENSION_URLS.captureOrigin, valueCode: measurement.origin },
      { url: measurement.origin === "calculation" ? EXTENSION_URLS.inputReview : EXTENSION_URLS.extractionReview, valueCode: state },
    ],
    status: withdrawn ? "entered-in-error" : state === "verified" ? "final" : "preliminary",
    category: [{ coding: [{ code: categoryOf(measurement.kind), system: `${HL7}/observation-category` }] }],
    code: { coding: codingsOf(measurement.kind), text: MEASUREMENT_CATALOG[measurement.kind].label },
    subject: { display: patient.name, reference: `Patient/${patient.id}` },
    // a dated result was only written down in this encounter, not obtained in it
    ...(measurement.timeBasis === "encounter" ? { encounter: { reference: `Encounter/${toSoapEncounterFhirId(measurement.sourceVersionId)}` } } : {}),
    effectiveDateTime: effectiveOf(measurement),
    issued: availableAt,
    ...value,
    ...(measurement.origin === "calculation" ? { derivedFrom: measurement.inputs.map((id) => ({ reference: `Observation/${toMeasurementFhirId(id)}` })) } : {}),
    note: [{ text: noteOf(measurement, state) }],
  };
}

const participant = (code: string) => ({ coding: [{ code, system: `${HL7}/provenance-participant-type` }] });

/** Who did what: the extraction (or the calculation) and then each human decision, never mixed. */
export function toFhirProvenances(history: MeasurementHistory) {
  const { measurement } = history;
  const target = (version: number) => [{ reference: `Observation/${toMeasurementFhirId(measurement.id)}/_history/${version}` }];
  const sources =
    measurement.origin === "calculation"
      ? measurement.inputs.map((id) => `Observation/${toMeasurementFhirId(id)}`)
      : [`Composition/${history.sourceFhirCompositionId}`];
  return [
    {
      resourceType: "Provenance",
      id: `extraction-${measurement.id}`,
      target: target(1),
      recorded: measurement.recordedAt,
      activity: { coding: [{ code: measurement.origin, system: CODE_SYSTEM_URLS.captureOrigin }] },
      agent: [
        {
          type: participant("assembler"),
          who: { display: "soap-ehr", identifier: { system: `${FHIR_CANONICAL_BASE}/NamingSystem/engine`, value: measurement.engine }, type: "Device" },
        },
      ],
      entity: sources.map((reference) => ({ role: "source", what: { reference } })),
    },
    // a decision on an input belongs to that input: whoever verified the weight did not verify the calculation
    ...(measurement.origin === "calculation" ? [] : history.decisions).map((decision, index) => ({
      resourceType: "Provenance",
      id: `review-${decision.id}`,
      target: target(index + 2),
      recorded: decision.decidedAt.toISOString(),
      activity: { coding: [{ code: decision.decision, system: CODE_SYSTEM_URLS.extractionReview }] },
      agent: [
        {
          type: participant("verifier"),
          who: {
            display: `${decision.reviewer.fullName} CRM ${decision.reviewer.crm}/${decision.reviewer.crmUf}`,
            identifier: { system: `${FHIR_CANONICAL_BASE}/NamingSystem/crm`, value: `${decision.reviewer.crmUf}-${decision.reviewer.crm}` },
            type: "Practitioner",
          },
        },
      ],
      entity: sources.map((reference) => ({ role: "source", what: { reference } })),
    })),
  ];
}
