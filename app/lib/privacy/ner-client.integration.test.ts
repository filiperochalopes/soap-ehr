/**
 * Real-service check: invented notes go through the real client, the real `ner/` image and the real policy.
 * Runs only when NER_SERVICE_URL points at a service (compose.dev.yml sets it for the app container); skipped otherwise.
 * Every text and name below is invented.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { createNerClientFromEnvironment } from "./ner-client.server";
import { protectClinicalText } from "./protect";

const enabled = Boolean(process.env.NER_SERVICE_URL?.trim());

const NOTES = {
  accompanied: "S: Veio com a filha Zoelma Idenor, que relata tosse há 3 dias.\nO: PA 130x85 mmHg, FC 76 bpm.",
  emoji: "😀 Paciente refere que o genro Vilmar Tadeu a trouxe.\r\nO: peso 72,5 kg.",
  clinicalOnly: "O: PA 120x80 mmHg, FC 70 bpm, SpO2 98%, peso 71 kg, altura 1,68 m. Manobra de Epley realizada.",
};

test("real service: invented companions are masked and clinical numbers survive", { skip: !enabled }, async () => {
  const client = createNerClientFromEnvironment();
  const keys = Object.keys(NOTES) as Array<keyof typeof NOTES>;
  const { revision, outcomes } = await client.detect(keys.map((key) => ({ key, text: NOTES[key] })));
  assert.equal(revision, "ef09d4a1c6d32337");

  const protectedText = Object.fromEntries(
    keys.map((key) => {
      const outcome = outcomes.get(key);
      assert.ok(outcome?.ok, `${key} must be answered`);
      return [key, protectClinicalText(NOTES[key], { detections: outcome.detections })];
    }),
  ) as Record<keyof typeof NOTES, string>;

  assert.ok(!/Zoelma|Idenor/.test(protectedText.accompanied));
  assert.ok(protectedText.accompanied.includes("PA 130x85 mmHg, FC 76 bpm"));
  assert.ok(!/Vilmar|Tadeu/.test(protectedText.emoji));
  assert.ok(protectedText.emoji.startsWith("😀 Paciente refere"));
  assert.ok(protectedText.emoji.includes("\r\nO: peso 72,5 kg."));
  for (const figure of ["PA 120x80 mmHg", "FC 70 bpm", "SpO2 98%", "peso 71 kg", "altura 1,68 m"]) {
    assert.ok(protectedText.clinicalOnly.includes(figure), figure);
  }
});

test("real service: a batch of several notes keeps each answer with its own text", { skip: !enabled }, async () => {
  const client = createNerClientFromEnvironment();
  const items = Array.from({ length: 40 }, (_, index) => ({
    key: `n${index}`,
    text: index % 2 ? "Filha Zoelma Idenor veio." : "PA 120x80 mmHg.",
  }));
  const { outcomes } = await client.detect(items);
  assert.equal(outcomes.size, 40);
  for (const item of items) {
    const outcome = outcomes.get(item.key);
    assert.ok(outcome?.ok);
    const found = outcome.detections.bertimbau.length + outcome.detections.noharm.length > 0;
    assert.equal(found, Number(item.key.slice(1)) % 2 === 1, item.key);
  }
});
