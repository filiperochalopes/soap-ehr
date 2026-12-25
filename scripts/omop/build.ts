/**
 * Turns the identified snapshot into the only thing the writer may receive: protected, de-identified output.
 * Pure apart from the injected `detect` (the NER client), so every rule is testable with synthetic data.
 */
import { createHash } from "node:crypto";

import { compositionSchema } from "../../app/lib/ehr/rm";
import { readEnrichmentComposition } from "../../app/lib/ehr/templates/enrichment.server";
import { measurementsInForce, type CurrentMeasurement, type StoredMeasurement } from "../../app/lib/enrichment/in-force";
import { deriveReviewState, type ReviewEvent } from "../../app/lib/enrichment/review";
import { componentCode, UNIT_CONCEPTS } from "../../app/lib/enrichment/terminology";
import { PrivacyFailure, type PrivacyFailureCode } from "../../app/lib/privacy/failure";
import { AUTHORIZED_NER_REVISIONS, type NerItem, type NerResult } from "../../app/lib/privacy/ner-client.server";
import { PRIVACY_POLICY_VERSION, PLACEHOLDER_PATTERN, protectClinicalText } from "../../app/lib/privacy/protect";
import type { RecordNames } from "../../app/lib/privacy/scrub";
import { normalizePatientName } from "../../app/lib/patient-name-match";
import { birthYearAfterShift, clinicWallTime } from "./dates";
import { EtlFailure } from "./failure";
import { assembleNote, noteSections, noteTitle, protectSections, type AssembledNote, type NoteSection } from "./note";
import type { IdentifiedSnapshot } from "./snapshot";
import { genderConceptId, resolveCanonicalPatientIds } from "./transform";

const NOTE_HASH_VERSION = "note-v1";

/** A previously published, already protected note that is still valid for the current policy and source. */
export type ReusableNote = { hash: string; note: AssembledNote };

export type PlannedNote = {
  appointmentId: number | null;
  encounteredAt: Date;
  hash: string;
  names: RecordNames;
  personId: number;
  /** Identified sections, present only when the note must go through protection again. */
  pending: NoteSection[] | null;
  reuse: AssembledNote | null;
  sourceId: string;
  templateId: string;
};

export type Plan = {
  aliases: Array<{ canonicalId: number; sourceId: number }>;
  excluded: {
    draft: number;
    emptyNotes: number;
    inactive: number;
    invalidVisits: number;
    noBirthDate: number;
    unreadableEnrichments: number;
    unreadableNotes: number;
  };
  /** In force, verified or not. `appointmentId`: the visit it was measured in, when that visit is published. */
  measurements: Array<{ appointmentId: number | null; item: CurrentMeasurement; personId: number }>;
  notes: PlannedNote[];
  persons: Array<{ birthDate: Date; gender: string; id: number }>;
  timeZone: string;
  unreadable: string[];
  visits: Array<{ end: Date; id: number; personId: number; start: Date }>;
};

function sha256(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** The measurements of every person, from the same rule as the charts and FHIR. Values only: no text goes through here. */
function planMeasurements(snapshot: IdentifiedSnapshot, personOf: (patientId: number) => number | null, visitOf: (noteId: string, personId: number) => number | null) {
  const hashes = new Map(snapshot.notes.map((note) => [note.id, note.contentHash])); // current versions only
  const events = new Map<string, ReviewEvent[]>();
  for (const { decidedAt, decision, observationId, revision } of snapshot.reviews) {
    if (decision !== "verified" && decision !== "rejected") {
      throw new EtlFailure("source_read"); // a decision we cannot read must not pass for "not reviewed"
    }
    events.set(observationId, [...(events.get(observationId) ?? []), { decidedAt, decision, revision }]);
  }
  const reviews = new Map([...events].map(([id, list]) => [id, deriveReviewState(list)]));
  const stored = new Map<number, StoredMeasurement[]>();
  let unreadable = 0;
  for (const enrichment of snapshot.enrichments) {
    const personId = personOf(enrichment.sourcePatientId);
    if (personId === null) {
      continue;
    }
    try {
      const read = readEnrichmentComposition(enrichment.content).map((measurement) => ({ compositionVersionId: enrichment.id, measurement }));
      stored.set(personId, [...(stored.get(personId) ?? []), ...read]);
    } catch {
      unreadable += 1;
    }
  }
  const measurements: Plan["measurements"] = [...stored].flatMap(([personId, list]) =>
    measurementsInForce(list, (item) => hashes.get(item.sourceVersionId) === item.sourceHash, reviews).map((item) => ({
      // a dated result was only written down in that visit
      appointmentId: item.timeBasis === "encounter" ? visitOf(item.sourceVersionId, personId) : null,
      item,
      personId,
    })),
  );
  return { measurements, unreadable };
}

/** Changing a cadastro name, the policy or the accepted service builds invalidates the stored protected text. */
function noteHash(contentHash: string, templateId: string, names: RecordNames) {
  const normalized = (list: readonly string[]) => [...new Set(list.map((name) => normalizePatientName(name)))].sort();
  const patientNames = typeof names.patientName === "string" ? [names.patientName] : [...(names.patientName ?? [])];
  return sha256([
    NOTE_HASH_VERSION,
    PRIVACY_POLICY_VERSION,
    [...AUTHORIZED_NER_REVISIONS].sort(),
    contentHash,
    templateId,
    normalized(patientNames),
    normalized(names.contactNames ?? []),
  ]);
}

export function planSnapshot(snapshot: IdentifiedSnapshot, reusable: ReadonlyMap<string, ReusableNote>): Plan {
  let canonicalIds: Map<number, number>;
  try {
    canonicalIds = resolveCanonicalPatientIds(snapshot.patients);
  } catch {
    throw new EtlFailure("source_read"); // a merge cycle or a dangling merge target; the message would name patients
  }
  const canonical = (patientId: number) => canonicalIds.get(patientId) ?? patientId;

  const excluded = { draft: 0, emptyNotes: 0, inactive: 0, invalidVisits: 0, noBirthDate: 0, unreadableEnrichments: 0, unreadableNotes: 0 };
  const persons: Plan["persons"] = [];
  for (const patient of snapshot.patients) {
    if (patient.mergedIntoPatientId != null) {
      continue;
    }
    if (patient.isDraft) {
      excluded.draft += 1;
    } else if (!patient.active) {
      excluded.inactive += 1;
    } else if (patient.birthDate == null) {
      excluded.noBirthDate += 1;
    } else {
      persons.push({ birthDate: patient.birthDate, gender: patient.gender, id: patient.id });
    }
  }
  const eligible = new Set(persons.map((person) => person.id));

  const namesByPerson = new Map<number, { patientName: string[]; contactNames: string[] }>();
  const namesOf = (personId: number) => {
    let names = namesByPerson.get(personId);
    if (!names) {
      names = { patientName: [], contactNames: [] };
      namesByPerson.set(personId, names);
    }
    return names;
  };
  for (const patient of snapshot.patients) {
    namesOf(canonical(patient.id)).patientName.push(patient.name);
  }
  for (const contact of snapshot.contacts) {
    namesOf(canonical(contact.patientId)).contactNames.push(contact.name);
  }

  const aliases = snapshot.patients.flatMap((patient) =>
    eligible.has(canonical(patient.id)) ? [{ canonicalId: canonical(patient.id), sourceId: patient.id }] : [],
  );

  const visits: Plan["visits"] = [];
  for (const appointment of snapshot.appointments) {
    const personId = canonical(appointment.patientId);
    if (appointment.status !== "fulfilled" || !eligible.has(personId)) {
      continue;
    }
    if (appointment.end < appointment.start) {
      excluded.invalidVisits += 1;
      continue;
    }
    visits.push({ end: appointment.end, id: appointment.id, personId, start: appointment.start });
  }
  const visitPerson = new Map(visits.map((visit) => [visit.id, visit.personId]));

  const notes: PlannedNote[] = [];
  const unreadable: string[] = [];
  for (const source of snapshot.notes) {
    const personId = canonical(source.sourcePatientId);
    if (!eligible.has(personId)) {
      continue;
    }
    const names = namesOf(personId);
    const hash = noteHash(source.contentHash, source.templateId, names);
    const previous = reusable.get(source.id);
    const base = {
      appointmentId: source.appointmentId != null && visitPerson.get(source.appointmentId) === personId ? source.appointmentId : null,
      encounteredAt: source.encounteredAt,
      hash,
      names,
      personId,
      sourceId: source.id,
      templateId: source.templateId,
    };
    if (previous && previous.hash === hash) {
      notes.push({ ...base, pending: null, reuse: previous.note });
      continue;
    }
    const parsed = compositionSchema.safeParse(source.content);
    if (!parsed.success) {
      excluded.unreadableNotes += 1;
      unreadable.push(source.id);
      continue;
    }
    const sections = noteSections(parsed.data, source.templateId);
    if (sections.length === 0) {
      excluded.emptyNotes += 1;
      continue;
    }
    notes.push({ ...base, pending: sections, reuse: null });
  }

  const appointments = new Map(snapshot.notes.map((note) => [note.id, note.appointmentId]));
  const { measurements, unreadable: unreadableEnrichments } = planMeasurements(
    snapshot,
    (patientId) => (eligible.has(canonical(patientId)) ? canonical(patientId) : null),
    (noteId, personId) => {
      const appointmentId = appointments.get(noteId) ?? null;
      return appointmentId !== null && visitPerson.get(appointmentId) === personId ? appointmentId : null;
    },
  );
  excluded.unreadableEnrichments = unreadableEnrichments;

  return { aliases, excluded, measurements, notes, persons, timeZone: snapshot.timeZone, unreadable, visits };
}

export type BlockedCounts = Partial<Record<PrivacyFailureCode, number>>;

export type ProtectionResult = {
  blocked: BlockedCounts;
  nerRevision: string | null;
  notes: Map<string, AssembledNote>;
};

/** Sends every pending section to the service once, then protects each composition as a whole or not at all. */
export async function protectPlannedNotes(
  plan: Plan,
  detect: (items: readonly NerItem[]) => Promise<NerResult>,
): Promise<ProtectionResult> {
  const items: NerItem[] = [];
  for (const note of plan.notes) {
    note.pending?.forEach((section, index) => items.push({ key: `${note.sourceId}#${index}`, text: section.text }));
  }
  const answered = items.length ? await detect(items) : { outcomes: new Map(), revision: null };

  const result: ProtectionResult = { blocked: {}, nerRevision: answered.revision, notes: new Map() };
  for (const note of plan.notes) {
    if (note.reuse) {
      result.notes.set(note.sourceId, note.reuse);
      continue;
    }
    const sections = note.pending ?? [];
    const outcomes = sections.map((_, index) => answered.outcomes.get(`${note.sourceId}#${index}`));
    const protectedNote = protectSections(
      sections,
      note.names,
      outcomes.map((outcome) => outcome ?? { ok: false as const, code: "incomplete_detection" as const }),
    );
    if (protectedNote.ok) {
      result.notes.set(note.sourceId, assembleNote(protectedNote.sections));
    } else {
      result.blocked[protectedNote.code] = (result.blocked[protectedNote.code] ?? 0) + 1;
    }
  }
  return result;
}

export type PublishableSnapshot = {
  aliases: Plan["aliases"];
  coverage: {
    blocked: BlockedCounts;
    eligibleNotes: number;
    excluded: Plan["excluded"];
    measurements: { unverified: number; verified: number };
    publishedNotes: number;
    reusedNotes: number;
  };
  /** One per event; a pressure has two values. */
  measurements: Array<{
    appointmentId: number | null;
    date: string;
    /** What withdraws it as soon as it changes: the readings it rests on and, except for mere copies, the note of each. */
    dependencies: Array<{ observationId: string; sourceVersionId: string | null }>;
    origin: CurrentMeasurement["origin"];
    personId: number;
    reviewState: CurrentMeasurement["reviewState"];
    sourceId: string;
    timeBasis: CurrentMeasurement["timeBasis"];
    /** Null when only the day is known. */
    timestamp: string | null;
    values: Array<{ component: string; conceptId: number; sourceValue: string; unit: string; unitConceptId: number; value: number }>;
  }>;
  nerRevision: string | null;
  notes: Array<{
    appointmentId: number | null;
    date: string;
    hash: string;
    personId: number;
    sections: AssembledNote["sections"];
    sourceId: string;
    templateCode: string;
    text: string;
    timestamp: string;
    title: string;
  }>;
  periods: Array<{ endDate: string; personId: number; startDate: string }>;
  persons: Array<{ birthYear: number; genderConceptId: number; genderSourceValue: string; id: number }>;
  policyVersion: string;
  snapshotAt: Date;
  visits: Array<{ endDate: string; endTimestamp: string; id: number; personId: number; startDate: string; startTimestamp: string }>;
};

const GENDER_SOURCE_VALUES = new Set(["female", "male", "other", "unknown"]);

export function buildPublishable(
  plan: Plan,
  protection: ProtectionResult,
  shifts: ReadonlyMap<number, number>,
  snapshotAt: Date,
): PublishableSnapshot {
  const shiftOf = (personId: number) => {
    const shift = shifts.get(personId);
    if (shift === undefined) {
      throw new EtlFailure("publication_failed"); // never publish a date that was not shifted
    }
    return shift;
  };

  const persons = plan.persons.map((person) => {
    const gender = person.gender.trim().toLowerCase();
    return {
      birthYear: birthYearAfterShift(person.birthDate, shiftOf(person.id)),
      genderConceptId: genderConceptId(person.gender),
      genderSourceValue: GENDER_SOURCE_VALUES.has(gender) ? gender : "other",
      id: person.id,
    };
  });

  const visits = plan.visits.map((visit) => {
    const start = clinicWallTime(visit.start, shiftOf(visit.personId), plan.timeZone);
    const end = clinicWallTime(visit.end, shiftOf(visit.personId), plan.timeZone);
    return {
      endDate: end.date,
      endTimestamp: end.timestamp,
      id: visit.id,
      personId: visit.personId,
      startDate: start.date,
      startTimestamp: start.timestamp,
    };
  });

  const notes: PublishableSnapshot["notes"] = [];
  for (const note of plan.notes) {
    const assembled = protection.notes.get(note.sourceId);
    if (!assembled) {
      continue;
    }
    const wall = clinicWallTime(note.encounteredAt, shiftOf(note.personId), plan.timeZone);
    notes.push({
      appointmentId: note.appointmentId,
      date: wall.date,
      hash: note.hash,
      personId: note.personId,
      sections: assembled.sections,
      sourceId: note.sourceId,
      templateCode: note.templateId,
      text: assembled.text,
      timestamp: wall.timestamp,
      title: noteTitle(note.templateId),
    });
  }

  const planned = new Map(plan.measurements.map(({ item }) => [item.id, item]));
  const measurements = plan.measurements.map(({ appointmentId, item, personId }): PublishableSnapshot["measurements"][number] => {
    const dated = item.timeBasis === "document-date";
    const wall = clinicWallTime(new Date(item.effectiveAt), shiftOf(personId), dated ? "UTC" : plan.timeZone);
    const readings = item.origin === "calculation" ? item.inputs.map((id) => planned.get(id)!) : [item];
    return {
      appointmentId,
      date: wall.date,
      dependencies: readings.flatMap((reading) => [
        { observationId: reading.id, sourceVersionId: reading.sourceVersionId },
        ...reading.copyIds.map((observationId) => ({ observationId, sourceVersionId: null })),
      ]),
      origin: item.origin,
      personId,
      reviewState: item.reviewState,
      sourceId: item.id,
      timeBasis: item.timeBasis,
      timestamp: dated ? null : wall.timestamp,
      values: item.values.map(({ component, unit, value }) => {
        const unitConceptId = (UNIT_CONCEPTS as Record<string, number>)[unit];
        if (!unitConceptId) {
          throw new EtlFailure("publication_failed"); // never a number without its unit
        }
        const sourceValue = item.values.length > 1 ? `${item.kind}.${component}` : item.kind;
        return { component, conceptId: componentCode(item.kind, component).conceptId, sourceValue, unit, unitConceptId, value };
      }),
    };
  });

  const spans = new Map<number, { end: string; start: string }>();
  const widen = (personId: number, startDate: string, endDate: string) => {
    const current = spans.get(personId);
    spans.set(personId, {
      end: current && current.end > endDate ? current.end : endDate,
      start: current && current.start < startDate ? current.start : startDate,
    });
  };
  for (const visit of visits) {
    widen(visit.personId, visit.startDate, visit.endDate);
  }
  for (const note of notes) {
    widen(note.personId, note.date, note.date);
  }
  for (const measurement of measurements) {
    widen(measurement.personId, measurement.date, measurement.date);
  }

  return {
    aliases: plan.aliases,
    coverage: {
      blocked: protection.blocked,
      eligibleNotes: plan.notes.length,
      excluded: plan.excluded,
      measurements: {
        unverified: measurements.filter((item) => item.reviewState === "unverified").length,
        verified: measurements.filter((item) => item.reviewState === "verified").length,
      },
      publishedNotes: notes.length,
      reusedNotes: plan.notes.filter((note) => note.reuse).length,
    },
    measurements,
    nerRevision: protection.nerRevision,
    notes,
    periods: [...spans.entries()].map(([personId, span]) => ({ endDate: span.end, personId, startDate: span.start })),
    persons,
    policyVersion: PRIVACY_POLICY_VERSION,
    snapshotAt,
    visits,
  };
}

/**
 * Last gate before anything is written: protecting an already protected text again, with the same record names and no
 * model detections, must change nothing. Any difference means a rule or a name survived into the output.
 */
export function assertPublishable(snapshot: PublishableSnapshot, plan: Plan) {
  const namesByNote = new Map(plan.notes.map((note) => [note.sourceId, note.names]));
  for (const note of snapshot.notes) {
    const names = namesByNote.get(note.sourceId);
    if (!names) {
      throw new EtlFailure("privacy_violation");
    }
    const probe = note.text.replace(PLACEHOLDER_PATTERN, (placeholder) => " ".repeat(placeholder.length)); // "[DATA]" must not match a name word "data"
    try {
      if (protectClinicalText(probe, { names, detections: { bertimbau: [], noharm: [] } }) !== probe) {
        throw new EtlFailure("privacy_violation");
      }
    } catch (error) {
      throw error instanceof PrivacyFailure ? new EtlFailure("privacy_violation") : error;
    }
  }
}
