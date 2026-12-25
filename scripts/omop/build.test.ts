import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
import { MEASUREMENT_CATALOG, MEASUREMENT_KINDS } from "../../app/lib/enrichment/catalog";
import { componentCode, UNIT_CONCEPTS } from "../../app/lib/enrichment/terminology";
import type { IdentifiedSnapshot } from "./snapshot";
import { addNote, fakeDetect, findSentinel, SENTINELS, syntheticSnapshot } from "./synthetic";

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
  assert.deepEqual(plan.excluded, { draft: 1, emptyNotes: 1, inactive: 1, invalidVisits: 1, noBirthDate: 1, unreadableEnrichments: 0, unreadableNotes: 1 });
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

async function measured(prepare: (snapshot: IdentifiedSnapshot) => void, failOn?: () => string) {
  const snapshot = syntheticSnapshot();
  snapshot.enrichments = [];
  prepare(snapshot);
  const plan = planSnapshot(snapshot, new Map());
  const out = buildPublishable(plan, await protectPlannedNotes(plan, fakeDetect({ fail: failOn }).detect), SHIFTS, snapshot.snapshotAt);
  return { out, plan, rows: out.measurements.flatMap((item) => item.values.map((value) => `${value.sourceValue}=${value.value}`)).sort() };
}
const review = (observationId: string, decision: string, revision = 1) => ({ decidedAt: new Date(revision), decision, observationId, revision });

test("a pressure is one event with two values; the review and the visit of the event go with it", async () => {
  const { out, rows } = await measured((snapshot) => {
    const [pressure] = addNote(snapshot, { appointmentId: 101, at: "2026-03-12T13:00:00Z", n: 50, objective: "PA 130x85", patientId: 2 }); // the merged cadastro
    snapshot.reviews.push(review(pressure!.id, "verified"));
  });
  assert.deepEqual(rows, ["blood_pressure.diastolic=85", "blood_pressure.systolic=130"]);
  const [event] = out.measurements;
  assert.deepEqual([event!.personId, event!.appointmentId, event!.reviewState, event!.origin], [1, 101, "verified", "text-extraction"]);
  assert.deepEqual([event!.date, event!.timestamp], ["2025-12-02", "2025-12-02 10:00:00.000"], "moved by the shift of the person, like the note");
  assert.deepEqual(event!.values.map((value) => [value.conceptId, value.unitConceptId]), [[3004249, 8876], [3012888, 8876]]);
  assert.deepEqual(out.coverage.measurements, { unverified: 0, verified: 1 });
});

test("rejecting the weight takes the calculation, not the height; unverified values are published", async () => {
  const objective = "peso 72 kg, altura 1,67 m";
  const before = await measured((snapshot) => void addNote(snapshot, { at: "2026-03-12T13:00:00Z", n: 50, objective, patientId: 1 }));
  assert.deepEqual(before.out.measurements.map((item) => [item.values[0]!.sourceValue, item.reviewState, item.origin]).sort(), [
    ["body_height", "unverified", "text-extraction"], ["body_mass_index", "unverified", "calculation"], ["body_weight", "unverified", "text-extraction"],
  ]);
  const bmi = before.out.measurements.find((item) => item.origin === "calculation")!;
  const inputs = before.out.measurements.filter((item) => item !== bmi).map((item) => item.sourceId);
  assert.deepEqual(bmi.dependencies.map((item) => item.observationId).sort(), inputs.sort(), "it falls with either of them");
  const after = await measured((snapshot) => {
    const list = addNote(snapshot, { at: "2026-03-12T13:00:00Z", n: 50, objective, patientId: 1 });
    const { id } = list.find((item) => item.kind === "body_weight")!;
    snapshot.reviews.push(review(id, "rejected", 2), review(id, "verified", 1));
  });
  assert.deepEqual(after.rows, ["body_height=167"]);
});

test("a dated result has a day, no hour and no visit; its copies are one event and widen the period", async () => {
  const lab = "Lab (20/11/2025) LDL 118";
  const { out, rows } = await measured((snapshot) => {
    addNote(snapshot, { appointmentId: 101, at: "2026-03-12T13:00:00Z", n: 50, objective: lab, patientId: 1 });
    addNote(snapshot, { at: "2026-03-20T13:00:00Z", n: 51, objective: lab, patientId: 1 });
  });
  assert.deepEqual(rows, ["ldl_cholesterol=118"]);
  const [event] = out.measurements;
  assert.deepEqual([event!.date, event!.timestamp, event!.appointmentId, event!.timeBasis], ["2025-08-12", null, null, "document-date"]);
  assert.equal(event!.dependencies.length, 2, "rejecting the copy withdraws it too");
  assert.deepEqual(event!.dependencies.map((item) => item.sourceVersionId === null), [false, true], "correcting the note of the copy does not");
  assert.equal(out.periods.find((period) => period.personId === 1)!.startDate, "2025-08-12");
});

test("a result verified in any of its copies is verified", async () => {
  const { out } = await measured((snapshot) => {
    const read = [50, 51].map((n) => addNote(snapshot, { at: `2026-03-${n - 30}T13:00:00Z`, n, objective: "Lab (20/11/2025) LDL 118", patientId: 1 })[0]!);
    snapshot.reviews.push(review(read[1]!.id, "verified"));
  });
  assert.deepEqual(out.measurements.map((item) => item.reviewState), ["verified"]);
});

test("measurements of excluded people, of corrected notes and of other visits are left out", async () => {
  const { out, plan, rows } = await measured((snapshot) => {
    addNote(snapshot, { at: "2026-05-04T13:30:00Z", n: 50, objective: "peso 50 kg", patientId: 4 }); // a draft
    addNote(snapshot, { appointmentId: 102, at: "2026-03-12T13:00:00Z", n: 51, objective: "peso 60 kg", patientId: 1 }); // that visit did not happen
    addNote(snapshot, { at: "2026-03-13T13:00:00Z", n: 52, objective: "peso 70 kg", patientId: 1 });
    snapshot.notes.at(-1)!.contentHash = "f".repeat(64);
    snapshot.enrichments.push({ content: { not: "an enrichment" }, id: "e0000000-0000-4000-8000-000000000099", sourcePatientId: 1 });
  });
  assert.deepEqual(rows, ["body_weight=60"]);
  assert.equal(out.measurements[0]!.appointmentId, null);
  assert.equal(plan.excluded.unreadableEnrichments, 1);
});

test("a note blocked by the name service still gives its numbers, which carry no text", async () => {
  const { out, rows } = await measured((snapshot) => void addNote(snapshot, { at: "2026-03-12T13:00:00Z", n: 50, objective: "peso 72 kg", patientId: 1 }), () => "ner_busy");
  assert.equal(out.notes.length, 0);
  assert.deepEqual(rows, ["body_weight=72"]);
  assert.doesNotMatch(JSON.stringify(out.measurements), /peso 72/);
});

test("a decision that cannot be read stops the load instead of passing for not reviewed", async () => {
  await assert.rejects(measured((snapshot) => void snapshot.reviews.push(review("x", "maybe"))), (error: unknown) => error instanceof EtlFailure && error.code === "source_read");
});

test("the installed vocabulary has every code the measurements use, as a standard concept", () => {
  const sql = readFileSync("omop/schema/bootstrap-vocabulary.sql", "utf8");
  const concepts = new Map([...sql.matchAll(/^ {2}\((\d+), '((?:[^']|'')*)', '([^']+)', '([^']+)', '[^']+', 'S', '([^']+)'/gm)].map((row) => [Number(row[1]), row.slice(2)]));
  const vocabulary = { "http://loinc.org": "LOINC", "http://snomed.info/sct": "SNOMED" };
  for (const kind of MEASUREMENT_KINDS) {
    for (const { component, unit } of MEASUREMENT_CATALOG[kind].values) {
      const { code, conceptId, display, system } = componentCode(kind, component);
      assert.deepEqual(concepts.get(conceptId), [display, "Measurement", vocabulary[system], code], kind);
      assert.equal(concepts.get(UNIT_CONCEPTS[unit])?.[1], "Unit", unit);
      const source = kind === "blood_pressure" ? `${kind}.${component}` : kind;
      assert.match(sql, new RegExp(`\\('${source.replace(".", "\\.")}', 0, 'soap-ehr', '.*', ${conceptId}, `), source);
    }
  }
});
