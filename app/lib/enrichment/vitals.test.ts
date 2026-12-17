import assert from "node:assert/strict";
import test from "node:test";

import { extractVitals, VITALS_EXTRACTOR } from "./vitals";

/** Positions and text are checked together: the snippet must be exactly the source slice. */
function snippets(text: string) {
  return extractVitals(text).map((fact) => text.slice(fact.start, fact.end));
}

test("extracts blood pressure written with x", () => {
  const text = "BEG, PA 130x85 mmHg, FC 78";
  assert.deepEqual(extractVitals(text), [
    {
      kind: "blood_pressure",
      systolic: 130,
      diastolic: 85,
      unit: "mm[Hg]",
      start: 5,
      end: 19,
      text: "PA 130x85 mmHg",
      extractor: VITALS_EXTRACTOR,
    },
  ]);
});

test("accepts the separators, the colon and the long name of blood pressure", () => {
  const cases: Array<[string, number, number]> = [
    ["PA: 130/85 mmHg", 130, 85],
    ["pa 120 x 80", 120, 80],
    ["P.A. 140×90", 140, 90],
    ["Pressão arterial 110/70mmHg", 110, 70],
    ["pressao: 100x60", 100, 60],
  ];
  for (const [text, systolic, diastolic] of cases) {
    const [fact] = extractVitals(text);
    assert.equal(fact?.kind, "blood_pressure", text);
    assert.deepEqual(fact && "systolic" in fact ? [fact.systolic, fact.diastolic] : null, [systolic, diastolic], text);
  }
});

test("converts cmHg to mmHg, both by the unit and by the short form", () => {
  assert.deepEqual(
    extractVitals("PA 13x8").map((f) => (f.kind === "blood_pressure" ? [f.systolic, f.diastolic] : null)),
    [[130, 80]],
  );
  assert.deepEqual(
    extractVitals("PA 12x8 cmHg").map((f) => (f.kind === "blood_pressure" ? [f.systolic, f.diastolic] : null)),
    [[120, 80]],
  );
});

test("rejects implausible or inverted blood pressure", () => {
  for (const text of ["PA 400/20", "PA 80/120", "PA 130/130", "PA 5x3", "PA 13x8 mmHg", "PA 0/0"]) {
    assert.deepEqual(extractVitals(text), [], text);
  }
});

test("does not read PA inside other words or a decimal as a pair", () => {
  for (const text of ["PAM 90/60", "PASSOU 130/85", "capa 120/80", "PA 13,5x8", "FC 78 x 120"]) {
    assert.deepEqual(extractVitals(text), [], text);
  }
});

test("keeps the offsets relative to the untouched original text", () => {
  const text = "  Objetivo:\n\tPA 130x85\u00A0mmHg  e depois PA 120/80";
  assert.deepEqual(snippets(text), ["PA 130x85\u00A0mmHg", "PA 120/80"]);
});

function weights(text: string) {
  return extractVitals(text).flatMap((fact) => (fact.kind === "body_weight" ? [fact.value] : []));
}

test("extracts body weight with comma or dot decimals and an optional kg", () => {
  const text = "Peso 72,5 kg, altura não aferida";
  assert.deepEqual(extractVitals(text), [
    {
      kind: "body_weight",
      value: 72.5,
      unit: "kg",
      start: 0,
      end: 12,
      text: "Peso 72,5 kg",
      extractor: VITALS_EXTRACTOR,
    },
  ]);
  assert.deepEqual(weights("peso: 72.5kg"), [72.5]);
  assert.deepEqual(weights("Peso 97,3 IMC 34,89"), [97.3]);
  assert.deepEqual(weights("paciente com peso de 80 quilos"), [80]);
});

test("converts grams to kg", () => {
  assert.deepEqual(weights("peso 3200g"), [3.2]);
  assert.deepEqual(weights("Peso: 3200 g ao exame"), [3.2]);
});

test("rejects implausible weights and ones that are not the patient's weight", () => {
  const texts = [
    "peso 5000 kg",
    "peso 0 kg",
    "peso 3.200 g",
    "perda de peso 5 kg",
    "perda de peso de 5 kg",
    "ganhou peso 3 kg",
    "sobrepeso 90 kg",
    "peso 12 %",
    "peso 3 dias",
  ];
  for (const text of texts) {
    assert.deepEqual(weights(text), [], text);
  }
});

test("returns blood pressure and weight together, in the order they appear", () => {
  const text = "PA 130x85 mmHg. Peso 72,5 kg. PA 120/80";
  assert.deepEqual(
    extractVitals(text).map((fact) => fact.kind),
    ["blood_pressure", "body_weight", "blood_pressure"],
  );
});

test("a text without measurements gives an empty list", () => {
  assert.deepEqual(extractVitals("BEG, corado, hidratado, afebril. ACV: BRNF em 2T."), []);
  assert.deepEqual(extractVitals(""), []);
});

function describeFacts(text: string) {
  return extractVitals(text).map((fact) =>
    fact.kind === "blood_pressure" ? `PA ${fact.systolic}/${fact.diastolic}` : `peso ${fact.value}`,
  );
}

/** Synthetic Objective sections annotated by hand: every expected fact is listed, and nothing else may come out. */
const ANNOTATED: Array<[string, string[]]> = [
  ["BEG, corado, PA 130x85 mmHg, FC 78 bpm, SpO2 97%, peso 72,5 kg.", ["PA 130/85", "peso 72.5"]],
  ["Estado geral bom. PA: 120/80. Peso: 68 kg. ACV BRNF.", ["PA 120/80", "peso 68"]],
  ["PA 13x8. Sem edema.", ["PA 130/80"]],
  ["PA 150x95 mmHg, aferida após 5 min; repetida: PA 140x90 mmHg.", ["PA 150/95", "PA 140/90"]],
  ["O: BEG LOTE, PA 120/76mmHg Alt 167 Peso 97,3 IMC 34,89 ACV BRNF em 2TSS", ["PA 120/76", "peso 97.3"]],
  ["Lactente ativo, peso 7450 g, perímetro cefálico 43 cm.", ["peso 7.45"]],
  ["Relata perda de peso de 4 kg em 2 meses. Afebril.", []],
  ["Glicemia capilar 110 mg/dL. FC 80. Temperatura 36,6 ºC.", []],
  ["Sobrepeso 90 kg segundo familiar? Não aferido hoje.", []],
  ["PAM 93 mmHg. Pressão não aferida por recusa.", []],
  ["PA 18/11 (cmHg não usual) e peso ignorado", ["PA 180/110"]],
  ["Pressão arterial 128 x 82 mmHg, peso 81,2kg", ["PA 128/82", "peso 81.2"]],
];

test("annotated synthetic set: every expected measure is found and nothing else (precision and recall 100%)", () => {
  for (const [text, expected] of ANNOTATED) {
    assert.deepEqual(describeFacts(text), expected, text);
  }
});

test("blood pressure: reads it glued to the label, keeps the unit in the snippet", () => {
  assert.deepEqual(describeFacts("PA130/85"), ["PA 130/85"]);
  assert.deepEqual(snippets("PA 12x8 cmHg, FC 70"), ["PA 12x8 cmHg"]);
});

test("blood pressure: rejects values outside each plausible range and malformed numbers", () => {
  const texts = ["PA 310/90", "PA 120/20", "PA 300/210", "PA 130x1234", "PA 130/85,5"];
  for (const text of texts) {
    assert.deepEqual(extractVitals(text), [], text);
  }
});

test("weight: reads it glued to the label and keeps each unit in the snippet", () => {
  assert.deepEqual(weights("peso72kg"), [72]);
  assert.deepEqual(snippets("peso de 80 quilos"), ["peso de 80 quilos"]);
  assert.deepEqual(snippets("Peso 80 kgs"), ["Peso 80 kgs"]);
});

test("weight: rejects out-of-range values, other quantities and weight change", () => {
  const texts = [
    "peso 450 kg",
    "perdeu peso 5 kg",
    "ganho de peso 3 kg",
    "peso 3 semanas",
    "peso 2 meses",
    "peso 1 ano",
  ];
  for (const text of texts) {
    assert.deepEqual(weights(text), [], text);
  }
});

test("units end at a word boundary and grams may be spelled out", () => {
  assert.deepEqual(weights("peso 3200 gramas"), [3.2]);
  assert.deepEqual(snippets("peso 72 gestante"), ["peso 72"]);
  assert.deepEqual(snippets("PA 130x85 mmHgx"), ["PA 130x85"]);
});
