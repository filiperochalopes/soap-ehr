import assert from "node:assert/strict";
import test from "node:test";

import {
  ALL_SECTIONS_ON,
  filterHistory,
  revealSection,
  soapLetter,
  toggleSection,
  type HistoryNote,
} from "./history-filter";

const soap = (id: string, sections: Array<[string, string]>): HistoryNote => ({
  id,
  kind: "soap",
  sections: sections.map(([nodeId, text]) => ({ nodeId, text, title: nodeId })),
});
const narrative = (id: string, text = "texto livre"): HistoryNote => ({
  id,
  kind: "narrative",
  sections: [{ nodeId: "at0001", text, title: "Narrativa" }],
});

const FULL = soap("full", [
  ["at0001", "subj"],
  ["at0002", "obj"],
  ["at0003", "aval"],
  ["at0004", "plano"],
]);

test("each SOAP node maps to its letter, and nothing else maps", () => {
  assert.deepEqual(["at0001", "at0002", "at0003", "at0004"].map(soapLetter), ["S", "O", "A", "P"]);
  for (const other of ["at0005", "", "AT0001", "S", "constructor", "__proto__", "toString", "hasOwnProperty", undefined, null]) {
    assert.equal(soapLetter(other as string), null, String(other));
  }
});

test("with every toggle on, nothing is filtered out", () => {
  const notes = [FULL, narrative("n1")];
  assert.deepEqual(filterHistory(notes, ALL_SECTIONS_ON), notes);
});

test("only S and P: each SOAP note keeps just those sections, and narratives disappear", () => {
  const out = filterHistory([FULL, narrative("n1")], { S: true, O: false, A: false, P: true, narrative: false });
  assert.deepEqual(out.map((note) => note.id), ["full"]);
  assert.deepEqual(out[0].sections.map((section) => section.text), ["subj", "plano"]);
});

test("a SOAP note with none of the selected sections is dropped", () => {
  const onlyObjective = soap("only-o", [["at0002", "obj"]]);
  const out = filterHistory([FULL, onlyObjective], { S: true, O: false, A: false, P: false, narrative: false });
  assert.deepEqual(out.map((note) => note.id), ["full"]);
});

test("the plus toggle alone shows only narratives, with their sections whole", () => {
  const out = filterHistory([FULL, narrative("n1", "a"), narrative("n2", "b")], {
    S: false, O: false, A: false, P: false, narrative: true,
  });
  assert.deepEqual(out.map((note) => note.id), ["n1", "n2"]);
  assert.deepEqual(out.map((note) => note.sections[0].text), ["a", "b"]);
});

test("narratives are not affected by the S, O, A and P toggles", () => {
  const out = filterHistory([narrative("n1")], { S: false, O: false, A: false, P: false, narrative: true });
  assert.equal(out.length, 1);
  const hidden = filterHistory([narrative("n1")], { S: true, O: true, A: true, P: true, narrative: false });
  assert.deepEqual(hidden, []);
});

test("everything off shows nothing", () => {
  const none = { S: false, O: false, A: false, P: false, narrative: false };
  assert.deepEqual(filterHistory([FULL, narrative("n1")], none), []);
});

test("order is kept, the input is not changed, and a blank section is not a match", () => {
  const blank = soap("blank", [["at0001", "   "], ["at0004", "plano"]]);
  const notes = [narrative("n0"), FULL, blank];
  const snapshot = JSON.stringify(notes);
  const out = filterHistory(notes, { S: true, O: false, A: false, P: false, narrative: true });

  assert.deepEqual(out.map((note) => note.id), ["n0", "full"]); // "blank" has an empty S and no other selected section
  assert.equal(JSON.stringify(notes), snapshot);
});

test("toggling flips one key and leaves the others, without changing the original", () => {
  const next = toggleSection(ALL_SECTIONS_ON, "O");
  assert.deepEqual(next, { ...ALL_SECTIONS_ON, O: false });
  assert.deepEqual(ALL_SECTIONS_ON, { S: true, O: true, A: true, P: true, narrative: true });
  assert.deepEqual(toggleSection(next, "O"), ALL_SECTIONS_ON);
  assert.equal(toggleSection(ALL_SECTIONS_ON, "narrative").narrative, false);
});

test("a selected measurement reveals only its own section, in place, and nothing when it is closed", () => {
  const other = soap("other", [["at0002", "obj 2"]]);
  const notes = [other, FULL, narrative("n1")];
  const noObjective = { ...ALL_SECTIONS_ON, O: false, narrative: false };
  const target = { nodeId: "at0002", noteId: "full" };
  assert.deepEqual(
    revealSection(notes, noObjective, target).map((note) => [note.id, note.sections.map((section) => section.text)]),
    [["full", ["subj", "obj", "aval", "plano"]]],
  );
  const allOff = { S: false, O: false, A: false, P: false, narrative: false };
  assert.deepEqual(revealSection(notes, allOff, target).map((note) => note.sections.map((section) => section.text)), [["obj"]]);
  assert.deepEqual(revealSection(notes, noObjective, null), filterHistory(notes, noObjective));
  assert.deepEqual(revealSection(notes, ALL_SECTIONS_ON, target), notes);
});
