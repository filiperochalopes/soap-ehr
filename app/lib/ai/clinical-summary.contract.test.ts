import assert from "node:assert/strict";
import test, { mock } from "node:test";

import { generateClinicalSummary } from "../clinical-summary.server";
import { installFakeNetwork } from "./test-harness";

/**
 * Contract of the IPS-like summary plugin: it asks the model for JSON, shows only what survives
 * normalization, and any failure of the model reads as "no summary", never as an error on the
 * clinical screen. No socket is opened and nothing is paid (scripted model).
 */
const patient = { birthDate: new Date("1984-08-14"), contactNames: ["Joana Prado"], gender: "female", name: "Marina Albuquerque" };
const notes = [
  { assessment: "HAS em melhora", encounteredAt: new Date("2026-09-12T12:00:00Z"), objective: "PA 138x88", plan: "Reforçar HbA1c", subjective: "Marina refere cefaleia melhor; a filha Joana acompanha." },
  { assessment: "HAS não controlada", encounteredAt: new Date("2026-10-14T12:00:00Z"), objective: "PA 150x95", plan: "Iniciar losartana", subjective: "Cefaleia" },
];

/** Runs the summary with the scripted model; always restores the network. */
async function summarize(replies: Parameters<typeof installFakeNetwork>[0]["replies"], run = notes) {
  const network = installFakeNetwork({ replies });
  const log = mock.method(console, "error", () => {}); // the plugin logs a failed summary; the test reads it from here
  try {
    const summary = await generateClinicalSummary({ patient, soapNotes: run });
    return { logged: log.mock.callCount(), network, summary };
  } finally {
    log.mock.restore();
    network.restore();
  }
}

test("a fenced JSON answer becomes the summary, trimmed and capped at 8 conditions", async () => {
  const conditions = Array.from({ length: 10 }, (_, index) => ({ context: `contexto ${index}`, name: `Problema ${index}` }));
  const answer = JSON.stringify({
    allergiesAndMedications: "  ",
    briefSummary: " Quadro longitudinal. ",
    conditions: [{ context: "sem nome", name: "" }, ...conditions],
    recentHistory: "Última consulta estável.",
  });

  const { summary } = await summarize([{ text: `Segue:\n\`\`\`json\n${answer}\n\`\`\`` }]);

  assert.equal(summary?.briefSummary, "Quadro longitudinal.");
  assert.equal(summary?.conditions.length, 8);
  assert.equal(summary?.conditions[0].name, "Problema 0"); // the entry without a name was dropped
  assert.equal(summary?.allergiesAndMedications, null);
  assert.equal(summary?.recentHistory, "Última consulta estável.");
});

test("the model receives the notes newest first, and the assessments that drive the problem list", async () => {
  const { network } = await summarize([{ text: JSON.stringify({ briefSummary: "ok", conditions: [] }) }]);

  assert.equal(network.anthropic.length, 1);
  const content = network.anthropic[0].messages[0].content;
  const text = typeof content === "string" ? content : (content as Array<{ text: string }>)[0].text;
  const payload = JSON.parse(text) as {
    assessments: Array<{ assessment: string; noteNumber: number }>;
    soapNotes: Array<{ assessment: string }>;
  };
  assert.deepEqual(payload.soapNotes.map((note) => note.assessment), ["HAS não controlada", "HAS em melhora"]);
  assert.deepEqual(payload.assessments.map((item) => item.noteNumber), [1, 2]);
  assert.match(JSON.stringify(network.anthropic[0].system), /IPS-like/);
  assert.equal(network.anthropic[0].max_tokens, 1600);
});

test("nothing that identifies the patient reaches the model: no name, no contact, no birth date", async () => {
  const { network } = await summarize([{ text: JSON.stringify({ briefSummary: "ok", conditions: [] }) }]);

  const sent = JSON.stringify(network.anthropic[0]);
  for (const identifying of ["Marina", "Albuquerque", "Joana", "Prado", "1984-08-14"]) {
    assert.ok(!sent.includes(identifying), `${identifying} was sent to the model`);
  }
  assert.match(sent, /female/); // what the summary needs is still there
  assert.match(sent, /cefaleia melhor/);
});

test("an answer without content, or that is not JSON, means no summary and no error", async () => {
  assert.equal((await summarize([{ text: JSON.stringify({ briefSummary: " ", conditions: [] }) }])).summary, null);
  const notJson = await summarize([{ text: "Não consegui resumir." }]);
  assert.equal(notJson.summary, null);
  assert.equal(notJson.logged, 1); // the failure is logged for the operator
});

test("a refusal from the model provider means no summary and no error", async () => {
  const refused = await summarize([{ status: 401 }]);
  assert.equal(refused.summary, null);
  assert.equal(refused.logged, 1);
});

test("nothing is sent when there is no note to summarize or no LLM_TOKEN", async () => {
  const empty = await summarize([], []);
  assert.equal(empty.summary, null);
  assert.equal(empty.network.anthropic.length, 0);

  const network = installFakeNetwork({ replies: [] });
  delete process.env.LLM_TOKEN;
  try {
    assert.equal(await generateClinicalSummary({ patient, soapNotes: notes }), null);
    assert.equal(network.anthropic.length, 0);
  } finally {
    network.restore();
  }
});
