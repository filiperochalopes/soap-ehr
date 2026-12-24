import assert from "node:assert/strict";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import "~/i18n";
import { toSeries, type MeasurementView } from "~/lib/enrichment/series";
import { MeasurementChart, MeasurementDetail, MeasurementsSection } from "./measurements-section";

const TEXT = "BEG. PA 130x85 mmHg, peso 72 kg, altura 1,67 m";
const NOTES = [{ id: "n1", sections: [{ nodeId: "at0002", text: TEXT }] }];
const at = (snippet: string) => ({ end: TEXT.indexOf(snippet) + snippet.length, nodeId: "at0002", start: TEXT.indexOf(snippet) });
const base = {
  compositionVersionId: "c1", effectiveAt: "2026-03-12T13:05:00.000Z", inputs: [], revision: 0, sourceVersionId: "n1", timeBasis: "encounter" as const,
};
const PRESSURE: MeasurementView = {
  ...base, evidence: at("PA 130x85 mmHg"), id: "pa", kind: "blood_pressure", reviewState: "unverified",
  values: [{ component: "systolic", unit: "mm[Hg]", value: 130 }, { component: "diastolic", unit: "mm[Hg]", value: 85 }],
};
const WEIGHT: MeasurementView = {
  ...base, evidence: at("peso 72 kg"), id: "kg", kind: "body_weight", reviewState: "verified", revision: 1, values: [{ component: "value", unit: "kg", value: 72 }],
};
const BMI: MeasurementView = {
  ...base, evidence: null, id: "bmi", inputs: ["kg"], kind: "body_mass_index", reviewState: "unverified", values: [{ component: "value", unit: "kg/m2", value: 25.8 }],
};
const noop = () => undefined;
const chart = (item: MeasurementView) =>
  renderToStaticMarkup(
    <MeasurementChart describe={(point) => `d ${point.id}`} onSelect={noop} selectedId={null} series={toSeries([item], { onlyVerified: false, since: null })[0]!} when={() => "12/03/2026"} />,
  );
const detail = (item: MeasurementView, overrides: Partial<Parameters<typeof MeasurementDetail>[0]> = {}) =>
  renderToStaticMarkup(
    <MeasurementDetail all={[PRESSURE, WEIGHT, BMI]} busy={false} item={item} notes={NOTES} onClose={noop} onReview={noop} onSelect={noop} onShowInNote={noop} when={() => "12/03/2026"} {...overrides} />,
  );
const section = (overrides: Partial<Parameters<typeof MeasurementsSection>[0]> = {}) =>
  renderToStaticMarkup(
    <MeasurementsSection
      data={{ incomplete: 0, measurements: [PRESSURE, WEIGHT, BMI], pending: 0 }} failed={false} notes={NOTES} onHighlight={noop} onNotice={noop} onReload={noop}
      review={async () => ({ ok: true })} timeZone="America/Bahia" waiting={false} {...overrides}
    />,
  );

test("only what is not verified has the dashed ring; the point itself is the same", () => {
  const pending = chart(PRESSURE);
  const verified = chart({ ...PRESSURE, reviewState: "verified" });
  assert.equal(pending.match(/stroke-term-danger/g)?.length, 2, "one ring per component of the pressure");
  assert.doesNotMatch(verified, /stroke-term-danger/);
  assert.equal(pending.replace(/<circle class="fill-none stroke-term-danger"[^>]*><\/circle>/g, "").replace("unverified", "verified"), verified);
});

test("every point can be reached and named without a mouse or colour", () => {
  assert.match(chart(PRESSURE), /<g aria-label="d pa"[^>]*role="button"[^>]*tabindex="0"/);
  assert.match(section(), /PA 130\/85 mmHg, 12\/03\/2026, 10:05, não verificado/);
});

test("the detail shows the value beside its exact words, and both decisions", () => {
  const html = detail(PRESSURE);
  assert.match(html, /BEG\. <mark[^>]*>PA 130x85 mmHg<\/mark>, peso 72 kg/);
  assert.match(html, /Extraído do texto · não verificado/);
  assert.match(html, /sujeito a erros/);
  assert.match(html, />Verificar</);
  assert.match(html, />Rejeitar</);
});

test("a verified value keeps saying where it came from, and can still be rejected", () => {
  const html = detail(WEIGHT);
  assert.match(html, /Extraído do texto · verificado/);
  assert.doesNotMatch(html, />Verificar</);
  assert.match(html, />Rejeitar</);
});

test("without the source on screen there is a warning and nothing can be decided", () => {
  const html = detail(PRESSURE, { notes: [] });
  assert.match(html, /não pode ser conferida/);
  assert.equal(html.match(/disabled=""/g)?.length, 2);
  assert.doesNotMatch(html, /<mark/);
});

test("a calculated value is not decided: it leads to its inputs", () => {
  const html = detail(BMI);
  assert.match(html, /com dados não verificados/);
  assert.match(html, /Peso 72/);
  assert.doesNotMatch(html, />Verificar<|>Rejeitar</);
});

test("no data, a filter with nothing, reading, unread, incomplete and failed are told apart", () => {
  const empty = { incomplete: 0, measurements: [], pending: 0 };
  assert.match(section({ data: empty }), /Nenhuma medida encontrada/);
  assert.match(section({ data: { ...empty, pending: 1 }, waiting: true }), /Lendo as medidas/);
  assert.match(section({ data: { ...empty, pending: 3 } }), /3 notas ainda não foram lidas/);
  assert.match(section({ data: { ...empty, incomplete: 1 } }), /não puderam ser lidas/);
  const failed = section({ data: empty, failed: true });
  assert.match(failed, /Não foi possível carregar as medidas/);
  assert.doesNotMatch(failed, /Nenhuma medida encontrada/, "a failure is not an empty chart");
});
