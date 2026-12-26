import assert from "node:assert/strict";
import test from "node:test";

import { runStatinAdjustment } from "./statin-adjustment.server";
import { installFakeNetwork, type ModelReply } from "./test-harness";

const RISK_TOOL = "diretriz_br_dislipidemia_2025_risco_cardiovascular";
const input = {
  medications: [{ ingredients: [{ doseMg: 40, name: "atorvastatina" }], written: "Citalor 40 mg" }],
  patientMeta: { ageLabel: "62 anos", sex: "male" },
  soapText: "Infarto em 2020. LDL 90. PAS 138. Em uso de Citalor 40 mg.",
  toolName: "ajuste_estatina",
  toolTitle: "Ajuste de estatina",
};
const risk = (args: Record<string, unknown>): ModelReply[] => [{ toolCall: { input: args, name: RISK_TOOL } }, { text: "Texto do modelo." }];
const adjust = (categoria_risco: string): ModelReply[] => [
  {
    toolCall: {
      input: { categoria_risco, ldl_mg_dl: 90, medicacoes: [{ dose_mg: 40, nome: "atorvastatina" }] },
      name: "ajuste_estatina",
    },
  },
  { text: "Cálculo concluído." },
];

async function run(replies: ModelReply[], note = "") {
  const network = installFakeNetwork({ replies });
  try {
    return { network, result: await runStatinAdjustment({ ...input, soapText: `${input.soapText} ${note}` }) };
  } finally {
    network.restore();
  }
}

test("a category written in the note is used as it is, and the risk is not calculated", async () => {
  const { network, result } = await run(adjust("alto"), "Risco cardiovascular alto.");

  assert.deepEqual(network.calcToolCalls.map((call) => call.name), ["ajuste_estatina"]);
  assert.doesNotMatch(result.narrative, /Risco cardiovascular calculado/);
});

test("a missing category is calculated, used in the adjustment and reported with it", async () => {
  const { network, result } = await run([...risk({ pas: 138 }), ...adjust("muito_alto")], "Baixo risco de queda.");

  assert.deepEqual(network.calcToolCalls.map((call) => call.name), [RISK_TOOL, "ajuste_estatina"]);
  assert.match(result.narrative, /^\*\*Risco cardiovascular calculado: muito alto\.\*\*.*não estava escrita na nota/);
  assert.match(result.narrative, /PREVENT: 18,1% em 10 anos/);
  assert.match(result.narrative, /Doença aterosclerótica/);
  assert.match(result.narrative, /Dados usados:\*\* risco muito alto/);
  assert.equal(result.toolResults.length, 2, "both results stay available to be inspected");
  assert.ok(!result.narrative.includes("Texto do modelo"));

  const requests = network.anthropic.map((request) => JSON.stringify(request.messages));
  assert.match(requests[0]!, /Citalor 40 mg.*atorvastatina/, "the risk also needs to know that a statin is in use");
  assert.match(requests[2]!, /Categoria de risco cardiovascular: muito alto\. LDL-c mais recente: 90 mg\/dL/);
});

test("when the risk cannot be calculated either, the clinician sees what is missing", async () => {
  const { network, result } = await run(risk({}));

  assert.deepEqual(network.calcToolCalls.map((call) => call.name), [RISK_TOOL]);
  assert.match(result.narrative, /## Informações adicionais solicitadas[\s\S]*- PAS\n- Colesterol total\n- LDL-c/);
});

test("an adjustment made with another category is refused, calculated or written", async () => {
  await assert.rejects(run([...risk({ pas: 138 }), ...adjust("baixo")]), /não usou a categoria de risco definida/);
  await assert.rejects(run(adjust("baixo"), "Risco cardiovascular alto."), /não usou a categoria de risco definida/);
});

test("a risk calculated for another age or sex is refused", async () => {
  await assert.rejects(run(risk({ idade_anos: 64, pas: 138 })), /idade ou sexo diferentes do cadastro/);
});

test("without an LDL-c the calculated risk is still shown, with the request for the exam", async () => {
  const { result } = await run([...risk({ pas: 138 }), { text: "- Resultado de LDL-c mais recente." }]);
  assert.match(result.narrative, /calculado: muito alto[\s\S]*Resultado de LDL-c mais recente/);
});
