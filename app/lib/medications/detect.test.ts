import assert from "node:assert/strict";
import test from "node:test";

import { LIPID_DRUGS, LOOKALIKES } from "./catalog";
import { detectLipidDrugs, foldText } from "./detect";

/** "rosuvastatina 20 + ezetimiba 10" for each medication found; "?" stands for a dose left to confirm. */
function found(text: string, answers = {}) {
  return detectLipidDrugs(text, answers).medications.map((item) =>
    item.ingredients.map((part) => `${part.name} ${part.doseMg ?? "?"}`).join(" + "),
  );
}

function asked(text: string, answers = {}) {
  return detectLipidDrugs(text, answers).questions.map((item) => [item.written, item.candidates.map((option) => option.name)]);
}

test("every catalog name is found when written with a dose, or is asked about", () => {
  for (const drug of LIPID_DRUGS) {
    const { medications, questions } = detectLipidDrugs(`Em uso de ${drug.name} 10 mg à noite.`);
    if (drug.alwaysAsk) {
      assert.deepEqual([medications.length, questions.length], [0, 1], drug.name);
      continue;
    }
    assert.deepEqual([medications.length, questions.length], [1, 0], drug.name);
    assert.deepEqual(medications[0]!.ingredients.map((part) => part.name), drug.ingredients, drug.name);
  }
});

test("catalog names are unique and never listed as lookalikes", () => {
  const names = LIPID_DRUGS.map((drug) => foldText(drug.name));
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(LOOKALIKES.filter((word) => names.includes(word)), []);
});

test("brand, substance, salt and shorthand give the active ingredient and the dose", () => {
  assert.deepEqual(found("Citalor 40mg 1x/dia"), ["atorvastatina 40"]);
  assert.deepEqual(found("LÍPITOR® 80 mg"), ["atorvastatina 80"]);
  assert.deepEqual(found("rosuvastatina cálcica 20 mg"), ["rosuvastatina 20"]);
  assert.deepEqual(found("sinva 40 à noite"), ["sinvastatina 40"]);
  assert.deepEqual(found("simvastatina: 20 mg"), ["sinvastatina 20"]);
  assert.deepEqual(found("pitavastatina comp. 2 mg"), ["pitavastatina 2"]);
  assert.deepEqual(found("Repatha a cada 15 dias"), ["evolocumabe ?"]);
});

test("a number that is not a dose is not taken as one", () => {
  assert.deepEqual(found("atorvastatina 30 cp"), ["atorvastatina ?"]);
  assert.deepEqual(found("atorvastatina 1x ao dia"), ["atorvastatina ?"]);
  assert.deepEqual(found("atorvastatina. LDL 40 mg/dL"), ["atorvastatina ?"]);
  assert.deepEqual(found("rosuvastatina 10 dias"), ["rosuvastatina ?"]);
  assert.deepEqual(found("atorvastatina 35"), ["atorvastatina ?"], "a bare number has to be a known dose");
  assert.deepEqual(found("atorvastatina 40 mg/dL"), ["atorvastatina ?"]);
  assert.deepEqual(found("atorvastatina 160 mg/dL"), ["atorvastatina ?"]);
});

test("a dose that does not exist is passed on for the calculator to question", () => {
  assert.deepEqual(found("pitavastatina 10 mg"), ["pitavastatina 10"]);
});

test("combinations are split, whatever the order of the doses", () => {
  assert.deepEqual(found("Rosucor Eze 20/10 mg"), ["rosuvastatina 20 + ezetimiba 10"]);
  assert.deepEqual(found("Vytorin 10/40"), ["sinvastatina 40 + ezetimiba 10"]);
  assert.deepEqual(found("Trezete 10 mg + 10 mg"), ["rosuvastatina 10 + ezetimiba 10"]);
  assert.deepEqual(found("Nustendi 180+10mg"), ["ácido bempedoico 180 + ezetimiba 10"]);
  assert.deepEqual(found("sinvastatina + ezetimiba 20/10 mg"), ["sinvastatina 20", "ezetimiba 10"]);
  assert.deepEqual(found("ezetimiba/rosuvastatina 10 mg/20 mg"), ["ezetimiba 10", "rosuvastatina 20"]);
});

test("a combination whose doses cannot be told apart is left to confirm", () => {
  assert.deepEqual(found("Rosucor Eze 20 mg"), ["rosuvastatina ? + ezetimiba ?"]);
  assert.deepEqual(found("Rosucor Eze 10 mg"), ["rosuvastatina ? + ezetimiba ?"]);
  assert.deepEqual(found("Caduet 5/10 mg"), ["atorvastatina ?"]);
  assert.deepEqual(found("Caduet 10 mg"), ["atorvastatina ?"]);
  assert.deepEqual(found("sinvastatina + ezetimiba 10 mg"), ["sinvastatina ?", "ezetimiba 10"]);
});

test("the longest name wins, and the same medication is listed once", () => {
  assert.deepEqual(found("Plenance Eze 10/10mg"), ["rosuvastatina 10 + ezetimiba 10"]);
  assert.deepEqual(found("Plenance 10 mg"), ["rosuvastatina 10"]);
  assert.deepEqual(found("Crestor 10 mg. Mantém Crestor 10 mg."), ["rosuvastatina 10"]);
  assert.deepEqual(found("Crestor 10 mg, aumentar para Crestor 20 mg"), ["rosuvastatina 10", "rosuvastatina 20"]);
});

test("brands that are ordinary words count only with a dose in mg", () => {
  assert.deepEqual(found("Mora na Rua Rosa 20. Lesão minor em braço, foi runner."), []);
  assert.deepEqual(found("Rosa 20 mg à noite"), ["rosuvastatina 20"]);
});

test("a misspelled name is asked about, never assumed", () => {
  assert.deepEqual(asked("rosucol 20 mg"), [["rosucol", ["Rosucor"]]]);
  assert.deepEqual(asked("Uso de atorvastatna"), [["atorvastatna", ["atorvastatina"]]]);
  assert.deepEqual(asked("plenanse eze 20/10 mg"), [["plenanse eze", ["Plenance Eze"]]]);
  assert.deepEqual(found("rosucol 20 mg"), []);
});

test("a word only vaguely like a brand is not worth a question", () => {
  assert.deepEqual(asked("Mora perto da rosucol."), [], "a misspelled brand needs a dose next to it");
  assert.deepEqual(asked("lipotar 20 mg"), [], "two mistakes are too many for a short name");
});

test("a brand with two meanings is asked about even when spelled right", () => {
  assert.deepEqual(asked("Fusor 10 mg"), [["Fusor", ["Fusor"]]]);
  assert.deepEqual(asked("Lipoclin 20 mg"), [["Lipoclin", ["Lipoclin"]]]);
});

test("the answer settles the question, for every occurrence", () => {
  const text = "Rosucol 20 mg. Mantém rosucol 20 mg.";
  assert.equal(asked(text).length, 1);
  assert.deepEqual(found(text, { rosucol: "Rosucor" }), ["rosuvastatina 20"]);
  assert.deepEqual(asked(text, { rosucol: "Rosucor" }), []);
  assert.deepEqual([found(text, { rosucol: null }), asked(text, { rosucol: null })], [[], []]);
  assert.deepEqual(asked(text, { rosucol: "Citalor" }), [["Rosucol", ["Rosucor"]]], "only an offered name is accepted");
});

test("other medicines and ordinary text are not mistaken for lipid drugs", () => {
  const text = [
    "Em uso de losartana 50 mg, nistatina creme, metformina 850 mg, escitalopram 10 mg, cilostazol 100 mg,",
    "Citrato de sildenafila 50 mg, Verocardil 80 mg, Ciproflox 500 mg, Flotac 70 mg, ciprofloxacino 500 mg, propranolol 40 mg, Puran 50 mcg, Lexapro 10 mg, Livalgina.",
    "Lipidograma 12/03: CT 200 LDL 120. Dieta hipolipídica. Rosácea. Refere dor lombar há 20 dias.",
  ].join("\n");
  assert.deepEqual([found(text), asked(text)], [[], []]);
});
