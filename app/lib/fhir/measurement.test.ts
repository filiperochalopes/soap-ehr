import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import type { Measurement } from "~/lib/ehr/templates/enrichment.server";
import { MEASUREMENT_CATALOG, MEASUREMENT_KINDS, type MeasurementKind } from "~/lib/enrichment/catalog";
import { MEASUREMENT_CODES, UNIT_CONCEPTS } from "~/lib/enrichment/terminology";
import { CANONICAL_URLS, CONFORMANCE_RESOURCES } from "./conformance";
import { currentVersion, orderDecisions, stateAt, toFhirMeasurement, toFhirProvenances, type Decision, type MeasurementHistory } from "./measurement";
import { matches, MeasurementSearchError, parseMeasurementSearch } from "./measurement-search";

/** With FHIR_EXAMPLES_DIR set, everything built here is written there for the official validator (docs/enrichment.md). */
const examples = process.env.FHIR_EXAMPLES_DIR;
function example(name: string, resource: unknown) {
  if (examples) {
    mkdirSync(examples, { recursive: true });
    writeFileSync(path.join(examples, `${name}.json`), JSON.stringify(resource, null, 2));
  }
}

const id = (n: number) => `00000000-0000-8000-8000-${String(n).padStart(12, "0")}`;
const decide = (observationId: string, revision: number, decision: Decision["decision"], minute: number): Decision => ({
  decidedAt: new Date(Date.UTC(2026, 11, 2, 10, minute)),
  decision,
  id: id(900 + minute),
  observationId,
  reviewer: { crm: "0001", crmUf: "BA", fullName: "Dra. Sintética" },
  revision,
});

function measurement(kind: MeasurementKind, n = 1, extra: Partial<Measurement> = {}): Measurement {
  const base = {
    effectiveAt: "2026-12-01T01:30:00.000Z", // still 30 November in the clinic
    engine: "synthetic@1",
    id: id(n),
    kind,
    recordedAt: "2026-12-01T13:00:05.000Z",
    sourceHash: "a".repeat(64),
    sourceVersionId: id(500),
    timeBasis: "encounter",
    values: MEASUREMENT_CATALOG[kind].values.map(({ component, unit }) => ({ component, unit, value: 42.5 })),
  };
  const origin = kind === "body_mass_index" ? { inputs: [id(1), id(2)], origin: "calculation" } : { evidence: { end: 9, nodeId: "at0002", start: 0 }, origin: "text-extraction" };
  return { ...base, ...origin, ...extra } as Measurement;
}
const history = (item: Measurement, decisions: Decision[] = []): MeasurementHistory => ({
  decisions: orderDecisions(decisions),
  inForce: true,
  measurement: item,
  patient: { id: 7, name: "Paciente Sintética" },
  sourceFhirCompositionId: `soap-note-${id(500)}`,
});

test("every kind has a code and a unit, and says it was read from text and not checked", () => {
  assert.equal(new Set(MEASUREMENT_KINDS.map((kind) => MEASUREMENT_CODES[kind].conceptId)).size, MEASUREMENT_KINDS.length, "two kinds share a code");
  for (const kind of MEASUREMENT_KINDS) {
    const resource = toFhirMeasurement(history(measurement(kind)));
    example(`kind-${kind}`, resource);
    assert.equal(resource.status, "preliminary", kind);
    assert.match(resource.note[0]!.text, /automaticamente.*não conferid/s, kind);
    for (const { unit } of MEASUREMENT_CATALOG[kind].values) {
      assert.ok(UNIT_CONCEPTS[unit], unit);
    }
  }
});

test("a pressure is one panel with two components and no value of its own", () => {
  const resource = toFhirMeasurement(history(measurement("blood_pressure")));
  assert.equal(resource.valueQuantity, undefined);
  assert.deepEqual(resource.component!.map((item) => item.code.coding[0]!.code), ["8480-6", "8462-4"]);
  assert.deepEqual(resource.component![0]!.valueQuantity, { code: "mm[Hg]", system: "http://unitsofmeasure.org", unit: "mm[Hg]", value: 42.5 });
});

test("a result known only by its day has no hour and no encounter of its own", () => {
  const resource = toFhirMeasurement(history(measurement("ldl_cholesterol", 1, { effectiveAt: "2026-11-20T12:00:00.000Z", timeBasis: "document-date" })));
  assert.equal(resource.effectiveDateTime, "2026-11-20");
  assert.equal(resource.encounter, undefined);
  assert.equal(toFhirMeasurement(history(measurement("body_weight"))).encounter!.reference, `Encounter/soap-encounter-${id(500)}`);
});

test("each decision is a version; the origin never changes and the past stays readable", () => {
  const item = history(measurement("body_weight"), [decide(id(1), 2, "rejected", 1), decide(id(1), 1, "verified", 5)]); // a clock that went back
  assert.deepEqual([1, 2, 3].map((version) => stateAt(item, version)), ["unverified", "verified", "rejected"]);
  const [first, second, third] = [1, 2, 3].map((version) => toFhirMeasurement(item, version));
  assert.deepEqual([first!.status, second!.status, third!.status], ["preliminary", "final", "entered-in-error"]);
  assert.deepEqual([first, second, third].map((resource) => resource!.extension[0]!.valueCode), Array(3).fill("text-extraction"));
  assert.deepEqual([first!.issued, second!.issued], ["2026-12-01T13:00:05.000Z", "2026-12-02T10:05:00.000Z"]);
  assert.equal(second!.valueQuantity!.value, 42.5);
  assert.doesNotMatch(JSON.stringify(third), /42\.5/, "a withdrawn reading has no usable value");
  assert.equal(third!.dataAbsentReason!.coding[0]!.code, "error");
  example("weight-final", second);
  example("weight-error", third);
  const pressure = toFhirMeasurement(history(measurement("blood_pressure"), [decide(id(1), 1, "rejected", 1)]));
  example("pressure-error", pressure);
  // the R4 pressure profile wants both components even then, each saying why it has no value
  assert.deepEqual(pressure.component!.map((item) => [item.valueQuantity, item.dataAbsentReason!.coding[0]!.code]), Array(2).fill([undefined, "error"]));
});

test("a calculation follows its inputs and is never signed by whoever verified them", () => {
  const bmi = measurement("body_mass_index", 3);
  const one = history(bmi, [decide(id(1), 1, "verified", 1)]);
  assert.equal(toFhirMeasurement(one).status, "preliminary");
  const both = history(bmi, [decide(id(2), 1, "verified", 2), decide(id(1), 1, "verified", 1)]);
  const resource = toFhirMeasurement(both);
  example("bmi-final", resource);
  assert.deepEqual([currentVersion(both), resource.status, resource.extension[0]!.valueCode], [3, "final", "calculation"]);
  assert.deepEqual(resource.derivedFrom, [{ reference: `Observation/measurement-${id(1)}` }, { reference: `Observation/measurement-${id(2)}` }]);
  assert.equal(stateAt(history(bmi, [...both.decisions, decide(id(2), 2, "rejected", 3)]), 4), "rejected");
  const provenances = toFhirProvenances(both);
  example("provenance-bmi", provenances[0]);
  assert.deepEqual(provenances.map((item) => item.agent[0]!.who.type), ["Device"]);
});

test("the provenance separates the software from the clinician, and points at the exact note and version", () => {
  const [extraction, review] = toFhirProvenances(history(measurement("body_weight"), [decide(id(1), 1, "verified", 1)]));
  example("provenance-extraction", extraction);
  example("provenance-review", review);
  assert.deepEqual([extraction!.agent[0]!.who.type, extraction!.agent[0]!.who.identifier.value], ["Device", "synthetic@1"]);
  assert.deepEqual([review!.agent[0]!.who.type, review!.agent[0]!.who.identifier.value], ["Practitioner", "BA-0001"]);
  assert.deepEqual(extraction!.entity, [{ role: "source", what: { reference: `Composition/soap-note-${id(500)}` } }]);
  assert.deepEqual([extraction, review].map((item) => item!.target[0]!.reference), [1, 2].map((v) => `Observation/measurement-${id(1)}/_history/${v}`));
});

test("every canonical address in use has a definition behind it", () => {
  for (const resource of CONFORMANCE_RESOURCES) {
    example(`conformance-${resource.resourceType}-${resource.id}`, resource);
  }
  for (const url of CANONICAL_URLS) {
    assert.ok(CONFORMANCE_RESOURCES.some((resource) => resource.url === url), url);
  }
});

test("search filters by code, category, state and calendar day of the clinic", () => {
  const item = { ...measurement("body_weight"), compositionVersionId: id(600), review: null, reviewState: "unverified" as const } as Parameters<typeof matches>[0];
  const found = (query: string) => matches(item, parseMeasurementSearch(new URLSearchParams(`patient=7&${query}`)), "America/Bahia");
  for (const query of [
    "", "code=29463-7", "code=http://loinc.org|29463-7", "code=1-1,29463-7", "category=vital-signs", "status=preliminary", "status=final,preliminary",
    "date=2026-11-30", "date=2026-11", "date=2026", "date=ge2026-11-30", "date=le2026-11-30", "date=le2026-11", "date=lt2026-12", "date=gt2026-10", "date=ne2026-12", "date=ge2026-11-01&date=lt2026-12-01",
  ]) {
    assert.equal(found(query), true, query);
  }
  for (const query of [
    "code=http://snomed.info/sct|29463-7", "code=8302-2", "category=laboratory", "status=final", "status=cancelled", "date=2026-12-01", "date=gt2026-11", "date=gt2026-11-30",
    "date=lt2026-11-30", "date=lt2026-11", "date=ne2026-11", "date=ge2026-12", "date=ge2026-11-01&date=lt2026-11-30",
  ]) {
    assert.equal(found(query), false, query);
  }
  const dated = { ...item, effectiveAt: "2026-11-20T12:00:00.000Z", timeBasis: "document-date" as const };
  assert.equal(matches(dated, parseMeasurementSearch(new URLSearchParams("patient=7&date=2026-11-20")), "Pacific/Kiritimati"), true);
});

test("a search that cannot be honoured is an error, not a wider answer", () => {
  for (const query of ["", "patient=", "patient=0", "patient=abc", "patient=Group/7", "patient=7&date=ap2026", "patient=7&date=20/11/2026", "patient=7&date=2026-11-20T10:00:00Z", "patient=7&_count=x"]) {
    assert.throws(() => parseMeasurementSearch(new URLSearchParams(query)), MeasurementSearchError, query);
  }
  assert.equal(parseMeasurementSearch(new URLSearchParams("patient=Patient/7&_count=500")).limit, 100);
});

test("the codes the clinician chose are the ones served, and the R4 profile still finds the generic one", () => {
  const codes = (kind: MeasurementKind) => toFhirMeasurement(history(measurement(kind))).code.coding.map((item) => item.code);
  assert.deepEqual(codes("blood_glucose"), ["1558-6"]);
  assert.deepEqual(codes("body_temperature"), ["8328-7", "8310-5"]);
  assert.deepEqual(codes("waist_circumference"), ["1162535003"]);
  assert.deepEqual(codes("abdominal_circumference"), ["396552003"]);
  assert.deepEqual(codes("vitamin_d"), ["1989-3"]);
  assert.deepEqual(codes("ldl_cholesterol"), ["13457-7"]);
  assert.deepEqual(codes("hematocrit"), ["28317006"]);
  assert.deepEqual(codes("capillary_glucose"), ["32016-8"]);
});
