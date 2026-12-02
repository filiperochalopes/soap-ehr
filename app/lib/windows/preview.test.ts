import assert from "node:assert/strict";
import test from "node:test";

import { createPreviewStore, narrativePreviewParts, soapPreviewParts } from "./preview";

const TITLES = { assessment: "Avaliação", objective: "Objetivo", plan: "Plano", subjective: "Subjetivo" };

test("a SOAP preview has only the sections that have text, numbered as in the form", () => {
  const parts = soapPreviewParts({ assessment: "", objective: "PA 120x80", plan: "Retorno em 30 dias", subjective: "Cefaleia" }, TITLES);

  assert.deepEqual(parts, [
    { num: "01 / S", text: "Cefaleia", title: "Subjetivo" },
    { num: "02 / O", text: "PA 120x80", title: "Objetivo" },
    { num: "04 / P", text: "Retorno em 30 dias", title: "Plano" },
  ]);
});

test("a section with only spaces or line breaks is left out, and the text is trimmed at the ends only", () => {
  const parts = soapPreviewParts({ assessment: " \n\t ", objective: "  linha 1\n\nlinha 2  ", plan: "", subjective: "" }, TITLES);

  assert.deepEqual(parts, [{ num: "02 / O", text: "linha 1\n\nlinha 2", title: "Objetivo" }]);
});

test("the four sections keep the order S, O, A, P", () => {
  const parts = soapPreviewParts({ assessment: "a", objective: "o", plan: "p", subjective: "s" }, TITLES);

  assert.deepEqual(parts.map((part) => part.num), ["01 / S", "02 / O", "03 / A", "04 / P"]);
});

test("nothing written gives no parts", () => {
  assert.deepEqual(soapPreviewParts({ assessment: "", objective: "", plan: "", subjective: "" }, TITLES), []);
  assert.deepEqual(narrativePreviewParts({ body: "  ", title: "" }, { body: "Nota narrativa", title: "Título" }), []);
});

test("a narrative preview shows the optional title first and then the text", () => {
  assert.deepEqual(narrativePreviewParts({ body: "Falou com a mãe.", title: "Telefonema" }, { body: "Nota narrativa", title: "Título" }), [
    { num: "00 / T", text: "Telefonema", title: "Título" },
    { num: "01 / N", text: "Falou com a mãe.", title: "Nota narrativa" },
  ]);
  assert.deepEqual(narrativePreviewParts({ body: "Só o texto.", title: "  " }, { body: "Nota narrativa", title: "Título" }), [
    { num: "01 / N", text: "Só o texto.", title: "Nota narrativa" },
  ]);
});

test("the store starts empty, merges what each side publishes, and clears", () => {
  const store = createPreviewStore();
  assert.equal(store.get(), null);

  store.patch({ patientLabel: "Marina · 42 anos" });
  store.patch({ encounteredAt: "2026-12-01T10:00", kind: "soap", parts: [{ num: "01 / S", text: "x", title: "Subjetivo" }] });
  assert.deepEqual(store.get(), {
    encounteredAt: "2026-12-01T10:00",
    kind: "soap",
    parts: [{ num: "01 / S", text: "x", title: "Subjetivo" }],
    patientLabel: "Marina · 42 anos",
  });

  store.patch({ parts: [] });
  assert.equal(store.get()?.patientLabel, "Marina · 42 anos", "a patch keeps what it does not mention");

  store.clear();
  assert.equal(store.get(), null);
});

test("subscribers are told of every change, once each, and stop when they unsubscribe", () => {
  const store = createPreviewStore();
  let calls = 0;
  const unsubscribe = store.subscribe(() => (calls += 1));

  store.patch({ patientLabel: "A" });
  store.patch({ patientLabel: "B" });
  assert.equal(calls, 2);

  store.clear();
  assert.equal(calls, 3);

  unsubscribe();
  store.patch({ patientLabel: "C" });
  assert.equal(calls, 3);
});

test("publishing the same thing again changes nothing and tells no one", () => {
  const store = createPreviewStore();
  let calls = 0;
  store.subscribe(() => (calls += 1));

  store.patch({ patientLabel: "A", parts: [{ num: "01 / S", text: "x", title: "Subjetivo" }] });
  const first = store.get();
  store.patch({ patientLabel: "A", parts: [{ num: "01 / S", text: "x", title: "Subjetivo" }] });

  assert.equal(calls, 1);
  assert.equal(store.get(), first, "the same snapshot object, so a render is not triggered");

  store.clear();
  store.clear();
  assert.equal(calls, 2, "clearing an empty store is not a change");
});
