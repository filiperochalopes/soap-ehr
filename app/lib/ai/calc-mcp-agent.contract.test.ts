import assert from "node:assert/strict";
import test from "node:test";

import { runSingleToolAgent } from "./mcp.server";
import { installFakeNetwork } from "./test-harness";

/**
 * Contract of the calculator plugin: the agent lists the calculator MCP's tools, lets the model call
 * the one the user picked, and returns the tool's raw result and the model's narrative. No socket is
 * opened and nothing is paid: `fetch` is the harness router (scripted model + real MCP SDK server).
 */
const input = {
  patientMeta: { ageLabel: "41 anos", sex: "female" },
  soapText: "Peso 82 kg, altura 1,70 m.",
  toolName: "imc",
  toolTitle: "Índice de massa corporal",
};

test("the model's tool call reaches the calculator MCP, and its result comes back with the narrative", async () => {
  const network = installFakeNetwork({
    replies: [
      { toolCall: { input: { altura_m: 1.7, peso_kg: 82 }, name: "imc" } },
      { text: "| Aspecto | Resultado |\n|---|---|\n| IMC | 28,4 |" },
    ],
  });
  try {
    const result = await runSingleToolAgent(input);

    assert.deepEqual(network.calcToolCalls, [{ args: { altura_m: 1.7, peso_kg: 82 }, name: "imc" }]);
    assert.match(result.narrative, /IMC \| 28,4/);
    assert.equal(result.toolResults.length, 1);
    assert.deepEqual(result.toolResults[0].raw, { categoria: "sobrepeso", imc: 28.4 });

    // the model only sees the picked tool, with the IMC output rules, and the SOAP text from the caller
    const [first, second] = network.anthropic;
    assert.deepEqual(first.tools?.map((tool) => tool.name.split("__").pop()), ["imc"]);
    assert.match(JSON.stringify(first.system), /Orientações específicas — IMC/);
    assert.match(JSON.stringify(first.messages), /Peso 82 kg, altura 1,70 m\./);
    assert.match(JSON.stringify(second.messages), /tool_result/); // the calculator's answer went back to the model
  } finally {
    network.restore();
  }
});

test("the statin calculator gets the catalog's names, and its own report is shown instead of the model's text", async () => {
  const args = { categoria_risco: "alto", ldl_mg_dl: 105, medicacoes: [{ dose_mg: 20, nome: "rosuvastatina" }] };
  const network = installFakeNetwork({
    replies: [{ toolCall: { input: args, name: "ajuste_estatina" } }, { text: "Texto do modelo que não deve aparecer." }],
  });
  try {
    const result = await runSingleToolAgent({
      ...input,
      medications: [{ ingredients: [{ doseMg: 20, name: "rosuvastatina" }], written: "Trezor 20 mg" }],
      soapText: "Risco alto. LDL 105. Em uso de Trezor 20 mg.",
      toolName: "ajuste_estatina",
      toolTitle: "Ajuste de estatina",
    });

    assert.deepEqual(network.calcToolCalls, [{ args, name: "ajuste_estatina" }]);
    assert.equal(
      result.narrative,
      "**Dados usados:** risco alto; LDL-c 105 mg/dL; em uso de rosuvastatina 20 mg.\n\n**🔴 Precisa de ajuste**",
    );
    assert.match(JSON.stringify(network.anthropic[0]!.messages), /Trezor 20 mg.*rosuvastatina \(20 mg\)/);
  } finally {
    network.restore();
  }
});

test("a tool the calculator does not offer fails before the model is called", async () => {
  const network = installFakeNetwork({ replies: [] });
  try {
    await assert.rejects(runSingleToolAgent({ ...input, toolName: "inexistente" }), /Tool "inexistente" não encontrada no servidor MCP/);
    assert.equal(network.anthropic.length, 0);
  } finally {
    network.restore();
  }
});

test("without LLM_TOKEN nothing leaves the server", async () => {
  const network = installFakeNetwork({ replies: [] });
  delete process.env.LLM_TOKEN;
  try {
    await assert.rejects(runSingleToolAgent(input), /LLM não configurado/);
    assert.equal(network.anthropic.length, 0);
    assert.equal(network.calcToolCalls.length, 0);
  } finally {
    network.restore();
  }
});

test("a stopped calculator service is an error for the route to show, not a hang", async () => {
  const network = installFakeNetwork({ calcUp: false, replies: [] });
  try {
    await assert.rejects(runSingleToolAgent(input));
    assert.equal(network.anthropic.length, 0);
  } finally {
    network.restore();
  }
});

test("a refusal from the model provider surfaces as an error after the tool list was read", async () => {
  const network = installFakeNetwork({ replies: [{ status: 401 }] });
  try {
    await assert.rejects(runSingleToolAgent(input));
    assert.equal(network.anthropic.length, 1);
    assert.equal(network.calcToolCalls.length, 0);
  } finally {
    network.restore();
  }
});
