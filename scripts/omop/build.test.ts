import assert from "node:assert/strict";
import test from "node:test";

import { SOAP_TEMPLATE_ID } from "../../app/lib/ehr/templates/soap";
import { EtlFailure } from "./failure";
import {
  assertPublishable,
  buildPublishable,
  planSnapshot,
  protectPlannedNotes,
  type PublishableSnapshot,
  type ReusableNote,
} from "./build";
import { fakeDetect, findSentinel, SENTINELS, syntheticSnapshot } from "./synthetic";

const SHIFTS = new Map([
  [1, -100],
  [3, 45],
]);
const N1 = "00000000-0000-4000-8000-000000000001";
const N3 = "00000000-0000-4000-8000-000000000003";

async function publishable(reusable = new Map<string, ReusableNote>(), failOn?: (key: string) => string | null) {
  const snapshot = syntheticSnapshot();
  const plan = planSnapshot(snapshot, reusable);
  const service = fakeDetect({ fail: failOn ? (item) => failOn(item.key) : undefined });
  const protection = await protectPlannedNotes(plan, service.detect);
  return { plan, protection, service, out: buildPublishable(plan, protection, SHIFTS, snapshot.snapshotAt) };
}

test("planning keeps canonical, non-draft, active patients with a birth date and counts the rest by reason", () => {
  const plan = planSnapshot(syntheticSnapshot(), new Map());
  assert.deepEqual(plan.persons.map((person) => person.id), [1, 3]);
  assert.deepEqual(plan.excluded, { draft: 1, emptyNotes: 1, inactive: 1, invalidVisits: 1, noBirthDate: 1, unreadableNotes: 1 });
  assert.deepEqual(plan.aliases, [
    { canonicalId: 1, sourceId: 1 },
    { canonicalId: 1, sourceId: 2 },
    { canonicalId: 3, sourceId: 3 },
  ]);
});

test("only fulfilled, valid appointments become visits; future, cancelled and inverted ones do not", () => {
  const plan = planSnapshot(syntheticSnapshot(), new Map());
  assert.deepEqual(plan.visits.map((visit) => visit.id), [101, 104]);
});

test("a note of a merged cadastro belongs to the surviving person and keeps its visit link", () => {
  const plan = planSnapshot(syntheticSnapshot(), new Map());
  const first = plan.notes.find((note) => note.sourceId === N1);
  assert.equal(first?.personId, 1);
  assert.equal(first?.appointmentId, 101);
  assert.deepEqual(first?.names.patientName, ["Marina Quintanilha", "Marina Q. Almeida"]);
  assert.deepEqual(first?.names.contactNames, ["Rosalvo Tibúrcio"]);
});

test("a note never links to a visit of another person", () => {
  const snapshot = syntheticSnapshot();
  snapshot.notes[0].appointmentId = 104; // Bento's visit, on Marina's note
  const first = planSnapshot(snapshot, new Map()).notes.find((note) => note.sourceId === N1);
  assert.equal(first?.appointmentId, null);
});

test("a merge cycle stops the run with a fixed code that names no patient", () => {
  const snapshot = syntheticSnapshot();
  snapshot.patients[0].mergedIntoPatientId = 2; // 1 -> 2 -> 1
  assert.throws(
    () => planSnapshot(snapshot, new Map()),
    (error: unknown) => error instanceof EtlFailure && error.code === "source_read" && error.message === "source_read",
  );
});

test("every section is sent once, under a key that is not a clinical id", async () => {
  const { service } = await publishable();
  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].length, 4 + 4 + 2 + 2);
  assert.ok(service.calls[0].every((item) => /^[0-9a-f-]{36}#\d+$/.test(item.key)));
});

test("nothing released contains a sentinel, an identifier or a real date", async () => {
  const { out } = await publishable();
  const everything = JSON.stringify({ ...out, aliases: undefined, snapshotAt: undefined });
  assert.equal(findSentinel(everything), undefined, "leaked");
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(out.notes.map((note) => note.text).join("\n")), "a date survived in a note text");
});

test("the note text keeps what is clinical and masks what identifies, with exact section offsets", async () => {
  const { out } = await publishable();
  const first = out.notes.find((note) => note.sourceId === N1);
  assert.ok(first);
  const [s, o, a, p] = first.sections.map((section) => first.text.slice(section.start, section.end));
  assert.equal(
    s,
    "[PACIENTE] veio com a filha [PESSOA]. Contato [REMOVIDO], CPF [REMOVIDO]. Retorno marcado para [DATA].\n\n## falso título\n\nSegue sem queixas 😀.",
  );
  assert.equal(o, "PA 130x85 mmHg, FC 76 bpm, peso 72,5 kg.");
  assert.equal(a, "Hipertensão em controle.");
  assert.equal(p, "Manter conduta. O genro [PESSOA] acompanha.");
  assert.deepEqual(first.sections.map((section) => section.type), ["S", "O", "A", "P"]);
  assert.equal(first.title, "SOAP");
});

test("narrative titles never reach the note and CRLF is kept inside a section", async () => {
  const { out } = await publishable();
  const narrative = out.notes.find((note) => note.sourceId === N3);
  assert.ok(narrative);
  assert.equal(narrative.title, "Narrativa");
  assert.equal(narrative.text, "[CONTATO] trouxe os exames.\r\nSem alterações em [DATA].\n\nSegunda seção.");
  assert.deepEqual(narrative.sections.map((section) => section.type), ["N", "N"]);
});

test("every date of a person moves by the same private shift and intervals survive", async () => {
  const { out } = await publishable();
  const visit = out.visits.find((entry) => entry.id === 101);
  assert.equal(visit?.startTimestamp, "2025-12-02 10:00:00.000"); // 2026-03-12 10:00 in UTC-3, minus 100 days
  assert.equal(visit?.endTimestamp, "2025-12-02 10:30:00.000");
  const bento = out.visits.find((entry) => entry.id === 104);
  assert.equal(bento?.startDate, "2026-06-16");
  assert.deepEqual(out.persons.map((person) => [person.id, person.birthYear]), [[1, 1984], [3, 2026]]);
});

test("a person gets no month, day or source identifier, and gender source values are an allow-list", async () => {
  const { out } = await publishable();
  for (const person of out.persons) {
    assert.deepEqual(Object.keys(person).sort(), ["birthYear", "genderConceptId", "genderSourceValue", "id"]);
    assert.ok(["female", "male", "other", "unknown"].includes(person.genderSourceValue));
  }
});

test("the observation period spans the person's published events only", async () => {
  const { out } = await publishable();
  const marina = out.periods.find((period) => period.personId === 1);
  assert.deepEqual(marina, { endDate: "2025-12-23", personId: 1, startDate: "2025-12-02" }); // notes of 03-12, 03-20 and 04-02, shifted -100
});

test("a missing shift stops publication instead of releasing a real date", async () => {
  const snapshot = syntheticSnapshot();
  const plan = planSnapshot(snapshot, new Map());
  const protection = await protectPlannedNotes(plan, fakeDetect().detect);
  assert.throws(
    () => buildPublishable(plan, protection, new Map([[1, -100]]), snapshot.snapshotAt),
    (error: unknown) => error instanceof EtlFailure && error.code === "publication_failed",
  );
});

test("a composition with one failed section is not published at all, and the others are", async () => {
  const { out, plan } = await publishable(new Map(), (key) => (key === `${N3}#1` ? "ner_busy" : null));
  assert.ok(!out.notes.some((note) => note.sourceId === N3));
  assert.equal(out.notes.length, plan.notes.length - 1);
  assert.deepEqual(out.coverage.blocked, { ner_busy: 1 });
  assert.equal(out.coverage.eligibleNotes, 4);
  assert.equal(out.coverage.publishedNotes, 3);
});

test("a whole-service failure publishes no new note and counts every one as blocked", async () => {
  const { out } = await publishable(new Map(), () => "ner_unavailable");
  assert.equal(out.notes.length, 0);
  assert.deepEqual(out.coverage.blocked, { ner_unavailable: 4 });
});

test("protected text is reused only when the hash is unchanged, and then the service is not called", async () => {
  const first = await publishable();
  const reusable = new Map<string, ReusableNote>(
    first.out.notes.map((note) => [note.sourceId, { hash: note.hash, note: { text: note.text, sections: note.sections } }]),
  );
  const again = await publishable(reusable);
  assert.equal(again.service.calls.length, 0);
  assert.equal(again.out.coverage.reusedNotes, 4);
  assert.deepEqual(again.out.notes.map((note) => note.text), first.out.notes.map((note) => note.text));

  const changed = syntheticSnapshot();
  changed.contacts.push({ name: "Rosalvo Novo Contato", patientId: 1 }); // a cadastro change invalidates Marina's notes only
  const plan = planSnapshot(changed, reusable);
  assert.equal(plan.notes.filter((note) => note.reuse).length, 1);
  assert.equal(plan.notes.find((note) => note.sourceId.endsWith("0004"))?.reuse != null, true);
});

test("a change of the source content invalidates the stored text of that note", () => {
  const first = planSnapshot(syntheticSnapshot(), new Map());
  const reusable = new Map<string, ReusableNote>(
    first.notes.map((note) => [note.sourceId, { hash: note.hash, note: { text: "x", sections: [] } }]),
  );
  const changed = syntheticSnapshot();
  changed.notes[0].contentHash = "0".repeat(64);
  const plan = planSnapshot(changed, reusable);
  assert.equal(plan.notes.find((note) => note.sourceId === N1)?.reuse, null);
  assert.equal(plan.notes.filter((note) => note.reuse).length, 3);
});

test("the legacy rendering fails the publication gate, without echoing its content", async () => {
  const { out, plan } = await publishable();
  const legacy: PublishableSnapshot = {
    ...out,
    notes: out.notes.map((note, index) =>
      index === 0 ? { ...note, text: "## SOAP note for Marina Quintanilha\n\n## Subjective\n\nMarina Quintanilha veio com Rosalvo." } : note,
    ),
  };
  assert.throws(
    () => assertPublishable(legacy, plan),
    (error: unknown) => error instanceof EtlFailure && error.code === "privacy_violation" && !/Marina|Rosalvo/.test(error.message),
  );
});

test("the gate passes the real output, also when a name word equals a placeholder word", async () => {
  const snapshot = syntheticSnapshot();
  snapshot.patients[0].name = "Marina Data";
  snapshot.contacts[0].name = "Rosalvo Pessoa";
  const plan = planSnapshot(snapshot, new Map());
  const protection = await protectPlannedNotes(plan, fakeDetect().detect);
  const out = buildPublishable(plan, protection, SHIFTS, snapshot.snapshotAt);
  assert.doesNotThrow(() => assertPublishable(out, plan));
});

test("renaming the patient invalidates the stored text of that person's notes", () => {
  const first = planSnapshot(syntheticSnapshot(), new Map());
  const reusable = new Map<string, ReusableNote>(
    first.notes.map((note) => [note.sourceId, { hash: note.hash, note: { text: "x", sections: [] } }]),
  );
  const renamed = syntheticSnapshot();
  renamed.patients[0].name = "Marina Quintanilha Nova";
  const plan = planSnapshot(renamed, reusable);
  assert.equal(plan.notes.filter((note) => note.reuse).length, 1, "only Bento's note keeps its text");
});

test("the birth year follows the shifted birth date across a year boundary", async () => {
  const snapshot = syntheticSnapshot();
  const plan = planSnapshot(snapshot, new Map());
  const protection = await protectPlannedNotes(plan, fakeDetect().detect);
  const out = buildPublishable(plan, protection, new Map([[1, 200], [3, -40]]), snapshot.snapshotAt);
  assert.deepEqual(out.persons.map((person) => [person.id, person.birthYear]), [[1, 1985], [3, 2026]]); // 1984-08-14 + 200 days; 2026-04-20 - 40 days
});

test("an unexpected gender value is released as 'other', never as the stored text", async () => {
  const snapshot = syntheticSnapshot();
  snapshot.patients[0].gender = "Mulher trans, nome social Fulana";
  snapshot.patients[2].gender = " MALE ";
  const plan = planSnapshot(snapshot, new Map());
  const out = buildPublishable(plan, await protectPlannedNotes(plan, fakeDetect().detect), SHIFTS, snapshot.snapshotAt);
  assert.deepEqual(out.persons.map((person) => person.genderSourceValue), ["other", "male"]);
  assert.ok(!JSON.stringify(out.persons).includes("Fulana"));
});

test("the observation period is the earliest and latest event whatever the order they come in", async () => {
  const snapshot = syntheticSnapshot();
  snapshot.notes[2].encounteredAt = new Date("2026-01-15T13:00:00Z"); // listed last, dated before the visit and the other notes
  const plan = planSnapshot(snapshot, new Map());
  const out = buildPublishable(plan, await protectPlannedNotes(plan, fakeDetect().detect), SHIFTS, snapshot.snapshotAt);
  assert.deepEqual(out.periods.find((period) => period.personId === 1), {
    endDate: "2025-12-10", // the note of 2026-03-20, shifted -100 days
    personId: 1,
    startDate: "2025-10-07", // the narrative note of 2026-01-15, shifted -100 days
  });
});

test("the template of a published note is a controlled code", async () => {
  const { out } = await publishable();
  assert.ok(out.notes.every((note) => note.templateCode.startsWith("soap-ehr.template.")));
  assert.equal(out.notes.find((note) => note.sourceId === N1)?.templateCode, SOAP_TEMPLATE_ID);
});

test("the sentinel sweep finds every leak in text and ignores digits that are random by construction", () => {
  for (const sentinel of SENTINELS) {
    assert.equal(findSentinel(JSON.stringify({ note_id: 1, note_text: `Contato ${sentinel}.` })), sentinel);
  }
  assert.equal(findSentinel('{"note_text":"[TELEFONE]-5678"}'), "5678", "a phone masked only in part");
  assert.equal(findSentinel('{"value":"119912345678"}'), "91234", "a phone without separators");
  const random = {
    at: "2026-12-24T10:00:00.567812+00:00",
    digest: `${"ab".repeat(30)}5678`,
    person_id: 1912345678,
    run_id: "b467fa2c-d6a4-4f7c-ab46-f5678cf0f210",
  };
  assert.equal(findSentinel(JSON.stringify(random)), undefined);
});
