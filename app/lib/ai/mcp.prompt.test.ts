import assert from "node:assert/strict";
import test from "node:test";

import { buildSystemPrompt, buildUserMessage, summarizeToolResult } from "./mcp.server";

const BR_TOOL = "diretriz_br_dislipidemia_2025_risco_cardiovascular";
const BR_TOOL_PREFIXED = `mcp__calc__${BR_TOOL}`;
const BR_TITLE = "Diretriz BR Dislipidemia 2025 - Risco Cardiovascular";

const SKIP_TOOL_RULE = /não chame a tool/i;

const SOAP_COMPLETE = [
  "Paciente do sexo masculino, 50 anos. Sem diabetes, tabagismo ou uso de estatina.",
  "Em uso de anti-hipertensivo: não. PAS 120 mmHg. Peso 75 kg, altura 170 cm.",
  "Colesterol total 190 mg/dL, HDL 50 mg/dL, creatinina 1,0 mg/dL.",
].join("\n");
const SOAP_INCOMPLETE = "Paciente do sexo masculino, 50 anos. PAS 120 mmHg.";
const SOAP_WITHOUT_COMPLEMENTARY = "Paciente do sexo feminino, 62 anos. Dados de PREVENT completos; sem Lp(a), PCR-us, CAC ou ultrassom de carótidas.";

test("the cardiovascular system prompt always calls the tool and leaves sufficiency to the tool", () => {
  for (const name of [BR_TOOL, BR_TOOL_PREFIXED]) {
    const prompt = buildSystemPrompt(name, BR_TITLE);
    assert.doesNotMatch(prompt, SKIP_TOOL_RULE, `${name} must not be told to skip the tool`);
    assert.match(prompt, /\*\*Sempre\*\* chame a tool/);
    assert.match(prompt, /Quem decide se os dados bastam é a tool/);
  }
});

test("the cardiovascular prompt separates missing required data from complementary questions", () => {
  const prompt = buildSystemPrompt(BR_TOOL, BR_TITLE);
  assert.match(prompt, /`status: insufficient_data`/);
  assert.match(prompt, /item de `faltantes`/);
  assert.match(prompt, /`questions_for_anamnesis`.*complementares.*nunca impedem/s);
  assert.match(prompt, /"não informado" \*\*não\*\* significa "ausente"/);
  assert.match(prompt, /`anti_hipertensivo`, `estatinas`, `tabagismo` e `diabetes`\), \*\*sempre envie o campo\*\*/);
  for (const complementary of ["Lp(a)", "PCR-us", "CAC", "placa carotídea", "aneurisma de aorta abdominal"]) {
    assert.ok(prompt.includes(complementary), `${complementary} must be listed as complementary`);
  }
});

test("the cardiovascular prompt sends the age, never a made-up birth date", () => {
  assert.match(buildSystemPrompt(BR_TOOL, BR_TITLE), /envie `idade_anos`.*\*\*Nunca\*\* envie `data_nascimento`/);
  assert.match(buildUserMessage(BR_TOOL, BR_TITLE, SOAP_COMPLETE, undefined, true), /responda apenas "Cálculo concluído\."/);
});

test("the cardiovascular prompt keeps the table format and drops the generic missing-data fallback", () => {
  const prompt = buildSystemPrompt(BR_TOOL, BR_TITLE);
  assert.match(prompt, /\| Item \| 5 anos \| 10 anos \| 30 anos \| Observação \|/);
  assert.match(prompt, /Classificação final/);
  assert.ok(!prompt.includes("Liste perguntas clínicas objetivas para completar o cálculo"));
});

test("the cardiovascular user message asks for the call whatever the SOAP contains", () => {
  const messages = [SOAP_COMPLETE, SOAP_INCOMPLETE, SOAP_WITHOUT_COMPLEMENTARY].map((soap) => {
    const message = buildUserMessage(BR_TOOL_PREFIXED, BR_TITLE, soap);
    assert.doesNotMatch(message, SKIP_TOOL_RULE);
    assert.match(message, /chame a tool sempre/);
    assert.match(message, /envie sempre `anti_hipertensivo`, `estatinas`, `tabagismo` e `diabetes`/);
    assert.ok(message.endsWith(soap), "the SOAP text is passed through unchanged");
    return message.slice(0, message.length - soap.length);
  });
  assert.equal(new Set(messages).size, 1, "the instructions must not depend on how complete the SOAP is");
});

test("the IMC prompts keep the original missing-data behaviour and output format", () => {
  for (const name of ["imc", "mcp__calc__imc"]) {
    const system = buildSystemPrompt(name, "IMC");
    assert.match(system, /Se faltar campo \*\*obrigatório\*\* para calcular: \*\*não chame a tool\*\*/);
    assert.match(system, /## Orientações específicas — IMC/);
    assert.match(system, /Liste perguntas clínicas objetivas para completar o cálculo/);
    assert.ok(!system.includes("risco cardiovascular"));

    const user = buildUserMessage(name, "IMC", SOAP_INCOMPLETE);
    assert.match(user, /Se faltarem dados obrigatórios, não chame a tool/);
    assert.ok(!user.includes("chame a tool sempre"));
  }
});

test("the statin prompt sends only what is in use, never infers the risk, and is not the cardiovascular one", () => {
  for (const name of ["ajuste_estatina", "mcp__calc__ajuste_estatina"]) {
    const system = buildSystemPrompt(name, "Ajuste de estatina");
    assert.match(system, /em uso atual pelo paciente/);
    assert.match(system, /nunca deduza outra categoria/);
    assert.doesNotMatch(system, SKIP_TOOL_RULE); // the generic rule made a real model ask for optional data
    assert.match(system, /\*\*Sempre\*\* chame a tool\. Única exceção/);
    assert.match(system, /`ldl_basal_mg_dl` é \*\*opcional\*\*.*\*\*Nunca\*\* pergunte por ele/);
    assert.ok(!system.includes("Risco PREVENT basal"));
    assert.match(buildUserMessage(name, "Ajuste de estatina", SOAP_INCOMPLETE), /reconhecidos pelo catálogo do prontuário: nenhum/);
  }
  assert.ok(!buildUserMessage("imc", "IMC", SOAP_INCOMPLETE).includes("catálogo do prontuário"));
});

test("a tool without specific guidance keeps the generic prompts", () => {
  const system = buildSystemPrompt("egfr", "eGFR");
  assert.match(system, /não chame a tool/);
  assert.ok(!system.includes("Orientações específicas"));
  assert.match(buildUserMessage("egfr", "eGFR", SOAP_INCOMPLETE), /Se faltarem dados obrigatórios, não chame a tool/);
});

test("summaries keep only the status and counts of a tool result", () => {
  const ok = summarizeToolResult({
    toolName: BR_TOOL,
    toolCallId: "1",
    raw: { status: "ok", faltantes: [], avisos: ["HbA1c ausente"], resultado: { risk_category: "intermediario" } },
  });
  assert.deepEqual(ok, { tool: BR_TOOL, status: "ok", missing: 0, warnings: 1 });
});

test("a tool error wrapping insufficient_data is still recognised and counted", () => {
  const wrapped =
    `Error: MCP tool '${BR_TOOL}' on server 'calc' returned an error: ` +
    JSON.stringify({ status: "insufficient_data", faltantes: [{ key: "ct" }, { key: "hdl" }], avisos: [] }) +
    "\n Please fix your mistakes.";
  assert.deepEqual(summarizeToolResult({ toolName: BR_TOOL, toolCallId: "2", raw: wrapped }), {
    tool: BR_TOOL,
    status: "insufficient_data",
    missing: 2,
    warnings: 0,
  });
  const asJson = JSON.stringify({ status: "not_applicable", avisos: ["fora da faixa"] });
  assert.equal(summarizeToolResult({ toolName: BR_TOOL, toolCallId: "3", raw: asJson }).status, "not_applicable");
});

test("unparsable results are labelled without echoing their text", () => {
  const unparsed = summarizeToolResult({ toolName: BR_TOOL, toolCallId: "4", raw: "texto livre com SENTINELA-CLINICA" });
  assert.deepEqual(unparsed, { tool: BR_TOOL, status: "unparsed", missing: null, warnings: null });

  const toolError = summarizeToolResult({ toolName: BR_TOOL, toolCallId: "5", raw: "Error: connection refused SENTINELA-CLINICA" });
  assert.equal(toolError.status, "tool_error");

  const unknown = summarizeToolResult({ toolName: BR_TOOL, toolCallId: "6", raw: { status: "SENTINELA-CLINICA" } });
  assert.equal(unknown.status, "other");

  for (const summary of [unparsed, toolError, unknown]) {
    assert.ok(!JSON.stringify(summary).includes("SENTINELA"), "no free text may reach the log summary");
  }
});
