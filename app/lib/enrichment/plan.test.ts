import assert from "node:assert/strict";
import test from "node:test";

import { compositionSchema } from "~/lib/ehr/rm";
import { buildEnrichmentComposition, readEnrichmentComposition, type Measurement } from "~/lib/ehr/templates/enrichment.server";
import { LAB_KINDS, MEASUREMENT_CATALOG, MEASUREMENT_KINDS } from "./catalog";
import { planEnrichment, stableUuid, type EnrichmentSource } from "./plan.server";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const LATER = new Date("2026-12-25T12:00:00.000Z");
const source = (text: string, overrides: Partial<EnrichmentSource> = {}): EnrichmentSource => ({
  contentHash: "a".repeat(64),
  encounteredAt: new Date("2026-03-12T13:05:00.000Z"),
  id: "11111111-1111-4111-8111-111111111111",
  nodeId: "at0002",
  text,
  ...overrides,
});
const plan = (text: string, previous: readonly Measurement[] = [], overrides: Partial<EnrichmentSource> = {}, now = NOW) =>
  planEnrichment(source(text, overrides), previous, now);
const compose = (measurements: readonly Measurement[]) =>
  buildEnrichmentComposition({ composer: { id: 9, name: "Extração automática" }, encounteredAt: source("").encounteredAt, measurements });
/** What the database gives back: JSON, with keys in another order. */
const stored = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).reverse()) : item,
  );

const EVERY_KIND =
  "PA 130x85 mmHg, FC 78 bpm, FR 16 irpm, SpO2 97%, Tax 36,4°C, HGT 99 mg/dL, peso 72,5 kg, altura 1,67 m, cintura 88 cm, CA 94 cm. " +
  "Lab (02/03/2026) Hb 13,6 Ht 41 VCM 88 leuco 5260 plaq 218mil HbA1c 5,9% glicose 98 CT 190 HDL 50 LDL 118 Tg 110 Cr 0,9 Ur 30 Na 140 K 4,1 " +
  "AU 5 TGO 20 TGP 22 GGT 30 TSH 2,1 T4L 1,1 Ferritina 90 B12 410 25-OH Vitamina D 31 PSA total 1,2";

test("every kind survives a round trip through its archetype, value and provenance included", () => {
  const { measurements } = plan(EVERY_KIND);
  assert.deepEqual(new Set(measurements.map((item) => item.kind)), new Set(MEASUREMENT_KINDS));
  assert.deepEqual(readEnrichmentComposition(stored(compose(measurements))), measurements);
});

test("each value sits in the node, type and unit its archetype defines", () => {
  const { measurements } = plan(EVERY_KIND);
  const content = compose(measurements).content;
  const at = (kind: (typeof MEASUREMENT_KINDS)[number]) => {
    const observation = content.find((item) => item.archetype_node_id === MEASUREMENT_CATALOG[kind].id && item.name.value === MEASUREMENT_CATALOG[kind].label)!;
    const event = observation.data.events[0]!;
    return {
      items: event.data.items,
      path: [observation.data.archetype_node_id, event.archetype_node_id, event.data.archetype_node_id, observation.protocol.archetype_node_id],
    };
  };
  const values = (kind: (typeof MEASUREMENT_KINDS)[number]) =>
    at(kind).items.map((item) => [item.archetype_node_id, item._type === "ELEMENT" ? item.value : item.items.map((inner) => [inner.archetype_node_id, inner.value])]);

  assert.deepEqual(values("blood_pressure"), [
    ["at0004", { _type: "DV_QUANTITY", magnitude: 130, units: "mm[Hg]" }],
    ["at0005", { _type: "DV_QUANTITY", magnitude: 85, units: "mm[Hg]" }],
  ]);
  // 97% is numerator 97 over 100: neither 0.97 nor a quantity
  assert.deepEqual(values("oxygen_saturation"), [["at0006", { _type: "DV_PROPORTION", denominator: 100, numerator: 97, type: 2 }]]);
  assert.deepEqual(values("abdominal_circumference"), [
    ["at0004", { _type: "DV_TEXT", value: "Abdome" }],
    ["at0008", { _type: "DV_QUANTITY", magnitude: 94, units: "cm" }],
  ]);
  assert.deepEqual(values("capillary_glucose"), [
    ["at0005", { _type: "DV_TEXT", value: "Glicemia capilar" }],
    [
      "openEHR-EHR-CLUSTER.laboratory_test_analyte.v1",
      [
        ["at0024", { _type: "DV_TEXT", value: "Glicose" }],
        ["at0001", { _type: "DV_QUANTITY", magnitude: 99, units: "mg/dL" }],
      ],
    ],
  ]);
  assert.deepEqual(values("hba1c"), [
    ["at0005", { _type: "DV_TEXT", value: "Exame de sangue" }],
    [
      "openEHR-EHR-CLUSTER.laboratory_test_analyte.v1",
      [
        ["at0024", { _type: "DV_TEXT", value: "Hemoglobina glicada" }],
        ["at0001", { _type: "DV_PROPORTION", denominator: 100, numerator: 5.9, type: 2 }],
      ],
    ],
  ]);
  // HISTORY, event, tree and protocol nodes, as read in the ADL of each archetype
  assert.deepEqual(Object.fromEntries(MEASUREMENT_KINDS.map((kind) => [kind, at(kind).path])), {
    abdominal_circumference: ["at0001", "at0002", "at0003", "at0014"],
    blood_pressure: ["at0001", "at0006", "at0003", "at0011"],
    body_height: ["at0001", "at0002", "at0003", "at0007"],
    body_mass_index: ["at0001", "at0002", "at0003", "at0005"],
    body_temperature: ["at0002", "at0003", "at0001", "at0020"],
    body_weight: ["at0002", "at0003", "at0001", "at0015"],
    capillary_glucose: ["at0001", "at0002", "at0003", "at0004"],
    heart_rate: ["at0002", "at0003", "at0001", "at0010"],
    oxygen_saturation: ["at0001", "at0002", "at0003", "at0007"],
    respiratory_rate: ["at0001", "at0002", "at0003", "at0057"],
    waist_circumference: ["at0001", "at0010", "at0003", "at0005"],
    ...Object.fromEntries(LAB_KINDS.map((kind) => [kind, ["at0001", "at0002", "at0003", "at0004"]])),
  });
});

test("the composition holds no text of the note, no patient and no clinician", () => {
  const text = "Zoelma refere bem-estar. PA 130x85 mmHg aferida por Vilmar";
  const json = JSON.stringify(compose(plan(text).measurements));
  for (const fragment of ["Zoelma", "Vilmar", "130x85", "aferida", "bem-estar"]) {
    assert.equal(json.includes(fragment), false, fragment);
  }
  assert.match(json, /"magnitude":130/); // the sweep above can see the content
});

test("an enrichment is not readable as a note, nor a note as an enrichment", () => {
  assert.equal(compositionSchema.safeParse(compose(plan("PA 130x85").measurements)).success, false);
  assert.throws(() => readEnrichmentComposition({ _type: "COMPOSITION", content: [] }), /Invalid enrichment composition/);
});

test("stored content that this template would not have written is refused, without echoing it", () => {
  const base = () => stored(compose(plan("PA 130x85, SpO2 97%").measurements)) as any;
  const tampers: Array<[string, (content: any) => void]> = [
    ["another unit", (c) => (c.content[0].data.events[0].data.items[0].value.units = "kPa")],
    ["another node", (c) => (c.content[0].data.events[0].data.items[0].archetype_node_id = "at1006")],
    ["a missing component", (c) => c.content[0].data.events[0].data.items.pop()],
    ["a repeated component", (c) => c.content[0].data.events[0].data.items.push(c.content[0].data.events[0].data.items[0])],
    ["another event node", (c) => (c.content[0].data.events[0].archetype_node_id = "at0002")],
    ["origin and event out of step", (c) => (c.content[0].data.origin = "2020-01-01T00:00:00.000Z")],
    ["an unknown archetype", (c) => (c.content[0].archetype_node_id = "openEHR-EHR-OBSERVATION.unknown.v1")],
    ["an unknown field", (c) => (c.content[0].comment = "texto livre")],
    ["no provenance", (c) => c.content[0].protocol.items[0].items.pop()],
    ["a fraction as a percentage", (c) => (c.content[1].data.events[0].data.items[0].value.denominator = 1)],
    ["a percentage as a quantity", (c) => (c.content[1].data.events[0].data.items[0].value = { _type: "DV_QUANTITY", magnitude: 97, units: "%" })],
  ];
  assert.doesNotThrow(() => readEnrichmentComposition(base()));
  for (const [label, tamper] of tampers) {
    const content = base();
    tamper(content);
    assert.throws(() => readEnrichmentComposition(content), /^Error: Invalid enrichment (composition|observation)\.$/, label);
  }
});

test("a value whose unit is not the archetype's cannot be written", () => {
  const [reading] = plan("Peso 72 kg").measurements;
  assert.throws(() => compose([{ ...reading!, values: [{ component: "value", unit: "g", value: 72 }] }]), /does not fit its archetype/);
  assert.throws(() => compose([{ ...reading!, values: [] }]), /does not fit its archetype/);
});

test("an empty composition is valid: it withdraws what the version before had", () => {
  assert.deepEqual(readEnrichmentComposition(stored(compose([]))), []);
});

test("the evidence is the exact range, and the time says it was inferred from the encounter", () => {
  const text = "😀 BEG\r\nPA 130x85 mmHg";
  const [reading] = plan(text).measurements;
  assert.ok(reading?.origin === "text-extraction");
  assert.equal(text.slice(reading.evidence.start, reading.evidence.end), "PA 130x85 mmHg");
  assert.equal(reading.evidence.nodeId, "at0002");
  assert.equal(reading.effectiveAt, "2026-03-12T13:05:00.000Z");
  assert.equal(reading.timeBasis, "encounter");
  assert.equal(reading.recordedAt, NOW.toISOString());
});

test("the same place read as another value is another observation", () => {
  assert.notEqual(plan("Peso 72 kg").measurements[0]!.id, plan("Peso 73 kg").measurements[0]!.id);
});

test("stable ids: same parts, same UUID; any part changes it", () => {
  assert.equal(stableUuid("a", 1), stableUuid("a", 1));
  assert.notEqual(stableUuid("a", 1), stableUuid("a", "1"));
  assert.notEqual(stableUuid("ab", "c"), stableUuid("a", "bc"));
  assert.match(stableUuid("a"), /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("processing the same version again keeps every observation as it was", () => {
  const first = plan(EVERY_KIND);
  const second = plan(EVERY_KIND, first.measurements, {}, LATER);
  assert.deepEqual(second.measurements, first.measurements, "ids and the original processing time included");
  assert.deepEqual([second.created, second.replaced, second.conflicts], [[], [], []]);
  assert.equal(second.kept.length, first.measurements.length);
});

test("two equal readings in different places are two observations", () => {
  const { measurements } = plan("PA 130x80. Após repouso: PA 130x80");
  assert.equal(measurements.length, 2);
  assert.notEqual(measurements[0]!.id, measurements[1]!.id);
});

test("another version of the note makes new observations, even with the same text", () => {
  const first = plan("PA 130x85");
  const next = plan("PA 130x85", first.measurements, { id: "22222222-2222-4222-8222-222222222222" }, LATER);
  assert.notEqual(next.measurements[0]!.id, first.measurements[0]!.id);
  assert.deepEqual([next.created, next.kept, next.replaced], [["blood_pressure"], [], ["blood_pressure"]]);
});

/** A previous version as an older rule would have left it: same reading, other borders or another value. */
function earlier(text: string, change: (item: Extract<Measurement, { origin: "text-extraction" }>) => object): Measurement[] {
  return plan(text).measurements.map((item, index) =>
    item.origin === "text-extraction" ? ({ ...item, id: stableUuid("older rule", index), ...change(item) } as Measurement) : item,
  );
}

test("a newer rule that only moves the borders keeps the observation, so a rejection is not undone", () => {
  const before = earlier("Peso 72 kg", (item) => ({ evidence: { ...item.evidence, end: item.evidence.end - 3 } }));
  const after = plan("Peso 72 kg", before, {}, LATER);
  assert.deepEqual(after.measurements, before);
  assert.deepEqual([after.created, after.kept, after.replaced], [[], ["body_weight"], []]);
});

test("a newer rule that reads another value, or another place, makes another observation", () => {
  const before = earlier("Peso 72 kg", () => ({ values: [{ component: "value", unit: "kg", value: 7.2 }] }));
  const after = plan("Peso 72 kg", before, {}, LATER);
  assert.notEqual(after.measurements[0]!.id, before[0]!.id);
  assert.deepEqual([after.created, after.replaced], [["body_weight"], ["body_weight"]]);

  const elsewhere = earlier("Peso 72 kg", () => ({ evidence: { end: 40, nodeId: "at0002", start: 30 } }));
  assert.deepEqual(plan("Peso 72 kg", elsewhere, {}, LATER).created, ["body_weight"]);
});

test("a reading that matches two earlier ones, or shares one with another, is left out and counted", () => {
  const twice = [...earlier("Peso 72 kg", () => ({})), ...earlier("Peso 72 kg", () => ({ id: stableUuid("other") }))];
  const ambiguous = plan("Peso 72 kg", twice, {}, LATER);
  assert.deepEqual([ambiguous.measurements, ambiguous.conflicts], [[], ["body_weight"]]);

  const text = "FC 80, FC 80";
  const wide = earlier("FC 80", () => ({ evidence: { end: text.length, nodeId: "at0002", start: 0 } }));
  const shared = plan(text, wide, {}, LATER);
  assert.deepEqual([shared.measurements, shared.conflicts], [[], ["heart_rate", "heart_rate"]]);
});

test("body mass index: calculated at full precision from the ids of its two inputs", () => {
  const { measurements } = plan("Peso 72,5 kg, altura 1,67 m");
  const [weight, height, bmi] = measurements;
  assert.ok(bmi?.origin === "calculation");
  assert.equal(bmi.values[0]!.value, 72.5 / 1.67 ** 2);
  assert.deepEqual(bmi.inputs, [weight!.id, height!.id]);
  assert.equal(bmi.engine, "bmi-kg-m2@1");
});

test("body mass index: not without a single weight and a single height, nor from an absurd pair", () => {
  for (const text of ["Peso 72 kg", "Altura 1,67 m", "Peso 72 kg, peso 71 kg, altura 1,67 m", "Peso 72 kg, altura 1,67 m, alt 167", "Peso 300 kg, altura 60 cm"]) {
    assert.equal(plan(text).measurements.some((item) => item.kind === "body_mass_index"), false, text);
  }
});

test("body mass index: a written one is not read, and a corrected input makes another one", () => {
  const { measurements } = plan("Peso 97,3 IMC 34,89 Alt 167");
  assert.equal(measurements.filter((item) => item.kind === "body_mass_index").length, 1);
  assert.equal(measurements.find((item) => item.kind === "body_mass_index")!.origin, "calculation");

  const before = plan("Peso 72 kg, altura 1,67 m", earlier("Peso 72 kg, altura 1,67 m", () => ({})), {}, NOW).measurements;
  const changed = before.map((item) => (item.kind === "body_weight" ? { ...item, id: stableUuid("x"), values: [{ component: "value", unit: "kg", value: 7.2 }] } : item));
  const after = plan("Peso 72 kg, altura 1,67 m", changed, {}, LATER);
  assert.deepEqual(after.replaced.sort(), ["body_mass_index", "body_weight"]);
  assert.deepEqual(after.kept, ["body_height"]);
});

test("a blood test happened on the day written next to it, not in the consultation", () => {
  const [glucose] = plan("Lab (02/03/2026) glicose 98").measurements;
  assert.deepEqual([glucose!.effectiveAt, glucose!.timeBasis], ["2026-03-02T12:00:00.000Z", "document-date"]);
  assert.equal(plan("Lab (13/03/2026) glicose 98").measurements.length, 0, "a result later than the consultation");
  assert.equal(plan("PA 120x80").measurements[0]!.timeBasis, "encounter");
});

test("a time basis nobody wrote is refused", () => {
  const { measurements } = plan("Lab (02/03/2026) glicose 98");
  const tampered = JSON.parse(JSON.stringify(compose(measurements)).replace("document-date", "guess"));
  assert.throws(() => readEnrichmentComposition(tampered), /Invalid enrichment observation/);
});

test("blood tests share an archetype and are never taken for one another", () => {
  const { measurements } = plan("HGT 99. Lab (02/03/2026) glicose 98 LDL 98 CT 98");
  const kinds = readEnrichmentComposition(stored(compose(measurements))).map((item) => item.kind);
  assert.deepEqual(kinds, ["capillary_glucose", "blood_glucose", "ldl_cholesterol", "total_cholesterol"]);
  const swapped = JSON.parse(JSON.stringify(compose(measurements)).replace('"value":"Colesterol LDL"', '"value":"Colesterol HDL"'));
  assert.throws(() => readEnrichmentComposition(swapped), /Invalid enrichment observation/);
});
