import assert from "node:assert/strict";
import test from "node:test";

import { describeMedications, findWrittenCategory, isStatinTool, parseMedicationAnswers, riskReport, statinReport } from "./adjustment";

const ARGS = {
  categoria_risco: "muito_alto",
  ldl_mg_dl: 82.5,
  medicacoes: [{ dose_mg: 40, nome: "fluvastatina", vezes_ao_dia: 2 }, { dose_mg: null, nome: "evolocumabe" }],
};
const OK = { raw: { human_readable: "**🔴 Precisa de ajuste**", status: "ok" } };

test("only the statin calculator is recognized, with or without the client's prefix", () => {
  assert.deepEqual(["ajuste_estatina", "mcp__calc__ajuste_estatina", "imc", "x_ajuste_estatina", undefined].map(isStatinTool), [true, true, false, false, false]);
});

test("a category counts only when it is named as cardiovascular", () => {
  const cases: Array<[string, string | null]> = [
    ["Risco cardiovascular alto.", "alto"],
    ["Risco cardiovascular: MUITO ALTO", "muito_alto"],
    ["risco CV intermediário", "intermediario"],
    ["RCV 18,1% em 10 anos (alto)", "alto"],
    ["Paciente de muito alto risco cardiovascular", "muito_alto"],
    ["Risco cardiovascular global calculado como extremo", "extremo"],
    ["Baixo risco de queda. Pé diabético de risco alto. Gestação de alto risco.", null],
    ["Calcular risco cardiovascular. Alto consumo de sal.", null],
    ["Risco cardiovascular\nBaixo peso", null],
    ["Risco cardiovascular baixo em 2020, risco cardiovascular alto hoje", null],
    ["Risco cardiovascular a definir", null],
    ["Risco cardiovascular moderado", null],
    ["LDL 90\n--- Histórico anterior ---\nA: risco cardiovascular baixo", null],
  ];
  for (const [text, expected] of cases) assert.equal(findWrittenCategory(text), expected, text);
});

test("the report shows the data sent, then the calculator's own text", () => {
  assert.equal(
    statinReport([{ args: ARGS, name: "mcp__calc__ajuste_estatina" }], [OK]),
    "**Dados usados:** risco muito alto; LDL-c 82,5 mg/dL; em uso de fluvastatina 40 mg 2x/dia, evolocumabe sem dose.\n\n**🔴 Precisa de ajuste**",
  );
  assert.match(statinReport([{ args: { ...ARGS, medicacoes: [] }, name: "ajuste_estatina" }], [OK])!, /sem antilipêmico em uso/);
});

test("without a successful result there is no report", () => {
  const calls = [{ args: ARGS, name: "ajuste_estatina" }];
  assert.equal(statinReport(calls, []), null);
  assert.equal(statinReport(calls, [{ raw: "Error: MCP tool returned an error" }]), null);
  assert.equal(statinReport(calls, [{ raw: { human_readable: "x", status: "insufficient_data" } }]), null);
  assert.equal(statinReport([], [OK]), null);
});

test("the model receives each ingredient by name, and an unknown dose is said to be unknown", () => {
  const block = describeMedications([
    { ingredients: [{ doseMg: 20, name: "rosuvastatina" }, { doseMg: 10, name: "ezetimiba" }], written: "Rosucor Eze\n20/10 mg" },
    { ingredients: [{ doseMg: null, name: "atorvastatina" }], written: "Caduet" },
  ]);
  assert.match(block, /- "Rosucor Eze 20\/10 mg" = rosuvastatina \(20 mg\) \+ ezetimiba \(10 mg\)/);
  assert.match(block, /- "Caduet" = atorvastatina \(dose não identificada\)/);
  assert.match(describeMedications([]), /nenhum/);
});

test("malformed answers are ignored instead of failing the request", () => {
  assert.deepEqual(parseMedicationAnswers('{"rosucol":"Rosucor","xis":null,"y":3}'), { rosucol: "Rosucor", xis: null });
  for (const raw of [null, "", "{", "[]", "3"]) assert.deepEqual(parseMedicationAnswers(raw), {});
});

test("the risk summary shows the category, the score, why, and the data it came from", () => {
  const report = riskReport({
    avisos: ["HbA1c ausente: utilizado modelo base do PREVENT.", "Informe 'número de EAR' (diabetes_ear_count): a categoria pode subir."],
    resultado: {
      aggravating_factors_present: [{ label: "Adiposidade clínica ou visceral" }],
      direct_classifiers_present: [],
      inputs_used: { age: 50, bmi: 33.20312, diabetes: false, egfr: 84.0455783186464, hba1c: null, hdl_mg_dl: 50, ldl_mg_dl: 120, on_antihypertensive: null, sbp_mmhg: 120, smoking: true },
      prevent: { can_calculate: true, risks_10y_percent: { total_cvd: 3.6 }, risks_30y_percent: { total_cvd: 20.2 } },
      risk_category: "intermediario",
    },
  });

  assert.match(report, /^\*\*Risco cardiovascular calculado: intermediário\.\*\*/);
  assert.match(report, /- PREVENT: 3,6% em 10 anos e 20,2% em 30 anos/);
  assert.match(report, /- Agravantes: Adiposidade clínica ou visceral\./);
  assert.match(report, /50 anos; PAS 120 mmHg; HDL-c 50 mg\/dL; LDL-c 120 mg\/dL; TFG 84 mL\/min\/1,73 m²; IMC 33,2 kg\/m²; diabetes: não; tabagismo: sim; anti-hipertensivo: não informado\./);
  assert.match(report, /- HbA1c ausente: utilizado modelo base do PREVENT\.\n/);
  assert.match(report, /'número de EAR': a categoria pode subir\./);
  assert.doesNotMatch(report, /Critérios|HbA1c null/);
});

test("a category reached without the score says that the score is missing", () => {
  const report = riskReport({
    resultado: {
      direct_classifiers_present: [{ label: "Doença aterosclerótica" }],
      prevent: { can_calculate: false, missing_required: [{ label: "PAS" }, { label: "HDL" }] },
      risk_category: "muito_alto",
    },
  });
  assert.match(report, /muito alto/);
  assert.match(report, /- PREVENT não calculado; falta: PAS; HDL\./);
  assert.match(report, /- Critérios: Doença aterosclerótica\./);
});
