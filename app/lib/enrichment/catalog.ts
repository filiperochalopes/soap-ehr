/**
 * The measurements the enrichment knows, and where each value lives in its openEHR archetype. Pure data.
 *
 * Node ids are local to each archetype and differ even for the structural nodes (HISTORY, event, tree), so nothing here
 * is shared between rows. They were checked against the ADL published in the openEHR CKM at the pinned `revision`
 * (docs/enrichment.md); changing a revision means checking its nodes again.
 */
type TextNode = { label: string; node: string; text: string };
type ValueNode = { component: string; label: string; node: string; unit: string };

export type MeasurementArchetype = {
  /** Fixed texts the archetype requires next to the value, e.g. which body segment was measured. */
  texts?: readonly TextNode[];
  /** The values sit inside this CLUSTER instead of directly in the tree. */
  cluster?: { id: string; label: string; texts: readonly TextNode[] };
  event: string;
  history: string;
  id: string;
  label: string;
  protocol: string;
  revision: string;
  tree: string;
  values: readonly ValueNode[];
};

const single = (label: string, unit: string, node = "at0004"): readonly ValueNode[] => [{ component: "value", label, node, unit }];

export const MEASUREMENT_CATALOG = {
  blood_pressure: {
    event: "at0006",
    history: "at0001",
    id: "openEHR-EHR-OBSERVATION.blood_pressure.v2",
    label: "Pressão arterial",
    protocol: "at0011",
    revision: "2.0.17",
    tree: "at0003",
    values: [
      { component: "systolic", label: "Sistólica", node: "at0004", unit: "mm[Hg]" },
      { component: "diastolic", label: "Diastólica", node: "at0005", unit: "mm[Hg]" },
    ],
  },
  body_weight: {
    event: "at0003",
    history: "at0002",
    id: "openEHR-EHR-OBSERVATION.body_weight.v2",
    label: "Peso",
    protocol: "at0015",
    revision: "2.1.12",
    tree: "at0001",
    values: single("Peso", "kg"),
  },
  body_height: {
    event: "at0002",
    history: "at0001",
    id: "openEHR-EHR-OBSERVATION.height.v2",
    label: "Altura",
    protocol: "at0007",
    revision: "2.1.1",
    tree: "at0003",
    values: single("Altura", "cm"),
  },
  body_mass_index: {
    event: "at0002",
    history: "at0001",
    id: "openEHR-EHR-OBSERVATION.body_mass_index.v2",
    label: "Índice de massa corporal",
    protocol: "at0005",
    revision: "2.1.0",
    tree: "at0003",
    values: single("Índice de massa corporal", "kg/m2"),
  },
  heart_rate: {
    event: "at0003",
    history: "at0002",
    id: "openEHR-EHR-OBSERVATION.pulse.v2",
    label: "Frequência cardíaca",
    protocol: "at0010",
    revision: "2.0.9",
    tree: "at0001",
    values: single("Frequência", "/min"),
  },
  respiratory_rate: {
    event: "at0002",
    history: "at0001",
    id: "openEHR-EHR-OBSERVATION.respiration.v2",
    label: "Frequência respiratória",
    protocol: "at0057",
    revision: "2.0.12",
    tree: "at0003",
    values: single("Frequência", "/min"),
  },
  oxygen_saturation: {
    event: "at0002",
    history: "at0001",
    id: "openEHR-EHR-OBSERVATION.pulse_oximetry.v1",
    label: "Saturação periférica de oxigênio",
    protocol: "at0007",
    revision: "1.1.6",
    tree: "at0003",
    values: single("SpO₂", "%", "at0006"),
  },
  waist_circumference: {
    event: "at0010",
    history: "at0001",
    id: "openEHR-EHR-OBSERVATION.waist_circumference.v1",
    label: "Circunferência da cintura",
    protocol: "at0005",
    revision: "1.0.5",
    tree: "at0003",
    values: single("Circunferência da cintura", "cm"),
  },
  abdominal_circumference: {
    event: "at0002",
    history: "at0001",
    id: "openEHR-EHR-OBSERVATION.body_segment_circumference.v1",
    label: "Circunferência abdominal",
    protocol: "at0014",
    revision: "1.0.1",
    texts: [{ label: "Segmento corporal", node: "at0004", text: "Abdome" }],
    tree: "at0003",
    values: single("Circunferência", "cm", "at0008"),
  },
  body_temperature: {
    event: "at0003",
    history: "at0002",
    id: "openEHR-EHR-OBSERVATION.body_temperature.v2",
    label: "Temperatura corporal",
    protocol: "at0020",
    revision: "2.1.11",
    tree: "at0001",
    values: single("Temperatura", "Cel"),
  },
  capillary_glucose: {
    cluster: {
      id: "openEHR-EHR-CLUSTER.laboratory_test_analyte.v1",
      label: "Resultado do analito",
      texts: [{ label: "Analito", node: "at0024", text: "Glicose" }],
    },
    event: "at0002",
    history: "at0001",
    id: "openEHR-EHR-OBSERVATION.laboratory_test_result.v1",
    label: "Glicemia capilar",
    protocol: "at0004",
    revision: "1.2.8",
    texts: [{ label: "Exame", node: "at0005", text: "Glicemia capilar" }],
    tree: "at0003",
    values: single("Resultado", "mg/dL", "at0001"),
  },
} as const satisfies Record<string, MeasurementArchetype>;

export type MeasurementKind = keyof typeof MEASUREMENT_CATALOG;
export const MEASUREMENT_KINDS = Object.keys(MEASUREMENT_CATALOG) as MeasurementKind[];
/** Kinds read from the text; the body mass index is only ever calculated. */
export type ExtractedKind = Exclude<MeasurementKind, "body_mass_index">;

export function archetypeOf(kind: MeasurementKind): MeasurementArchetype {
  return MEASUREMENT_CATALOG[kind];
}
