import assert from "node:assert/strict";
import test from "node:test";

import { AGENT_REFERENCE_PATTERN, newAgentReference } from "./agent-reference";
import { MAX_DISTINCT_MENTIONS, RehydrateInputError, rehydrateMentions, type RehydrationPatient } from "./rehydrate";

const NOW = new Date("2026-11-12T15:00:00Z");

const PEOPLE: Record<string, RehydrationPatient> = {
  "@RBBBBBBBB42": { name: "Marina Almeida", birthDate: new Date("1984-08-14") },
  "@RBBBBBBBB57": { name: "Mariana Costa", birthDate: new Date("1991-02-01") },
  "@RBBBBBBBBB7": { name: "Bento Rocha", birthDate: new Date("2026-04-20") },
  "@RBBBBBBBBB8": { name: "Sem Nascimento", birthDate: null },
  "@RBBBBBBBBB9": { name: "Nome com @RBBBBBBBB42 e $& dentro", birthDate: new Date("2000-01-01") },
};

function lookup() {
  const calls: string[] = [];
  return {
    calls,
    find: async (id: string) => {
      calls.push(id);
      return PEOPLE[id] ?? null;
    },
  };
}

const run = (text: string, find = lookup().find) => rehydrateMentions(text, find, { now: NOW });

test("a mention becomes the full name and the agent age", async () => {
  const out = await run("Paciente @RBBBBBBBB42 e @RBBBBBBBB57 amanhã.");
  assert.equal(out.texto, "Paciente Marina Almeida (42 anos) e Mariana Costa (35 anos) amanhã.");
  assert.equal(out.mencoes, 2);
  assert.deepEqual(out.nao_encontradas, []);
});

test("an infant keeps the completed months and a patient without birth date has no age", async () => {
  const out = await run("@RBBBBBBBBB7 / @RBBBBBBBBB8");
  assert.equal(out.texto, "Bento Rocha (6 meses) / Sem Nascimento");
});

test("punctuation, brackets, markdown and line ends around a mention are fine", async () => {
  const out = await run("(@RBBBBBBBB42), @RBBBBBBBB57. **@RBBBBBBBB42**\n- @RBBBBBBBB57;\n\"@RBBBBBBBB42\"");
  assert.equal(
    out.texto,
    "(Marina Almeida (42 anos)), Mariana Costa (35 anos). **Marina Almeida (42 anos)**\n- Mariana Costa (35 anos);\n\"Marina Almeida (42 anos)\"",
  );
});

test("a mention glued to letters or digits is left alone", async () => {
  for (const text of ["email@RBBBBBBBB42x", "a@RBBBBBBBB42", "x1@RBBBBBBBB42", "@RBBBBBBBB42abc", "@RBBBBBBBB42x", "@RBBBBBBB420x", "@RBBBBBBBB42_", "@RBBBBBBBB42ã", "@Rnome", "@R", "@R-1"]) {
    const out = await run(text);
    assert.equal(out.texto, text, text);
    assert.equal(out.mencoes, 0, text);
  }
});

test("only the exact form counts, and a record number is not a mention any more", async () => {
  for (const text of ["@P42", "@RBBBBBBBB4", "@RBBBBBBBB422", "@rbbbbbbbb42", "RBBBBBBBB42", "@ RBBBBBBBB42", "@RBBBBBBBB4O", "@RBBBBBBBB41"]) {
    const out = await run(text);
    assert.equal(out.texto, text, text);
    assert.equal(out.mencoes, 0, text);
  }
});

test("an unknown id is marked and listed once, and the rest still resolves", async () => {
  const out = await run("@RBBBBBBBB99 @RBBBBBBBB42 @RBBBBBBBB99");
  assert.equal(out.texto, "@RBBBBBBBB99 [não encontrado] Marina Almeida (42 anos) @RBBBBBBBB99 [não encontrado]");
  assert.equal(out.mencoes, 1);
  assert.deepEqual(out.nao_encontradas, ["@RBBBBBBBB99"]);
});

test("each patient is looked up once, however many times it is mentioned", async () => {
  const { calls, find } = lookup();
  await run("@RBBBBBBBB42 @RBBBBBBBB42 @RBBBBBBBB57 @RBBBBBBBB42 @RBBBBBBBB57", find);
  assert.deepEqual([...calls].sort(), ["@RBBBBBBBB42", "@RBBBBBBBB57"]);
});

test("the rest of the text is byte for byte the same, and a name is never expanded again", async () => {
  const text = "Relatório — ação\r\n\tOlá\u00A0mundo 😀 @RBBBBBBBBB9 fim $1 $& \\n";
  const out = await run(text);
  assert.equal(out.texto, "Relatório — ação\r\n\tOlá\u00A0mundo 😀 Nome com @RBBBBBBBB42 e $& dentro (26 anos) fim $1 $& \\n");
});

test("a text with no mention is returned as it came and nothing is looked up", async () => {
  const { calls, find } = lookup();
  const out = await run("Sem menções aqui.", find);
  assert.deepEqual([out.texto, out.mencoes, out.nao_encontradas, calls], ["Sem menções aqui.", 0, [], []]);
});

test("too many different patients in one text are refused", async () => {
  const many = Array.from({ length: MAX_DISTINCT_MENTIONS + 1 }, (_, index) => newAgentReference()).join(" ");
  await assert.rejects(run(many), RehydrateInputError);

  const atLimit = Array.from({ length: MAX_DISTINCT_MENTIONS }, (_, index) => newAgentReference()).join(" ");
  assert.equal((await run(atLimit)).nao_encontradas.length, MAX_DISTINCT_MENTIONS);
});

test("the codes not found come sorted and once each", async () => {
  const out = await run("@RBBBBBBBB99 @RBBBBBBBB33 @RBBBBBBBB88 @RBBBBBBBB33");
  assert.deepEqual(out.nao_encontradas, ["@RBBBBBBBB33", "@RBBBBBBBB88", "@RBBBBBBBB99"]);
});

test("a new code has the form the parser reads, and does not repeat", () => {
  const codes = Array.from({ length: 2000 }, () => newAgentReference());
  assert.ok(codes.every((code) => new RegExp(`^${AGENT_REFERENCE_PATTERN}$`).test(code)));
  assert.equal(new Set(codes).size, codes.length);
  assert.equal(newAgentReference(() => 0), "@R2222222222");
  assert.equal(newAgentReference((max) => max - 1), "@RZZZZZZZZZZ");
});
