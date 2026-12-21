import assert from "node:assert/strict";
import test from "node:test";

import { buildNarrativeComposition, NARRATIVE_TEMPLATE_ID } from "../../app/lib/ehr/templates/narrative";
import { buildSoapComposition, SOAP_TEMPLATE_ID } from "../../app/lib/ehr/templates/soap";
import type { NerOutcome } from "../../app/lib/privacy/ner-client.server";
import { assembleNote, noteSections, noteTitle, protectSections } from "./note";
import { sectionsCoverText } from "./publish";

const NO_DETECTIONS: NerOutcome = { ok: true, detections: { bertimbau: [], noharm: [] } };

function soap(parts: { subjective?: string; objective?: string; assessment?: string; plan?: string }) {
  return buildSoapComposition({
    assessment: parts.assessment ?? "",
    authorId: 10,
    authorName: "Dr Synthetic",
    encounteredAt: new Date("2026-01-01T10:00:00Z"),
    objective: parts.objective ?? "",
    patientName: "Synthetic Patient",
    plan: parts.plan ?? "",
    subjective: parts.subjective ?? "",
  });
}

test("SOAP sections are typed S, O, A, P by their node, in the template's order", () => {
  const sections = noteSections(
    soap({ subjective: "queixa", objective: "exame", assessment: "hipotese", plan: "conduta" }),
    SOAP_TEMPLATE_ID,
  );
  assert.deepEqual(
    sections.map((section) => [section.type, section.text]),
    [["S", "queixa"], ["O", "exame"], ["A", "hipotese"], ["P", "conduta"]],
  );
});

test("blank sections are dropped and the free titles never reach the note", () => {
  const sections = noteSections(soap({ subjective: "só isto", objective: "  \n " }), SOAP_TEMPLATE_ID);
  assert.deepEqual(sections, [{ type: "S", text: "só isto" }]);
});

test("narrative sections are typed N whatever their node id, so they never pass for SOAP", () => {
  const content = buildNarrativeComposition({
    authorId: 10,
    authorName: "Dr Synthetic",
    encounteredAt: new Date("2026-01-01T10:00:00Z"),
    patientName: "Synthetic Patient",
    sections: [
      { title: "Retorno do paciente Fulano 12/03", text: "primeiro" },
      { title: "", text: "segundo" },
    ],
    title: "Nota",
  });
  const sections = noteSections(content, NARRATIVE_TEMPLATE_ID);
  assert.deepEqual(sections, [{ type: "N", text: "primeiro" }, { type: "N", text: "segundo" }]);
  assert.ok(!JSON.stringify(sections).includes("Fulano"));
});

test("the note title is a controlled label from the template, never the stored title", () => {
  assert.equal(noteTitle(SOAP_TEMPLATE_ID), "SOAP");
  assert.equal(noteTitle(NARRATIVE_TEMPLATE_ID), "Narrativa");
  assert.equal(noteTitle("any.other.template"), "Narrativa");
});

test("protecting a composition masks each section against the same record names", () => {
  const sections = [
    { type: "S" as const, text: "Marina Almeida veio com a filha Zoelma." },
    { type: "O" as const, text: "PA 120x80 mmHg em 12/03/2026." },
  ];
  const start = sections[0].text.indexOf("Zoelma");
  const result = protectSections(sections, { patientName: "Marina Almeida" }, [
    { ok: true, detections: { bertimbau: [{ start, end: start + 6 }], noharm: [] } },
    NO_DETECTIONS,
  ]);
  assert.deepEqual(result, {
    ok: true,
    sections: [
      { type: "S", text: "[PACIENTE] veio com a filha [PESSOA]." },
      { type: "O", text: "PA 120x80 mmHg em [DATA]." },
    ],
  });
});

test("one section without a usable answer blocks the whole composition and says why with a fixed code", () => {
  const sections = [
    { type: "S" as const, text: "texto um" },
    { type: "O" as const, text: "texto dois" },
  ];
  const result = protectSections(sections, {}, [NO_DETECTIONS, { ok: false, code: "ner_busy" }]);
  assert.deepEqual(result, { ok: false, code: "ner_busy" });
});

test("a malformed answer that slipped through is a blocked composition, not a partial note", () => {
  const sections = [{ type: "S" as const, text: "texto" }];
  const result = protectSections(sections, {}, [{ ok: true, detections: { bertimbau: [{ start: 3, end: 99 }], noharm: [] } }]);
  assert.deepEqual(result, { ok: false, code: "invalid_span" });
});

test("assembling keeps each section's text exactly and records UTF-16 offsets into the final text", () => {
  const sections = [
    { type: "S" as const, text: "😀 linha um\n\n## falso título\n\nlinha dois" }, // blank lines and a heading written by the patient
    { type: "O" as const, text: "PA 120x80" },
    { type: "P" as const, text: "retorno em [DATA]" },
  ];
  const note = assembleNote(sections);
  assert.equal(note.sections.length, 3);
  note.sections.forEach((entry, index) => {
    assert.equal(entry.ordinal, index + 1);
    assert.equal(note.text.slice(entry.start, entry.end), sections[index].text);
    assert.equal(entry.type, sections[index].type);
  });
  assert.deepEqual(note.sections.map((entry) => entry.type), ["S", "O", "P"]);
  assert.equal(note.text, sections.map((section) => section.text).join("\n\n"));
});

test("an empty composition assembles to an empty note with no sections", () => {
  assert.deepEqual(assembleNote([]), { text: "", sections: [] });
});

test("sections cover a text only when they are in order, one blank line apart, from the first to the last character", () => {
  const text = "um\n\ndois\n\ntrês";
  const good = [{ start: 0, end: 2 }, { start: 4, end: 8 }, { start: 10, end: 14 }];
  assert.equal(sectionsCoverText(text, good), true);
  assert.equal(sectionsCoverText("", []), true);
  assert.equal(sectionsCoverText("algo", []), false, "text with no section is not covered");
  assert.equal(sectionsCoverText(text, [{ start: 0, end: 2 }, { start: 5, end: 8 }, { start: 10, end: 14 }]), false, "a gap that is not a blank line");
  assert.equal(sectionsCoverText(text, [{ start: 0, end: 2 }, { start: 4, end: 8 }]), false, "text left over at the end");
  assert.equal(sectionsCoverText(text, [{ start: 1, end: 2 }, { start: 4, end: 8 }, { start: 10, end: 14 }]), false, "does not start at zero");
  assert.equal(sectionsCoverText(text, [{ start: 0, end: 2 }, { start: 4, end: 4 }, { start: 10, end: 14 }]), false, "an empty section");
  assert.equal(sectionsCoverText(text, [{ start: 0, end: 2 }, { start: 4, end: 8 }, { start: 10, end: 99 }]), false, "past the end of the text");
});
