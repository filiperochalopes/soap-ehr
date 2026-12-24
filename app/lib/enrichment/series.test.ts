import assert from "node:assert/strict";
import test from "node:test";

import { archetypeOf, MEASUREMENT_KINDS } from "./catalog";
import { displayUnit, evidenceIn, excerpt, formatValue, layoutChart, toSeries, type MeasurementView } from "./series";

let next = 0;
const view = (overrides: Partial<MeasurementView> = {}): MeasurementView => ({
  compositionVersionId: "c1",
  effectiveAt: "2026-03-12T13:05:00.000Z",
  evidence: { end: 9, nodeId: "at0002", start: 0 },
  id: `m${(next += 1)}`,
  inputs: [],
  kind: "body_weight",
  reviewState: "unverified",
  revision: 0,
  sourceVersionId: "n1",
  timeBasis: "encounter",
  values: [{ component: "value", unit: "kg", value: 72 }],
  ...overrides,
});
const scalar = (value: number, effectiveAt = "2026-03-12T13:05:00.000Z", overrides: Partial<MeasurementView> = {}) =>
  view({ effectiveAt, values: [{ component: "value", unit: "kg", value }], ...overrides });
const pressure = (systolic: number, diastolic: number, effectiveAt?: string) =>
  view({
    effectiveAt: effectiveAt ?? "2026-03-12T13:05:00.000Z",
    kind: "blood_pressure",
    values: [{ component: "systolic", unit: "mm[Hg]", value: systolic }, { component: "diastolic", unit: "mm[Hg]", value: diastolic }],
  });
const BOX = { bottom: 100, left: 0, right: 200, top: 0 };
const ALL = { onlyVerified: false, since: null };

test("one series per kind, by clinical time, with what is not verified included unless asked otherwise", () => {
  const late = scalar(70, "2026-05-01T12:00:00.000Z");
  const early = scalar(72, "2026-01-01T12:00:00.000Z", { reviewState: "verified" });
  const waist = view({ kind: "waist_circumference" });
  const abdomen = view({ kind: "abdominal_circumference" });
  const ldl = view({ kind: "ldl_cholesterol" });
  const series = toSeries([ldl, late, abdomen, early, waist], ALL);
  assert.deepEqual(series.map((item) => [item.kind, item.lab, item.points.length]), [
    ["body_weight", false, 2],
    ["waist_circumference", false, 1],
    ["abdominal_circumference", false, 1],
    ["ldl_cholesterol", true, 1],
  ]);
  assert.deepEqual(series[0]!.points, [early, late]);
  assert.deepEqual(toSeries([late, early], { onlyVerified: true, since: null })[0]!.points, [early]);
  assert.deepEqual(toSeries([late, early], { onlyVerified: false, since: "2026-04-01T00:00:00.000Z" })[0]!.points, [late]);
  assert.deepEqual(toSeries([late], { onlyVerified: true, since: null }), []);
});

test("values and units are written the way they are read", () => {
  assert.equal(formatValue(pressure(130, 85)), "130/85");
  assert.equal(formatValue(scalar(72.55)), "72,55");
  assert.equal(formatValue(view({ kind: "body_mass_index", values: [{ component: "value", unit: "kg/m2", value: 25.8166 }] })), "25,8");
  assert.deepEqual(["blood_pressure", "heart_rate", "respiratory_rate", "platelets", "tsh"].map((kind) => displayUnit(kind as MeasurementView["kind"])), [
    "mmHg", "bpm", "irpm", "mil/µL", "mUI/L",
  ]);
  for (const kind of MEASUREMENT_KINDS) {
    assert.doesNotMatch(displayUnit(kind), /[[\]*]/, `${kind}: ${archetypeOf(kind).values[0]!.unit}`);
  }
});

test("chart: higher is higher, later is to the right, and the scale covers every value with round steps", () => {
  const { lines, marks, ticks } = layoutChart([scalar(70, "2026-01-01T00:00:00Z"), scalar(74, "2026-01-11T00:00:00Z"), scalar(72, "2026-01-31T00:00:00Z")], BOX);
  assert.ok(marks[1]!.dots[0]!.y < marks[2]!.dots[0]!.y && marks[2]!.dots[0]!.y < marks[0]!.dots[0]!.y);
  assert.deepEqual(marks.map((mark) => Math.round(mark.x)), [0, 67, 200], "distance follows time, not order");
  assert.deepEqual(ticks.map((tick) => tick.value), [70, 72, 74]);
  assert.equal(lines.length, 1);
  for (const mark of marks) {
    assert.ok(mark.dots.every((dot) => dot.y >= BOX.top && dot.y <= BOX.bottom));
  }
});

test("chart: one value, equal values, very small ones, and none", () => {
  for (const points of [[scalar(72)], [scalar(72, "2026-01-01T00:00:00Z"), scalar(72, "2026-02-01T00:00:00Z")], [scalar(0.01)], [scalar(0.3), scalar(6000)]]) {
    const { marks, ticks } = layoutChart(points, BOX);
    assert.ok(ticks.length >= 2 && ticks.length <= 6, String(ticks.length));
    assert.ok(marks.every((mark) => mark.dots.every((dot) => Number.isFinite(dot.y) && dot.y >= 0 && dot.y <= 100) && mark.x >= 0 && mark.x <= 200));
  }
  assert.deepEqual(layoutChart([], BOX), { lines: [], marks: [], ticks: [] });
});

test("chart: a pressure is one mark with two dots, and readings at the same instant stay apart", () => {
  const { lines, marks } = layoutChart([pressure(142, 85), pressure(138, 81)], BOX);
  assert.deepEqual(marks.map((mark) => mark.dots.map((dot) => dot.component)), [["systolic", "diastolic"], ["systolic", "diastolic"]]);
  assert.ok(marks[0]!.dots[0]!.y < marks[0]!.dots[1]!.y);
  assert.ok(Math.abs(marks[0]!.x - marks[1]!.x) >= 14);
  const atTheEdge = layoutChart([pressure(150, 90, "2026-01-01T00:00:00Z"), pressure(142, 85), pressure(142, 85), pressure(138, 81)], BOX).marks;
  assert.deepEqual(atTheEdge.map((mark) => mark.x), [0, 168, 184, 200], "also at the end of the chart, inside it");
  assert.equal(lines.length, 2);
});

test("evidence: the exact occurrence of the exact version, or nothing", () => {
  const text = "😀 PA 120x80\r\nrepouso\r\nPA 120x80";
  const notes = [{ id: "n1", sections: [{ nodeId: "at0001", text: "PA 120x80" }, { nodeId: "at0002", text }] }];
  const start = text.lastIndexOf("PA");
  const second = { evidence: { end: start + 9, nodeId: "at0002", start }, sourceVersionId: "n1" };
  assert.deepEqual(evidenceIn(notes, second), { after: "", before: "😀 PA 120x80\r\nrepouso\r\n", mark: "PA 120x80" });
  assert.equal(evidenceIn(notes, { ...second, sourceVersionId: "n2" }), null);
  assert.equal(evidenceIn(notes, { ...second, evidence: { ...second.evidence, nodeId: "at0009" } }), null);
  assert.equal(evidenceIn(notes, { ...second, evidence: { ...second.evidence, end: text.length + 1 } }), null);
  assert.equal(evidenceIn(notes, { ...second, evidence: { end: 3, nodeId: "at0002", start: 3 } }), null);
  assert.equal(evidenceIn(notes, { ...second, evidence: null }), null);
});

test("the excerpt shortens the surroundings, never the reading", () => {
  const long = "palavra ".repeat(20);
  const cut = excerpt({ after: ` ${long}`, before: long, mark: "PA 120x80" }, 20);
  assert.equal(cut.mark, "PA 120x80");
  assert.match(cut.before, /^…palavra /);
  assert.match(cut.after, /palavra…$/);
  assert.deepEqual(excerpt({ after: "b", before: "a", mark: "m" }), { after: "b", before: "a", mark: "m" });
});
