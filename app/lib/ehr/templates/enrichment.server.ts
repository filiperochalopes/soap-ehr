/**
 * The openEHR composition that holds the measurements derived from one note: one OBSERVATION per reading.
 *
 * It is not a note. It never repeats the text it came from: each observation points at the exact version, section and
 * range, in a local `extraction_provenance` CLUSTER placed in the archetype's own protocol. This is the subset of the
 * reference model the project needs, not an implementation of it.
 */
import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import { dvCountSchema, dvDateTimeSchema, dvPercentSchema, dvQuantitySchema, dvText, dvTextSchema } from "~/lib/ehr/rm";
import { archetypeOf, MEASUREMENT_CATALOG, MEASUREMENT_KINDS, type MeasurementKind } from "~/lib/enrichment/catalog";

export const ENRICHMENT_TEMPLATE_ID = "soap-ehr.template.note-enrichment.v1";
export const ENRICHMENT_ARCHETYPE_ID = "openEHR-EHR-COMPOSITION.report.v1";
const PROVENANCE_ARCHETYPE_ID = "openEHR-EHR-CLUSTER.extraction_provenance.v1"; // local, not published in the CKM

export const ENRICHMENT_OPERATIONAL_TEMPLATE = {
  archetype: { allowedEntryTypes: ["OBSERVATION"], category: "event", purpose: "Measurements derived from a clinical note" },
  entries: MEASUREMENT_KINDS.map((kind) => ({ id: MEASUREMENT_CATALOG[kind].id, kind, revision: MEASUREMENT_CATALOG[kind].revision })),
  id: ENRICHMENT_TEMPLATE_ID,
  name: "Medidas derivadas de nota clínica",
  provenanceArchetypeId: PROVENANCE_ARCHETYPE_ID,
  rootArchetypeId: ENRICHMENT_ARCHETYPE_ID,
  version: "1.0.0",
} as const;

export type MeasurementValue = { component: string; unit: string; value: number };

/** Exactly where in the untouched source a reading was written. Offsets are UTF-16, `[start, end)`. */
export type Evidence = { end: number; nodeId: string; start: number };

/** `encounter`: measured in the consultation. `document-date`: the day written next to a result; its hour means nothing. */
const TIME_BASES = ["encounter", "document-date"] as const;
export type TimeBasis = (typeof TIME_BASES)[number];

type MeasurementBase = {
  /** ISO instant of the reading; see `timeBasis`. */
  effectiveAt: string;
  /** Extractor or formula, with its version. */
  engine: string;
  /** Logical id, stable for the same evidence and the same interpretation. */
  id: string;
  kind: MeasurementKind;
  recordedAt: string;
  sourceHash: string;
  sourceVersionId: string;
  timeBasis: TimeBasis;
  values: MeasurementValue[];
};
export type ExtractedMeasurement = MeasurementBase & { evidence: Evidence; origin: "text-extraction" };
export type CalculatedMeasurement = MeasurementBase & { inputs: string[]; origin: "calculation" };
export type Measurement = CalculatedMeasurement | ExtractedMeasurement;

const elementSchema = z.object({
  _type: z.literal("ELEMENT"),
  archetype_node_id: z.string().min(1),
  name: dvTextSchema,
  value: z.discriminatedUnion("_type", [dvTextSchema, dvQuantitySchema, dvPercentSchema, dvCountSchema, dvDateTimeSchema]),
});
type Element = z.infer<typeof elementSchema>;

const clusterSchema = z.object({
  _type: z.literal("CLUSTER"),
  archetype_node_id: z.string().min(1),
  items: z.array(elementSchema).min(1),
  name: dvTextSchema,
});
const itemTreeSchema = z.object({
  _type: z.literal("ITEM_TREE"),
  archetype_node_id: z.string().min(1),
  items: z.array(z.discriminatedUnion("_type", [elementSchema, clusterSchema])).min(1),
  name: dvTextSchema,
});

const observationSchema = z.object({
  _type: z.literal("OBSERVATION"),
  archetype_node_id: z.string().min(1),
  data: z.object({
    _type: z.literal("HISTORY"),
    archetype_node_id: z.string().min(1),
    events: z
      .array(
        z.object({
          _type: z.literal("POINT_EVENT"),
          archetype_node_id: z.string().min(1),
          data: itemTreeSchema,
          name: dvTextSchema,
          time: z.string().datetime(),
        }),
      )
      .length(1),
    name: dvTextSchema,
    origin: z.string().datetime(),
  }),
  links: z
    .array(
      z.object({
        _type: z.literal("LINK"),
        meaning: dvTextSchema,
        target: z.object({ _type: z.literal("DV_EHR_URI"), value: z.string().startsWith("ehr:/compositions/") }),
        type: dvTextSchema,
      }),
    )
    .length(1),
  name: dvTextSchema,
  protocol: itemTreeSchema,
  uid: z.object({ _type: z.literal("HIER_OBJECT_ID"), value: z.string().uuid() }),
});
type Observation = z.infer<typeof observationSchema>;

const enrichmentSchema = z.object({
  _type: z.literal("COMPOSITION"),
  archetype_node_id: z.literal(ENRICHMENT_ARCHETYPE_ID),
  category: z.object({ code_string: z.literal("433"), terminology_id: z.literal("openehr"), value: z.literal("event") }),
  composer: z.object({
    _type: z.literal("PARTY_IDENTIFIED"),
    external_ref: z.object({ id: z.string().min(1), namespace: z.literal("soap-ehr"), type: z.literal("AGENT") }),
    name: z.string().min(1),
  }),
  // may be empty: that is how a later version withdraws every measurement of the one before
  content: z.array(observationSchema),
  context: z.object({
    _type: z.literal("EVENT_CONTEXT"),
    setting: z.object({ code_string: z.literal("238"), terminology_id: z.literal("openehr"), value: z.literal("other care") }),
    start_time: z.string().datetime(),
  }),
  language: z.object({ code_string: z.string().min(1), terminology_id: z.literal("ISO_639-1") }),
  name: dvTextSchema,
  territory: z.object({ code_string: z.string().min(1), terminology_id: z.literal("ISO_3166-1") }),
});
export type EnrichmentComposition = z.infer<typeof enrichmentSchema>;

/** Nodes of the local provenance CLUSTER. */
const PROVENANCE = {
  origin: { label: "Origem", node: "at0001" },
  engine: { label: "Extrator ou fórmula", node: "at0002" },
  recordedAt: { label: "Processado em", node: "at0003" },
  timeBasis: { label: "Fundamento da data", node: "at0004" },
  sourceHash: { label: "Integridade da fonte", node: "at0005" },
  nodeId: { label: "Seção da fonte", node: "at0006" },
  start: { label: "Início", node: "at0007" },
  end: { label: "Fim", node: "at0008" },
  input: { label: "Medida de entrada", node: "at0009" },
} as const;

function element(node: { label: string; node: string }, value: Element["value"]): Element {
  return { _type: "ELEMENT", archetype_node_id: node.node, name: dvText(node.label), value };
}

const count = (magnitude: number) => ({ _type: "DV_COUNT" as const, magnitude });
const dateTime = (value: string) => ({ _type: "DV_DATE_TIME" as const, value });

function dataValue({ unit, value }: { unit: string; value: number }): Element["value"] {
  return unit === "%"
    ? { _type: "DV_PROPORTION", denominator: 100, numerator: value, type: 2 }
    : { _type: "DV_QUANTITY", magnitude: value, units: unit };
}

function buildObservation(measurement: Measurement): Observation {
  const archetype = archetypeOf(measurement.kind);
  const values = archetype.values.map((node) => {
    const found = measurement.values.filter((value) => value.component === node.component);
    if (found.length !== 1 || found[0]!.unit !== node.unit || measurement.values.length !== archetype.values.length) {
      throw new Error("Measurement does not fit its archetype.");
    }
    return element(node, dataValue(found[0]!));
  });
  const texts = (nodes: NonNullable<typeof archetype.texts>) => nodes.map((node) => element(node, dvText(node.text)));
  const provenance = [
    element(PROVENANCE.origin, dvText(measurement.origin)),
    element(PROVENANCE.engine, dvText(measurement.engine)),
    element(PROVENANCE.recordedAt, dateTime(measurement.recordedAt)),
    element(PROVENANCE.timeBasis, dvText(measurement.timeBasis)),
    element(PROVENANCE.sourceHash, dvText(measurement.sourceHash)),
    ...(measurement.origin === "text-extraction"
      ? [
          element(PROVENANCE.nodeId, dvText(measurement.evidence.nodeId)),
          element(PROVENANCE.start, count(measurement.evidence.start)),
          element(PROVENANCE.end, count(measurement.evidence.end)),
        ]
      : measurement.inputs.map((input) => element(PROVENANCE.input, dvText(input)))),
  ];

  return {
    _type: "OBSERVATION",
    archetype_node_id: archetype.id,
    data: {
      _type: "HISTORY",
      archetype_node_id: archetype.history,
      events: [
        {
          _type: "POINT_EVENT",
          archetype_node_id: archetype.event,
          data: {
            _type: "ITEM_TREE",
            archetype_node_id: archetype.tree,
            items: [
              ...texts(archetype.texts ?? []),
              ...(archetype.cluster
                ? [
                    {
                      _type: "CLUSTER" as const,
                      archetype_node_id: archetype.cluster.id,
                      items: [...texts(archetype.cluster.texts), ...values],
                      name: dvText(archetype.cluster.label),
                    },
                  ]
                : values),
            ],
            name: dvText(archetype.label),
          },
          name: dvText(archetype.label),
          time: measurement.effectiveAt,
        },
      ],
      name: dvText(archetype.label),
      origin: measurement.effectiveAt,
    },
    links: [
      {
        _type: "LINK",
        meaning: dvText("Derivado da nota"),
        target: { _type: "DV_EHR_URI", value: `ehr:/compositions/${measurement.sourceVersionId}` },
        type: dvText("derivation"),
      },
    ],
    name: dvText(archetype.label),
    protocol: {
      _type: "ITEM_TREE",
      archetype_node_id: archetype.protocol,
      items: [{ _type: "CLUSTER", archetype_node_id: PROVENANCE_ARCHETYPE_ID, items: provenance, name: dvText("Procedência da extração") }],
      name: dvText("Protocolo"),
    },
    uid: { _type: "HIER_OBJECT_ID", value: measurement.id },
  };
}

/** The measurement an observation encodes. Anything that would not be written exactly like this is refused. */
function readObservation(observation: Observation, stored: unknown): Measurement {
  const invalid = () => new Error("Invalid enrichment observation.");
  const event = observation.data.events[0]!;
  // blood tests share one archetype and are told apart by its name
  const kind = MEASUREMENT_KINDS.find((candidate) => {
    const { id, label } = archetypeOf(candidate);
    return id === observation.archetype_node_id && label === observation.name.value;
  });
  if (!kind) {
    throw invalid();
  }
  const archetype = archetypeOf(kind);
  const flat = event.data.items.flatMap((item) => (item._type === "CLUSTER" ? item.items : [item]));
  const values = archetype.values.map((node): MeasurementValue => {
    const value = flat.find((item) => item.archetype_node_id === node.node)?.value;
    if (value?._type === "DV_QUANTITY") {
      return { component: node.component, unit: value.units, value: value.magnitude };
    }
    if (value?._type === "DV_PROPORTION") {
      return { component: node.component, unit: "%", value: value.numerator };
    }
    throw invalid();
  });

  const provenance = observation.protocol.items.flatMap((item) => (item._type === "CLUSTER" ? item.items : []));
  const all = (field: keyof typeof PROVENANCE) =>
    provenance.filter((item) => item.archetype_node_id === PROVENANCE[field].node).map((item) => item.value);
  const textOf = (field: keyof typeof PROVENANCE) => {
    const [value] = all(field);
    if (value?._type !== "DV_TEXT" && value?._type !== "DV_DATE_TIME") {
      throw invalid();
    }
    return value.value;
  };
  const countOf = (field: keyof typeof PROVENANCE) => {
    const [value] = all(field);
    if (value?._type !== "DV_COUNT") {
      throw invalid();
    }
    return value.magnitude;
  };
  const base: MeasurementBase = {
    effectiveAt: event.time,
    engine: textOf("engine"),
    id: observation.uid.value,
    kind,
    recordedAt: textOf("recordedAt"),
    sourceHash: textOf("sourceHash"),
    sourceVersionId: observation.links[0]!.target.value.slice("ehr:/compositions/".length),
    timeBasis: TIME_BASES.find((basis) => basis === textOf("timeBasis")) ?? "encounter", // anything else fails the check below
    values,
  };
  const measurement: Measurement =
    textOf("origin") === "calculation"
      ? { ...base, inputs: all("input").map((value) => (value._type === "DV_TEXT" ? value.value : "")), origin: "calculation" }
      : { ...base, evidence: { end: countOf("end"), nodeId: textOf("nodeId"), start: countOf("start") }, origin: "text-extraction" };

  let rebuilt: Observation;
  try {
    rebuilt = buildObservation(measurement);
  } catch {
    throw invalid();
  }
  // rebuilding it checks every node, type, unit and cardinality at once; against the stored JSON, not the parsed one,
  // because parsing drops unknown keys
  if (!isDeepStrictEqual(rebuilt, stored)) {
    throw invalid();
  }
  return measurement;
}

export function buildEnrichmentComposition(input: {
  composer: { id: number; name: string };
  encounteredAt: Date;
  measurements: readonly Measurement[];
}): EnrichmentComposition {
  return enrichmentSchema.parse({
    _type: "COMPOSITION",
    archetype_node_id: ENRICHMENT_ARCHETYPE_ID,
    category: { code_string: "433", terminology_id: "openehr", value: "event" },
    composer: {
      _type: "PARTY_IDENTIFIED",
      external_ref: { id: String(input.composer.id), namespace: "soap-ehr", type: "AGENT" },
      name: input.composer.name,
    },
    content: input.measurements.map(buildObservation),
    context: {
      _type: "EVENT_CONTEXT",
      setting: { code_string: "238", terminology_id: "openehr", value: "other care" },
      start_time: input.encounteredAt.toISOString(),
    },
    language: { code_string: "pt", terminology_id: "ISO_639-1" },
    name: dvText(ENRICHMENT_OPERATIONAL_TEMPLATE.name),
    territory: { code_string: "BR", terminology_id: "ISO_3166-1" },
  });
}

/** The measurements stored in an enrichment composition. Throws when the content is not one this template wrote. */
export function readEnrichmentComposition(content: unknown): Measurement[] {
  const parsed = enrichmentSchema.safeParse(content);
  if (!parsed.success) {
    throw new Error("Invalid enrichment composition."); // the issues can echo stored values: never forwarded
  }
  const stored = (content as { content: unknown[] }).content;
  return parsed.data.content.map((observation, index) => readObservation(observation, stored[index]));
}
