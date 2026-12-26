import assert from "node:assert/strict";
import test from "node:test";

import { describeMedications, isStatinTool, parseMedicationAnswers, statinReport } from "./adjustment";

const ARGS = {
  categoria_risco: "muito_alto",
  ldl_mg_dl: 82.5,
  medicacoes: [{ dose_mg: 40, nome: "fluvastatina", vezes_ao_dia: 2 }, { dose_mg: null, nome: "evolocumabe" }],
};
const OK = { raw: { human_readable: "**🔴 Precisa de ajuste**", status: "ok" } };

test("only the statin calculator is recognized, with or without the client's prefix", () => {
  assert.deepEqual(["ajuste_estatina", "mcp__calc__ajuste_estatina", "imc", "x_ajuste_estatina", undefined].map(isStatinTool), [true, true, false, false, false]);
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
