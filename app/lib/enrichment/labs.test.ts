import assert from "node:assert/strict";
import test from "node:test";

import { LAB_KINDS } from "./catalog";
import { readLabs } from "./labs";

// every text here is invented; the shapes are the ones the notes use
const TODAY = "2026-12-20";
const read = (text: string) => readLabs(text, TODAY).facts.map((fact) => `${fact.kind} ${fact.value} ${fact.unit} ${fact.date}`);
const reasons = (text: string) => readLabs(text, TODAY).skipped.map((item) => `${item.kind}:${item.reason}`);

test("the compact shape, without units, reads every test with its date and its unit", () => {
  const text =
    "Lab (02/03/2026) hb 13,6 ht 41,2 vcm 88 rdw 12,1 leuco 5260 seg 54 plaq 218mil HbA1c 5,9% glicemia de jejum 98 CT 190 HDL 50 LDL 118 Tg 110 " +
    "Cr 0,9 Ur 30 Na 140 K 4,1 AU 5,2 TGO 20 TGP 22 GGT 30 TSH 2,1 T4L 1,1 Ferr 90 B12 410 25-OH Vitamina D 31,4 PSA T 1,2 L 0,3";
  const { facts, skipped } = readLabs(text, TODAY);
  assert.deepEqual(new Set(facts.map((fact) => fact.kind)), new Set(LAB_KINDS));
  assert.equal(facts.length, LAB_KINDS.length);
  assert.deepEqual(skipped, []);
  for (const fact of facts) {
    assert.equal(text.slice(fact.start, fact.end), fact.text);
    assert.equal(fact.date, "2026-03-02");
  }
  assert.ok(read(text).includes("leukocytes 5.26 10*3/uL 2026-03-02"));
  assert.ok(read(text).includes("platelets 218 10*3/uL 2026-03-02"));
});

test("the long shape, with units and names in full", () => {
  assert.deepEqual(
    read(
      "Laboratório de 05/04/2026: hemoglobina 12,4 g/dL, leucócitos 7.300/μL, plaquetas 251.000/μL, colesterol total 204 mg/dL, " +
        "triglicerídeos 118,5 mg/dL, sódio 139 mEq/L, potássio 4,4 mEq/L, T4 livre 1,2 ng/dL, TSH 2,35 µUI/mL, vitamina B12 512 pg/mL, 25(OH)D 33.4ng/mL",
    ),
    [
      "hemoglobin 12.4 g/dL 2026-04-05",
      "leukocytes 7.3 10*3/uL 2026-04-05",
      "platelets 251 10*3/uL 2026-04-05",
      "total_cholesterol 204 mg/dL 2026-04-05",
      "triglycerides 118.5 mg/dL 2026-04-05",
      "sodium 139 meq/L 2026-04-05",
      "potassium 4.4 meq/L 2026-04-05",
      "free_t4 1.2 ng/dL 2026-04-05",
      "tsh 2.35 m[IU]/L 2026-04-05",
      "vitamin_b12 512 pg/mL 2026-04-05",
      "vitamin_d 33.4 ng/mL 2026-04-05",
    ],
  );
});

test("each block has its own date, and a date alone in brackets starts another", () => {
  assert.deepEqual(read("Lab (17/11/2026) CT 200 (30/11/2026) HbA1c 7,1% Exames laboratoriais (01/06/25): Cr 1,1"), [
    "total_cholesterol 200 mg/dL 2026-11-17",
    "hba1c 7.1 % 2026-11-30",
    "creatinine 1.1 mg/dL 2025-06-01",
  ]);
  assert.deepEqual(read("Lab (10/11/2026) HbA1c 6,8% (anterior 09/02/2025: 6,1%), CT 160"), [
    "hba1c 6.8 % 2026-11-10",
    "total_cholesterol 160 mg/dL 2026-11-10",
  ]);
});

test("another exam ends the block, and nothing is read outside one", () => {
  assert.deepEqual(read("Lab (10/11/2026) CT 160 USG de próstata (11/11/2026) PSA 9 K 4"), ["total_cholesterol 160 mg/dL 2026-11-10"]);
  assert.deepEqual(read("CT 160, HDL 40"), []);
  assert.deepEqual(read("Lab (10/11/2026) PCR (ultrassensível) 0,9 TSH 1,7"), ["tsh 1.7 m[IU]/L 2026-11-10"], "ultrasensitive is not an ultrasound");
});

test("no date, an impossible one or one still to come: no result", () => {
  for (const header of ["Lab", "Lab (31/02/2026)", "Lab (10/13/2025)", "Lab (10/11/02026)", "Lab (12/08/1019)", "Lab (21/12/2026)"]) {
    assert.deepEqual(read(`${header} CT 160`), [], header);
  }
  assert.deepEqual(reasons("Lab CT 160"), ["total_cholesterol:context"]);
  assert.equal(read("Lab (20/12/2026) CT 160").length, 1, "the day of the consultation itself");
});

test("urine is not blood, but what is only measured in blood is still read after it", () => {
  const text = "Lab (10/11/2026) glicose 98 EAS glicose 100 hemoglobina 3 leucócitos 12000 creatinina 91 HbA1c 6% CT 162";
  assert.deepEqual(read(text), ["blood_glucose 98 mg/dL 2026-11-10", "hba1c 6 % 2026-11-10", "total_cholesterol 162 mg/dL 2026-11-10"]);
});

test("look-alikes are not read as the test they resemble", () => {
  for (const text of [
    "Nao HDL 115", "não-HDL 115", "%PSA 25%", "%PSA 25", "plaquetas 12", "fPSA 3,1", "PSA livre 0,3", "HbC 33,3%", "Anti-Tg 1,3", "creatinina urinária 91", "Hb A1 97%",
    "glicose < 50", "glicose +++", "glicemia capilar 110", "LDL", "na 3a amostra", "k 4", "Leuco 12.6/mm³", "leuco 13", "Relação Alb/Cr 48 mg/g",
  ]) {
    assert.deepEqual(read(`Lab (10/11/2026) ${text}`), [], text);
  }
});

test("a unit that is not the one of the test leaves it out", () => {
  assert.deepEqual(reasons("Lab (10/11/2026) T4 livre 11,3 pg/mL glicose 95% Cr 80 µmol/L"), [
    "blood_glucose:ambiguous",
    "creatinine:ambiguous",
    "free_t4:ambiguous",
  ]);
});

test("numbers: decimal point or comma, thousands, and broken ones", () => {
  assert.deepEqual(read("Lab (10/11/2026) HbA1c 9.3% plaq 271000/mm³"), ["hba1c 9.3 % 2026-11-10", "platelets 271 10*3/uL 2026-11-10"]);
  assert.deepEqual(read("Lab (10/11/2026) plaquetas 273, CT 160"), ["platelets 273 10*3/uL 2026-11-10", "total_cholesterol 160 mg/dL 2026-11-10"]);
  assert.deepEqual(read("Lab (10/11/2026) ht 43, 2 vcm 88"), ["mcv 88 fL 2026-11-10"], "43, 2 is not 43");
  assert.deepEqual(read("Lab (10/11/2026) CT 160/170"), []);
  assert.deepEqual(reasons("Lab (10/11/2026) Hb 142 leuco 18350mil"), ["hemoglobin:implausible", "leukocytes:implausible"]);
});

test("the same test twice on one day: once when they agree, not at all when they do not", () => {
  assert.deepEqual(read("Lab (10/11/2026) LDL 101 Tg 88 LDL 101"), ["ldl_cholesterol 101 mg/dL 2026-11-10", "triglycerides 88 mg/dL 2026-11-10"]);
  assert.deepEqual(read("Lab (10/11/2026) CT 187 HDL 53 CT 149"), ["hdl_cholesterol 53 mg/dL 2026-11-10"]);
  assert.equal(read("Lab (10/11/2026) CT 187 Lab (10/05/2026) CT 149").length, 2, "different days are two results");
});

test("a long text is read in linear time", () => {
  const text = `Lab (10/11/2026) ${"Hb 13,6 leucócitos segmentados 25 ( oh ".repeat(4000)}`;
  const started = performance.now();
  readLabs(text, TODAY);
  assert.ok(performance.now() - started < 2000);
});

test("vitamin D: the 25 of 25-OH is never the result", () => {
  for (const label of ["Vitamina D3 25-OH", "25-OH-Vitamina D", "25(OH)D", "Vitamina D-OH-25", "Vitamina 25-OH", "Vitamina D total", "25-OH-D3", "D3", "Vit D"]) {
    assert.deepEqual(read(`Lab (10/11/2026) ${label} 41,7`), ["vitamin_d 41.7 ng/mL 2026-11-10"], label);
  }
  // shapes no rule knows are missed, never read as 25
  assert.deepEqual(read("Lab (10/11/2026) D3 25-OH 41,7"), []);
  assert.deepEqual(read("Lab (10/11/2026) Ferritina 25-OH Vitamina D 41,7"), ["vitamin_d 41.7 ng/mL 2026-11-10"]);
});

test("a date that closes a sentence does not date what comes next", () => {
  assert.deepEqual(read("Lab (08/10/2026): cultura negativa (21/09/2026). Hb 14,2. Lab (01/10/2026) CT 160"), [
    "total_cholesterol 160 mg/dL 2026-10-01",
  ]);
});

test("what would contradict the code of the test is not read: a tolerance test is not fasting, D2 is not D3", () => {
  for (const text of ["TOTG glicose 141", "TOTG: glicose 141", "TOTG 75 g glicose 141", "curva glicêmica: glicose 141", "glicose pós-prandial 141", "glicose 2h 141"]) {
    assert.deepEqual(read(`Lab (10/11/2026) ${text}`), [], text);
  }
  for (const label of ["Vitamina D2", "25-OH vitamina D2", "Vit. 25 OH D2", "25-OH-D2"]) {
    assert.deepEqual(read(`Lab (10/11/2026) ${label} 28`), [], label);
  }
  assert.deepEqual(read("Lab (10/11/2026) HbA1c 6,1% TOTG 92/141. Glicose 98 Vit D 28"), ["hba1c 6.1 % 2026-11-10", "blood_glucose 98 mg/dL 2026-11-10", "vitamin_d 28 ng/mL 2026-11-10"]);
});
