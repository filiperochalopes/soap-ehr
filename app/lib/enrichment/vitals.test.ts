import assert from "node:assert/strict";
import test from "node:test";

import { extractVitals, readVitals, VITALS_EXTRACTOR } from "./vitals";

/** Positions and text are checked together: the snippet must be exactly the source slice. */
function snippets(text: string) {
  return extractVitals(text).map((fact) => text.slice(fact.start, fact.end));
}

test("extracts blood pressure written with x", () => {
  const text = "BEG, PA 130x85 mmHg, corado";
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

const SHORT = {
  abdominal_circumference: "abdome",
  body_height: "altura",
  body_temperature: "temp",
  body_weight: "peso",
  capillary_glucose: "HGT",
  heart_rate: "FC",
  oxygen_saturation: "SpO2",
  respiratory_rate: "FR",
  waist_circumference: "cintura",
} as const;

function describeFacts(text: string) {
  return extractVitals(text).map((fact) =>
    fact.kind === "blood_pressure" ? `PA ${fact.systolic}/${fact.diastolic}` : `${SHORT[fact.kind]} ${fact.value}`,
  );
}

/** Synthetic Objective sections annotated by hand: every expected fact is listed, and nothing else may come out. */
const ANNOTATED: Array<[string, string[]]> = [
  ["BEG, corado, PA 130x85 mmHg, FC 78 bpm, SpO2 97%, peso 72,5 kg.", ["PA 130/85", "FC 78", "SpO2 97", "peso 72.5"]],
  ["Estado geral bom. PA: 120/80. Peso: 68 kg. ACV BRNF.", ["PA 120/80", "peso 68"]],
  ["PA 13x8. Sem edema.", ["PA 130/80"]],
  ["PA 150x95 mmHg, aferida após 5 min; repetida: PA 140x90 mmHg.", ["PA 150/95", "PA 140/90"]],
  ["O: BEG LOTE, PA 120/76mmHg Alt 167 Peso 97,3 IMC 34,89 ACV BRNF em 2TSS", ["PA 120/76", "altura 167", "peso 97.3"]],
  ["Lactente ativo, peso 7450 g, perímetro cefálico 43 cm.", ["peso 7.45"]],
  ["Relata perda de peso de 4 kg em 2 meses. Afebril.", []],
  ["Glicemia capilar 110 mg/dL. FC 80. Temperatura 36,6 ºC.", ["HGT 110", "FC 80", "temp 36.6"]],
  ["Sobrepeso 90 kg segundo familiar? Não aferido hoje.", []],
  ["PAM 93 mmHg. Pressão não aferida por recusa.", []],
  ["PA 18/11 (cmHg não usual) e peso ignorado", ["PA 180/110"]],
  ["Pressão arterial 128 x 82 mmHg, peso 81,2kg", ["PA 128/82", "peso 81.2"]],
  ["Sinais vitais: PA 118x76, FC 64 bpm, FR 16 irpm, SatO2 98% em AA, Tax 36,4°C.", ["PA 118/76", "FC 64", "FR 16", "SpO2 98", "temp 36.4"]],
  ["Antropometria: peso 88 kg, estatura 1,72 m, CA 104 cm, circunferência da cintura 98 cm.", ["peso 88", "altura 172", "abdome 104", "cintura 98"]],
  ["HGT 243 mg/dL, FC 110, T 38,9 °C, SpO₂ 89%.", ["HGT 243", "FC 110", "temp 38.9", "SpO2 89"]],
  ["Mãe com PA 160x100. PA 100x60, peso 12,4 kg.", ["PA 100/60", "peso 12.4"]],
];

test("annotated synthetic set: every expected measure is found and nothing else (precision and recall 100%)", () => {
  for (const [text, expected] of ANNOTATED) {
    assert.deepEqual(describeFacts(text), expected, text);
  }
});

test("blood pressure: reads it glued to the label, keeps the unit in the snippet", () => {
  assert.deepEqual(describeFacts("PA130/85"), ["PA 130/85"]);
  assert.deepEqual(snippets("PA 12x8 cmHg, corado"), ["PA 12x8 cmHg"]);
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

/** Every text must give exactly the listed readings: a wrong or an extra one fails. */
function expectAll(cases: Array<[string, string[]]>) {
  for (const [text, expected] of cases) {
    assert.deepEqual(describeFacts(text), expected, text);
  }
}
const expectNone = (texts: string[]) => expectAll(texts.map((text) => [text, []]));

test("height: metres and centimetres, comma or dot, abbreviations", () => {
  expectAll([
    ["Altura 1,67 m", ["altura 167"]],
    ["altura: 1.67", ["altura 167"]],
    ["Estatura 172 cm", ["altura 172"]],
    ["Alt 167", ["altura 167"]],
    ["Alt. 1,7m", ["altura 170"]],
    ["altura de 1m67", ["altura 167"]],
    ["altura 1 m 67 cm", ["altura 167"]],
    ["estatura 50,5 cm", ["altura 50.5"]],
    ["altura 1,1 m", ["altura 110"]], // 1.1 * 100 is 110.00000000000001
  ]);
});

test("height: not a fall, a lesion, a fundal height or a bare small number", () => {
  expectNone([
    "queda de altura de 2,1 m",
    "lesão com altura 35 cm",
    "altura uterina 32 cm",
    "altura 95",
    "altura 1 m",
    "altura 35 mm",
    "altura 3 cm",
    "altura 1,2-1,4 m",
    "relação cintura/estatura 0,55",
  ]);
});

test("heart rate: abbreviation, long name and units", () => {
  expectAll([
    ["FC 78", ["FC 78"]],
    ["FC: 78 bpm", ["FC 78"]],
    ["FC=102bpm", ["FC 102"]],
    ["Frequência cardíaca de 64 batimentos por minuto", ["FC 64"]],
    ["freq. cardiaca 70/min", ["FC 70"]],
    ["FC 210 bpm", ["FC 210"]], // abnormal is not impossible
    ["FC 28", ["FC 28"]],
  ]);
});

test("heart rate: not fetal, a target, a maximum, a range or another quantity", () => {
  expectNone([
    "FCF 140 bpm",
    "BCF 145 bpm",
    "feto com FC 150 bpm",
    "FC máxima 180",
    "teste de esforço FC 160",
    "FC alvo 120",
    "manter FC 60",
    "FC 60-100",
    "FC 60 a 100",
    "FC 78 x 120",
    "FC 80 %",
    "FC 3 anos",
    "FC 8",
    "FC 999",
    "FC 72,5",
    "pulso 80",
  ]);
});

test("respiratory rate: the abbreviation needs its unit, the long name does not", () => {
  expectAll([
    ["FR 16 irpm", ["FR 16"]],
    ["FR: 18ipm", ["FR 18"]],
    ["FR 20 incursões por minuto", ["FR 20"]],
    ["FR 22 inc/min", ["FR 22"]],
    ["FR 44/min", ["FR 44"]],
    ["frequência respiratória 18", ["FR 18"]],
  ]);
  expectNone(["FR 18", "FR 14 UI/mL", "FR 80 UI", "fator reumatoide 20", "FR 2 irpm", "FR 16-20 irpm"]);
});

test("respiratory rate: not the one set on a ventilator", () => {
  expectNone(["VM modo PCV, FR 16 irpm", "Ventilação mecânica com FR 14 irpm", "FR programada 14 irpm"]);
  expectAll([["VMNI suspensa. FR 24 irpm", ["FR 24"]]]);
});

test("oxygen saturation: the percentage itself, never a fraction", () => {
  expectAll([
    ["SpO2 97%", ["SpO2 97"]],
    ["SpO₂: 97 %", ["SpO2 97"]],
    ["SatO2 98", ["SpO2 98"]],
    ["sat O2 95% em ar ambiente", ["SpO2 95"]],
    ["saturação de oxigênio 93%", ["SpO2 93"]],
    ["Saturação periférica de O2 91,5%", ["SpO2 91.5"]],
    ["Sat 97%", ["SpO2 97"]],
    ["saturação 88%", ["SpO2 88"]],
    ["oximetria de pulso 96%", ["SpO2 96"]],
    ["SpO2 100%", ["SpO2 100"]],
  ]);
});

test("oxygen saturation: not FiO2, blood gas, transferrin, a target or a range", () => {
  expectNone([
    "FiO2 40%",
    "gasometria arterial com SatO2 92%",
    "gasometria venosa: pH 7,35, SatO2 70%",
    "saturação de transferrina 20%",
    "SpO2 alvo 92%",
    "manter SpO2 94%",
    "SpO2 88-92%",
    "SpO2 92%-94%",
    "SpO2 101%",
    "SpO2 0,97",
    "Sat 97",
    "SpO2 9%",
  ]);
});

test("waist and abdominal circumference are separate series", () => {
  expectAll([
    ["circunferência da cintura 92 cm", ["cintura 92"]],
    ["circ. cintura: 92,5", ["cintura 92.5"]],
    ["cintura 101 cm", ["cintura 101"]],
    ["circunferência abdominal 104 cm", ["abdome 104"]],
    ["perímetro abdominal: 99", ["abdome 99"]],
    ["circ abd 110 cm", ["abdome 110"]],
    ["CA 102 cm", ["abdome 102"]],
    ["CA: 102,5cm", ["abdome 102.5"]],
  ]);
});

test("circumferences: not a tumour marker, a carcinoma, a head, a hip or an unnamed one", () => {
  expectNone([
    "CA 125",
    "CA 15-3 normal",
    "CA 19-9 de 37",
    "CA 125 45 U/mL",
    "CA 3 cm em mama esquerda",
    "CA 25 cm do canal anal",
    "ca 50 cm da borda",
    "CC 92",
    "cintura 92",
    "perímetro cefálico 43 cm",
    "circunferência do quadril 104 cm",
    "relação cintura-quadril 0,9",
    "feto com circunferência abdominal 300",
    "USG fetal CA 240 cm",
  ]);
});

test("temperature: labels, sites and units", () => {
  expectAll([
    ["Temperatura 36,6 ºC", ["temp 36.6"]],
    ["Tax 36.5", ["temp 36.5"]],
    ["T.ax: 37,8°C", ["temp 37.8"]],
    ["temp axilar 38,2 graus", ["temp 38.2"]],
    ["temperatura axilar 34,1 °C", ["temp 34.1"]],
    // the code says axillary: a reading that names another site is not that measurement
    ["temperatura retal 37,8 °C", []],
    ["temperatura oral 37,1", []],
    ["temperatura timpânica 37", []],
    ["T 39 °C", ["temp 39"]],
    ["Temperatura 28,5 °C", ["temp 28.5"]],
  ]);
});

test("temperature: not the room, a vertebra, a hormone, an interval or a report", () => {
  expectNone([
    "temperatura ambiente 22 °C",
    "temperatura 25",
    "T 36,5",
    "T4 12",
    "nível T10",
    "T2 N0 M0",
    "taxa 36",
    "refere temperatura 39 °C",
    "temperatura 36-37 °C",
    "temperatura 98 °C",
  ]);
});

test("capillary glucose: only with a capillary label", () => {
  expectAll([
    ["HGT 110", ["HGT 110"]],
    ["HGT: 432 mg/dL", ["HGT 432"]],
    ["Glicemia capilar de 98 mg/dl", ["HGT 98"]],
    ["dextro 54", ["HGT 54"]],
    ["hemoglicoteste 180 mg / dL", ["HGT 180"]],
  ]);
  expectNone([
    "glicemia 110 mg/dL",
    "glicemia de jejum 99",
    "HbA1c 7,2%",
    "hemoglobina glicada 7",
    "HGT 5,5 mmol/L",
    "HGT 110-180",
    "HGT 110, 130, 150",
    "HGT 3x ao dia",
    "solicito HGT 110",
    "controles glicêmicos: HGT 143",
    "HGT 12",
    "HGT 720",
  ]);
});

test("a label never borrows the number of the next one", () => {
  expectAll([
    ["FC FR 16 irpm", ["FR 16"]],
    ["PA não aferida, FC 80", ["FC 80"]],
    ["Peso não aferido. Altura 1,60 m", ["altura 160"]],
    ["SpO2 97 FC 80 MMII sem edema", ["SpO2 97", "FC 80"]],
    ["Alt 167 MMII sem edema", ["altura 167"]],
  ]);
});

test("context: another day, another place, a target, another person or an instruction gives no reading", () => {
  expectNone([
    "Em casa PA 150x90",
    "Controle domiciliar:\nPA 140x90\nPA 150x95",
    "PA 150x90 em casa",
    "PA 150x90, em casa",
    "MAPA com PA 135x85",
    "Ontem, PA 150x90 e FC 98",
    "PA 150x90 (última consulta)",
    "Última consulta: PA 150x90, peso 80 kg",
    "Peso 80 kg em 12/03",
    "12/03: PA 150x90, peso 80 kg",
    "12/03/2026 - PA 150x90",
    "Peso 80 kg há 3 meses",
    "peso de 3200 g ao nascer",
    "Meta PA 130x80",
    "PA 130x80 como meta",
    "Refere PA 180x110",
    "Se PA 180x110 procurar emergência",
    "Mãe com PA 160x100",
    "PA 160x100 da mãe",
    "Levantou peso de 20 kg",
    "Placenta peso 500 g",
  ]);
});

test("context: the same words in another sentence or clause do not hide a reading", () => {
  expectAll([
    ["Mãe refere febre. PA 90x60", ["PA 90/60"]],
    ["Acompanhado da mãe, peso 12 kg", ["peso 12"]],
    ["PA 130x85, meta 130x80", ["PA 130/85"]],
    ["PA 130x85, última dose de losartana às 8h", ["PA 130/85"]],
    ["Apresenta-se corado PA 120x80", ["PA 120/80"]],
    ["Refere febre em casa.\nPA 120x80", ["PA 120/80"]],
    ["Controle domiciliar:\nPA 140x90\n\nPA 120x80", ["PA 120/80"]],
    ["Exame físico:\nPA 120x80", ["PA 120/80"]],
    ["Tórax: parede anterior livre, FC 80", ["FC 80"]],
  ]);
});

test("two readings of the same value are two readings", () => {
  expectAll([["PA 130x80. Após repouso: PA 130x80", ["PA 130/80", "PA 130/80"]]]);
});

test("what was left out is counted by kind and reason, without its text", () => {
  assert.deepEqual(readVitals("FR 18. FC 999. Meta PA 130x80. Peso 72 kg. CC 92. Sat 97").skipped, [
    { kind: "blood_pressure", reason: "context" },
    { kind: "heart_rate", reason: "implausible" },
    { kind: "respiratory_rate", reason: "ambiguous" },
    { kind: "oxygen_saturation", reason: "ambiguous" },
    { kind: "waist_circumference", reason: "ambiguous" },
  ]);
  assert.deepEqual(readVitals("altura 95").skipped, [{ kind: "body_height", reason: "ambiguous" }]);
  assert.deepEqual(readVitals("FR 16 irpm, Sat 97%, CA 102 cm, altura 1 m 67 cm").skipped, [], "a fact is never also reported as left out");
  assert.deepEqual(readVitals("PA 400/20").skipped, [{ kind: "blood_pressure", reason: "implausible" }]);
});

test("offsets are UTF-16 positions in the untouched text, for every kind", () => {
  const text = "😀 Exame\r\nPA 130x85 mmHg, FC 78 bpm,\u00A0FR 16 irpm, SpO₂ 97%, Tax 36,4°C, HGT 99, Peso 72 kg, Alt 1,67 m, CA 102 cm, cintura 98 cm";
  const facts = extractVitals(text);
  assert.equal(facts.length, 10);
  for (const fact of facts) {
    assert.equal(text.slice(fact.start, fact.end), fact.text);
  }
  assert.equal(facts[0]?.text, "PA 130x85 mmHg");
});

test("a long run of blanks or digits stays fast", () => {
  const started = performance.now();
  extractVitals(`PA ${" ".repeat(50_000)}FC ${" ".repeat(50_000)}peso ${"1".repeat(50_000)}`);
  extractVitals("Peso 72 kg, ".repeat(400));
  assert.ok(performance.now() - started < 2_000);
});

const summary = (text: string) =>
  extractVitals(text).map((fact) => (fact.kind === "blood_pressure" ? `PA ${fact.systolic}/${fact.diastolic}` : `${fact.kind} ${fact.value}`));

test("the rate of an exam is not the one of the consultation", () => {
  assert.deepEqual(summary("PA 120/70 FC 77bpm ECG (09/09/2026) FC 63bpm, sinusal"), ["PA 120/70", "heart_rate 77"]);
  for (const text of ["ECG (17/03/2026): FC 52bpm sinusal", "Holter FC 57bpm", "ECOTT (01/02/2026) PA 150/90", "MAPA (08/07/2025): 117/74 (dia), FC 62bpm"]) {
    assert.deepEqual(summary(text), [], text);
  }
  assert.deepEqual(summary("ECG: regular 64bpm. SpO2 96%. PA 134/79mmHg FC 73"), ["oxygen_saturation 96", "PA 134/79", "heart_rate 73"]);
});

test("both arms are read, and legs are not", () => {
  assert.deepEqual(summary("PA BD 136/84 BE 132/82mmHg"), ["PA 136/84", "PA 132/82"]);
  assert.deepEqual(summary("PA (direito) 164/92 (esquerdo:) 160/91"), ["PA 164/92", "PA 160/91"]);
  assert.deepEqual(summary("PA no BD 144/93 mmHg BE 126/83 FC 75bpm"), ["PA 144/93", "PA 126/83", "heart_rate 75"]);
  assert.deepEqual(summary("PA nos quatro membros: MSD 134/88 mmHg, MSE 137/89 mmHg, MID 151/87 mmHg, MIE 154/86 mmHg"), ["PA 134/88", "PA 137/89"]);
  assert.deepEqual(summary("PA (esquerda:) 118/76 (direita:) 121/77"), ["PA 118/76", "PA 121/77"]);
  assert.deepEqual(summary("Meta PA BD 130/80 BE 130/80"), [], "a target stays a target in the other arm");
  assert.deepEqual(summary("força BE 5/5. dor BD 100/60"), [], "an arm without the pressure being named");
});

test("the pulse written right after the pressure is a heart rate, and only there", () => {
  const text = "PA 98/64mmHg 58bpm";
  assert.deepEqual(summary(text), ["PA 98/64", "heart_rate 58"]);
  const pulse = extractVitals(text)[1]!;
  assert.equal(text.slice(pulse.start, pulse.end), "58bpm");
  assert.equal(pulse.text, "58bpm");
  assert.deepEqual(summary("PA 156/89, 79bpm HGT 312"), ["PA 156/89", "heart_rate 79", "capillary_glucose 312"]);
  assert.deepEqual(summary("ritmo regular 58bpm"), []);
  assert.deepEqual(summary("PA 98/64 999bpm"), ["PA 98/64"]);
});

test("shapes taken from the way the notes are written", () => {
  assert.deepEqual(summary("Alt 171,5 Peso 83kg"), ["body_height 171.5", "body_weight 83"]);
  assert.deepEqual(summary("HGT pós-prandial 141 mg/dL"), ["capillary_glucose 141"]);
  assert.deepEqual(summary("emagrecida Alt 152 Peso 47kg PA 127/72"), ["body_height 152", "body_weight 47", "PA 127/72"]);
  assert.deepEqual(summary("emagreceu peso 5 kg"), []);
  assert.deepEqual(summary("Abdome CC 89cm CA 97cm"), ["waist_circumference 89", "abdominal_circumference 97"]);
  assert.deepEqual(summary("CC 93. 3 cc 40 cm"), []);
  assert.deepEqual(summary("IR 15 ipm"), ["respiratory_rate 15"]);
  assert.deepEqual(summary("HOMA IR 1,72 IR 2"), []);
});
