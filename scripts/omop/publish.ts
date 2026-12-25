/**
 * Everything that talks to the `omop` and `soap_ehr_etl` schemas. It receives a `PublishableSnapshot` (protected output
 * only) and never an identified object. Errors are thrown as `EtlFailure` codes; no SQL, parameter or text leaves here.
 */
import { createHash, randomInt } from "node:crypto";

import type { Client } from "pg";

import { randomShiftDays } from "./dates";
import { EtlFailure } from "./failure";
import type { PublishableSnapshot, ReusableNote } from "./build";
import { OMOP_CONCEPT } from "./transform";

const LOCK_KEY = 7_040_001; // one executor per database
const MAX_ID = 2 ** 31 - 1;
const ID_ATTEMPTS = 25;

type SourceTable = "Appointment" | "CompositionVersion" | "Observation" | "Patient";
type TargetTable = "measurement" | "measurement_group" | "note" | "person" | "visit_occurrence";
const MANAGED: Array<[SourceTable, TargetTable]> = [
  ["Patient", "person"],
  ["Appointment", "visit_occurrence"],
  ["CompositionVersion", "note"],
  ["Observation", "measurement_group"], // the event: a pressure is one
  ["Observation", "measurement"], // each of its values
];

function sha256(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function acquireLock(client: Client) {
  const result = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [LOCK_KEY]);
  if (!result.rows[0].locked) {
    throw new EtlFailure("already_running");
  }
}

export async function releaseLock(client: Client) {
  await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
}

/** Opaque, random, unique per target table; independent of the source id and of the order things were created. */
async function allocateId(client: Client, source: SourceTable, sourceId: string, target: TargetTable, hash: string) {
  const existing = await client.query<{ target_id: number }>(
    `SELECT target_id FROM soap_ehr_etl.source_key_map
      WHERE source_table = $1 AND source_id = $2 AND target_table = $3`,
    [source, sourceId, target],
  );
  if (existing.rowCount) {
    await client.query(
      `UPDATE soap_ehr_etl.source_key_map SET source_hash = $4, transformed_at = now()
        WHERE source_table = $1 AND source_id = $2 AND target_table = $3`,
      [source, sourceId, target, hash],
    );
    return existing.rows[0].target_id;
  }
  for (let attempt = 0; attempt < ID_ATTEMPTS; attempt += 1) {
    const candidate = randomInt(1, MAX_ID);
    const inserted = await client.query<{ target_id: number }>(
      `INSERT INTO soap_ehr_etl.source_key_map (source_table, source_id, target_table, target_id, source_hash)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (target_table, target_id) DO NOTHING
       RETURNING target_id`,
      [source, sourceId, target, candidate, hash],
    );
    if (inserted.rowCount) {
      return candidate;
    }
  }
  throw new EtlFailure("publication_failed");
}

/** The private per-person shifts. With `persist` false (a dry run) missing ones are drawn but never stored. */
export async function loadShifts(client: Client, personIds: readonly number[], persist: boolean) {
  const shifts = new Map<number, number>();
  const read = async () => {
    const found = await client.query<{ shift_days: number; source_patient_id: number }>(
      "SELECT source_patient_id, shift_days FROM soap_ehr_etl.person_date_shift WHERE source_patient_id = ANY($1::int[])",
      [personIds],
    );
    for (const row of found.rows) {
      shifts.set(row.source_patient_id, row.shift_days);
    }
  };
  await read();
  const missing = personIds.filter((id) => !shifts.has(id));
  if (!persist) {
    for (const id of missing) {
      shifts.set(id, randomShiftDays());
    }
    return shifts;
  }
  for (const id of missing) {
    await client.query(
      `INSERT INTO soap_ehr_etl.person_date_shift (source_patient_id, shift_days) VALUES ($1, $2)
       ON CONFLICT (source_patient_id) DO NOTHING`,
      [id, randomShiftDays()],
    );
  }
  if (missing.length) {
    await read();
  }
  return shifts;
}

/** True when the sections cover the text exactly: in order, separated by one blank line, nothing left over. */
export function sectionsCoverText(text: string, sections: ReadonlyArray<{ start: number; end: number }>) {
  if (sections.length === 0) {
    return text === "";
  }
  let cursor = 0;
  for (const [index, section] of sections.entries()) {
    if (index > 0 && text.slice(cursor, section.start) !== "\n\n") {
      return false;
    }
    if (index === 0 && section.start !== 0) {
      return false;
    }
    if (section.end <= section.start || section.end > text.length) {
      return false;
    }
    cursor = section.end;
  }
  return cursor === text.length;
}

/** Protected notes of the published generation, to be reused when nothing that shapes them changed. */
export async function readReusable(client: Client): Promise<Map<string, ReusableNote>> {
  const rows = await client.query<{
    end_utf16: number | null;
    note_text: string;
    section_ordinal: number | null;
    section_type: "A" | "N" | "O" | "P" | "S" | null;
    source_hash: string;
    source_id: string;
    start_utf16: number | null;
  }>(`
    SELECT map.source_id, map.source_hash, note.note_text,
           section.section_ordinal, section.section_type, section.start_utf16, section.end_utf16
      FROM soap_ehr_etl.source_key_map map
      JOIN omop.note note ON note.note_id = map.target_id
      LEFT JOIN omop.x_note_section section ON section.note_id = note.note_id
     WHERE map.source_table = 'CompositionVersion' AND map.target_table = 'note'
     ORDER BY map.source_id, section.section_ordinal
  `);
  const byNote = new Map<string, ReusableNote>();
  for (const row of rows.rows) {
    let entry = byNote.get(row.source_id);
    if (!entry) {
      entry = { hash: row.source_hash, note: { sections: [], text: row.note_text } };
      byNote.set(row.source_id, entry);
    }
    if (row.section_ordinal != null && row.section_type && row.start_utf16 != null && row.end_utf16 != null) {
      entry.note.sections.push({ end: row.end_utf16, ordinal: row.section_ordinal, start: row.start_utf16, type: row.section_type });
    }
  }
  for (const [sourceId, entry] of byNote) {
    // a legacy note (no sections) or a damaged one is never reused: it is rebuilt from the source
    if (entry.note.sections.length === 0 || !sectionsCoverText(entry.note.text, entry.note.sections)) {
      byNote.delete(sourceId);
    }
  }
  return byNote;
}

export type TargetCounts = { measurements: number; notes: number; observationPeriods: number; persons: number; providers: number; sections: number; visits: number };

export async function targetCounts(client: Client): Promise<TargetCounts> {
  const result = await client.query<Record<keyof TargetCounts, string>>(`
    SELECT
      (SELECT count(*) FROM omop.person)::text AS persons,
      (SELECT count(*) FROM omop.provider)::text AS providers,
      (SELECT count(*) FROM omop.visit_occurrence)::text AS visits,
      (SELECT count(*) FROM omop.note)::text AS notes,
      (SELECT count(*) FROM omop.measurement)::text AS measurements,
      (SELECT count(*) FROM omop.x_note_section)::text AS sections,
      (SELECT count(*) FROM omop.observation_period)::text AS "observationPeriods"
  `);
  const row = result.rows[0];
  return {
    measurements: Number(row.measurements),
    notes: Number(row.notes),
    observationPeriods: Number(row.observationPeriods),
    persons: Number(row.persons),
    providers: Number(row.providers),
    sections: Number(row.sections),
    visits: Number(row.visits),
  };
}

export function expectedCounts(snapshot: PublishableSnapshot): TargetCounts {
  return {
    measurements: snapshot.measurements.reduce((sum, item) => sum + item.values.length, 0),
    notes: snapshot.notes.length,
    observationPeriods: snapshot.periods.length,
    persons: snapshot.persons.length,
    providers: 0,
    sections: snapshot.notes.reduce((sum, note) => sum + note.sections.length, 0),
    visits: snapshot.visits.length,
  };
}

const valueKey = (sourceId: string, component: string) => `${sourceId}#${component}`;
const byKey = (a: readonly unknown[], b: readonly unknown[]) => (String(a[0]) < String(b[0]) ? -1 : 1);

/** Same digest from the snapshot that was meant to be published and from what the database actually holds. */
export function snapshotDigest(snapshot: PublishableSnapshot) {
  return sha256({
    measurements: snapshot.measurements
      .flatMap((item) =>
        item.values.map((value) => [
          valueKey(item.sourceId, value.component), item.sourceId, item.personId, item.appointmentId, item.date, item.timestamp, item.origin === "calculation" ? OMOP_CONCEPT.calculatedType : OMOP_CONCEPT.extractedType,
          value.conceptId, value.sourceValue, value.value, value.unitConceptId, value.unit, value.component, item.origin, item.reviewState, item.timeBasis,
        ]),
      )
      .sort(byKey),
    notes: snapshot.notes
      .map((note) => [note.sourceId, note.personId, note.appointmentId, note.date, note.timestamp, note.title, note.templateCode, note.text, note.sections.map((s) => [s.ordinal, s.type, s.start, s.end])])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    periods: snapshot.periods.map((p) => [p.personId, p.startDate, p.endDate]).sort((a, b) => Number(a[0]) - Number(b[0])),
    persons: snapshot.persons.map((p) => [p.id, p.birthYear, p.genderConceptId, p.genderSourceValue]).sort((a, b) => Number(a[0]) - Number(b[0])),
    visits: snapshot.visits.map((v) => [v.id, v.personId, v.startTimestamp, v.endTimestamp]).sort((a, b) => Number(a[0]) - Number(b[0])),
  });
}

export async function databaseDigest(client: Client) {
  const persons = await client.query<{ birth: number; concept: number; gender: string; source: string }>(`
    SELECT map.source_id AS source, person.year_of_birth AS birth, person.gender_concept_id AS concept, person.gender_source_value AS gender
      FROM omop.person person
      JOIN soap_ehr_etl.source_key_map map ON map.target_table = 'person' AND map.target_id = person.person_id
  `);
  const visits = await client.query<{ end: string; person: string; source: string; start: string }>(`
    SELECT map.source_id AS source, pmap.source_id AS person,
           to_char(visit.visit_start_datetime, 'YYYY-MM-DD HH24:MI:SS.MS') AS start,
           to_char(visit.visit_end_datetime, 'YYYY-MM-DD HH24:MI:SS.MS') AS "end"
      FROM omop.visit_occurrence visit
      JOIN soap_ehr_etl.source_key_map map ON map.target_table = 'visit_occurrence' AND map.target_id = visit.visit_occurrence_id
      JOIN soap_ehr_etl.source_key_map pmap ON pmap.target_table = 'person' AND pmap.target_id = visit.person_id
  `);
  const periods = await client.query<{ end: string; person: string; start: string }>(`
    SELECT pmap.source_id AS person,
           to_char(period.observation_period_start_date, 'YYYY-MM-DD') AS start,
           to_char(period.observation_period_end_date, 'YYYY-MM-DD') AS "end"
      FROM omop.observation_period period
      JOIN soap_ehr_etl.source_key_map pmap ON pmap.target_table = 'person' AND pmap.target_id = period.person_id
  `);
  const notes = await client.query<{
    date: string; person: string; source: string; source_value: string; text: string; timestamp: string; title: string; visit: string | null;
  }>(`
    SELECT map.source_id AS source, pmap.source_id AS person, vmap.source_id AS visit,
           to_char(note.note_date, 'YYYY-MM-DD') AS date,
           to_char(note.note_datetime, 'YYYY-MM-DD HH24:MI:SS.MS') AS timestamp,
           note.note_title AS title, note.note_source_value AS source_value, note.note_text AS text
      FROM omop.note note
      JOIN soap_ehr_etl.source_key_map map ON map.target_table = 'note' AND map.target_id = note.note_id
      JOIN soap_ehr_etl.source_key_map pmap ON pmap.target_table = 'person' AND pmap.target_id = note.person_id
      LEFT JOIN soap_ehr_etl.source_key_map vmap ON vmap.target_table = 'visit_occurrence' AND vmap.target_id = note.visit_occurrence_id
  `);
  const sections = await client.query<{ end: number; ordinal: number; source: string; start: number; type: string }>(`
    SELECT map.source_id AS source, section.section_ordinal AS ordinal, section.section_type AS type,
           section.start_utf16 AS start, section.end_utf16 AS "end"
      FROM omop.x_note_section section
      JOIN soap_ehr_etl.source_key_map map ON map.target_table = 'note' AND map.target_id = section.note_id
     ORDER BY map.source_id, section.section_ordinal
  `);
  const sectionsOf = new Map<string, Array<[number, string, number, number]>>();
  for (const row of sections.rows) {
    const list = sectionsOf.get(row.source) ?? [];
    list.push([row.ordinal, row.type, row.start, row.end]);
    sectionsOf.set(row.source, list);
  }
  const numeric = (value: string) => Number(value);
  const measurements = await client.query<Record<string, number | string | null>>(`
    SELECT map.source_id AS source, gmap.source_id AS event, pmap.source_id AS person, vmap.source_id AS visit,
           to_char(m.measurement_date, 'YYYY-MM-DD') AS date, to_char(m.measurement_datetime, 'YYYY-MM-DD HH24:MI:SS.MS') AS timestamp,
           m.measurement_type_concept_id AS type, m.measurement_concept_id AS concept, m.measurement_source_value AS source_value,
           m.value_as_number AS value, m.unit_concept_id AS unit_concept, m.unit_source_value AS unit,
           meta.component, meta.origin, meta.review_state, meta.time_basis
      FROM omop.measurement m
      LEFT JOIN omop.x_measurement_meta meta ON meta.measurement_id = m.measurement_id
      LEFT JOIN soap_ehr_etl.source_key_map map ON map.target_table = 'measurement' AND map.target_id = m.measurement_id
      LEFT JOIN soap_ehr_etl.source_key_map gmap ON gmap.target_table = 'measurement_group' AND gmap.target_id = meta.group_ref
      LEFT JOIN soap_ehr_etl.source_key_map pmap ON pmap.target_table = 'person' AND pmap.target_id = m.person_id
      LEFT JOIN soap_ehr_etl.source_key_map vmap ON vmap.target_table = 'visit_occurrence' AND vmap.target_id = m.visit_occurrence_id
  `);
  return sha256({
    measurements: measurements.rows
      .map((row) => [
        row.source, row.event, Number(row.person), row.visit === null ? null : Number(row.visit), row.date, row.timestamp, row.type,
        row.concept, row.source_value, Number(row.value), row.unit_concept, row.unit, row.component, row.origin, row.review_state, row.time_basis,
      ])
      .sort(byKey),
    notes: notes.rows
      .map((row) => [row.source, numeric(row.person), row.visit == null ? null : numeric(row.visit), row.date, row.timestamp, row.title, row.source_value, row.text, sectionsOf.get(row.source) ?? []])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    periods: periods.rows.map((row) => [numeric(row.person), row.start, row.end]).sort((a, b) => Number(a[0]) - Number(b[0])),
    persons: persons.rows.map((row) => [numeric(row.source), row.birth, row.concept, row.gender]).sort((a, b) => Number(a[0]) - Number(b[0])),
    visits: visits.rows.map((row) => [numeric(row.source), numeric(row.person), row.start, row.end]).sort((a, b) => Number(a[0]) - Number(b[0])),
  });
}

const CHECK_LABELS: Record<keyof TargetCounts, string> = {
  measurements: "MEASUREMENTS",
  notes: "NOTES",
  observationPeriods: "OBSERVATION_PERIODS",
  persons: "PERSONS",
  providers: "PROVIDERS",
  sections: "NOTE_SECTIONS",
  visits: "VISITS",
};

/** Structural checks on what the transaction just wrote. Every failure is the same fixed code. */
async function verifyWritten(client: Client, snapshot: PublishableSnapshot) {
  const actual = await targetCounts(client);
  const expected = expectedCounts(snapshot);
  const checks: Array<{ actual: number | string; expected: number | string; name: string }> = (
    Object.keys(expected) as Array<keyof TargetCounts>
  ).map((name) => ({ actual: actual[name], expected: expected[name], name: CHECK_LABELS[name] }));

  const orphans = await client.query<{ count: string }>(`
    SELECT (
      (SELECT count(*) FROM omop.visit_occurrence v LEFT JOIN omop.person p ON p.person_id = v.person_id WHERE p.person_id IS NULL) +
      (SELECT count(*) FROM omop.note n LEFT JOIN omop.person p ON p.person_id = n.person_id WHERE p.person_id IS NULL) +
      (SELECT count(*) FROM omop.note n LEFT JOIN omop.visit_occurrence v ON v.visit_occurrence_id = n.visit_occurrence_id
        WHERE n.visit_occurrence_id IS NOT NULL AND v.visit_occurrence_id IS NULL) +
      (SELECT count(*) FROM omop.measurement m LEFT JOIN omop.person p ON p.person_id = m.person_id WHERE p.person_id IS NULL) +
      (SELECT count(*) FROM omop.observation_period o LEFT JOIN omop.person p ON p.person_id = o.person_id WHERE p.person_id IS NULL)
    )::text AS count
  `);
  checks.push({ actual: Number(orphans.rows[0].count), expected: 0, name: "ORPHAN_LINKS" });

  const identifying = await client.query<{ count: string }>(`
    SELECT (
      (SELECT count(*) FROM omop.person WHERE person_source_value IS NOT NULL OR month_of_birth IS NOT NULL
         OR day_of_birth IS NOT NULL OR birth_datetime IS NOT NULL) +
      (SELECT count(*) FROM omop.visit_occurrence WHERE visit_source_value IS NOT NULL OR provider_id IS NOT NULL) +
      (SELECT count(*) FROM omop.measurement WHERE provider_id IS NOT NULL OR value_source_value IS NOT NULL) +
      (SELECT count(*) FROM omop.note WHERE provider_id IS NOT NULL)
    )::text AS count
  `);
  checks.push({ actual: Number(identifying.rows[0].count), expected: 0, name: "IDENTIFYING_COLUMNS" });

  // without its origin and review state a value would pass for a plain measurement: every row has them, or nothing goes out
  const unmarked = await client.query<{ count: string }>(`
    SELECT count(*)::text AS count FROM omop.measurement m
      LEFT JOIN omop.x_measurement_meta meta ON meta.measurement_id = m.measurement_id
      LEFT JOIN soap_ehr_etl.measurement_dependency dependency ON dependency.group_ref = meta.group_ref
     WHERE dependency.group_ref IS NULL
  `);
  checks.push({ actual: Number(unmarked.rows[0].count), expected: 0, name: "MEASUREMENTS_WITHOUT_META" });
  const unmapped = await client.query<{ count: string }>(`
    SELECT count(*)::text AS count FROM omop.measurement m
      JOIN omop.concept concept ON concept.concept_id = m.measurement_concept_id
      JOIN omop.concept unit ON unit.concept_id = m.unit_concept_id
     WHERE (concept.domain_id, concept.standard_concept, unit.domain_id, unit.standard_concept) IS DISTINCT FROM ('Measurement', 'S', 'Unit', 'S')
  `);
  checks.push({ actual: Number(unmapped.rows[0].count), expected: 0, name: "MEASUREMENTS_WITHOUT_STANDARD_CONCEPT" });

  const notes = await client.query<{ note_text: string; sections: Array<{ start: number; end: number }> | null }>(`
    SELECT note.note_text,
           json_agg(json_build_object('start', section.start_utf16, 'end', section.end_utf16) ORDER BY section.section_ordinal)
             FILTER (WHERE section.note_id IS NOT NULL) AS sections
      FROM omop.note note LEFT JOIN omop.x_note_section section ON section.note_id = note.note_id
     GROUP BY note.note_id, note.note_text
  `);
  const uncovered = notes.rows.filter((row) => !sectionsCoverText(row.note_text, row.sections ?? [])).length;
  checks.push({ actual: uncovered, expected: 0, name: "SECTIONS_COVER_TEXT" });

  const databaseSide = await databaseDigest(client);
  const snapshotSide = snapshotDigest(snapshot);
  checks.push({ actual: databaseSide, expected: snapshotSide, name: "CONTENT_SHA256" });

  if (checks.some((check) => check.actual !== check.expected)) {
    throw new EtlFailure("verification_failed");
  }
  return { checks: checks.map((check) => ({ name: check.name, ok: true })), targetDigest: snapshotSide };
}

/** Replaces the managed domains in ONE transaction, verifies before COMMIT and records success atomically with it. */
export async function publish(client: Client, snapshot: PublishableSnapshot, runId: string) {
  await client.query("BEGIN");
  try {
    // This ETL owns these CDM tables. If another domain ever depends on them, its ETL joins this transaction.
    await client.query("DELETE FROM soap_ehr_etl.measurement_dependency");
    await client.query("DELETE FROM omop.x_measurement_meta");
    await client.query("DELETE FROM omop.measurement");
    await client.query("DELETE FROM omop.x_note_section");
    await client.query("DELETE FROM omop.note");
    await client.query("DELETE FROM omop.observation_period");
    await client.query("DELETE FROM omop.visit_occurrence");
    await client.query("DELETE FROM omop.provider");
    await client.query("DELETE FROM omop.person");
    await client.query("DELETE FROM soap_ehr_etl.person_alias");
    for (const alias of snapshot.aliases) {
      await client.query(
        "INSERT INTO soap_ehr_etl.person_alias (source_patient_id, canonical_patient_id) VALUES ($1, $2)",
        [alias.sourceId, alias.canonicalId],
      );
    }

    const keep: Record<TargetTable, string[]> = { measurement: [], measurement_group: [], note: [], person: [], visit_occurrence: [] };
    const personIds = new Map<number, number>();
    for (const person of snapshot.persons) {
      const id = await allocateId(client, "Patient", String(person.id), "person", sha256(person));
      personIds.set(person.id, id);
      keep.person.push(String(person.id));
      await client.query(
        `INSERT INTO omop.person (
           person_id, gender_concept_id, year_of_birth, race_concept_id, ethnicity_concept_id,
           gender_source_value, gender_source_concept_id, race_source_concept_id, ethnicity_source_concept_id
         ) VALUES ($1, $2, $3, 0, 0, $4, 0, 0, 0)`,
        [id, person.genderConceptId, person.birthYear, person.genderSourceValue],
      );
    }

    const visitIds = new Map<number, number>();
    const chains = new Map<number, typeof snapshot.visits>();
    for (const visit of [...snapshot.visits].sort((a, b) => a.startTimestamp.localeCompare(b.startTimestamp) || a.id - b.id)) {
      chains.set(visit.personId, [...(chains.get(visit.personId) ?? []), visit]);
    }
    for (const [personId, visits] of chains) {
      let preceding: number | null = null;
      for (const visit of visits) {
        const id = await allocateId(client, "Appointment", String(visit.id), "visit_occurrence", sha256(visit));
        visitIds.set(visit.id, id);
        keep.visit_occurrence.push(String(visit.id));
        await client.query(
          `INSERT INTO omop.visit_occurrence (
             visit_occurrence_id, person_id, visit_concept_id, visit_start_date, visit_start_datetime,
             visit_end_date, visit_end_datetime, visit_type_concept_id, visit_source_concept_id,
             admitted_from_concept_id, discharged_to_concept_id, preceding_visit_occurrence_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 0, 0, $9)`,
          [
            id,
            personIds.get(personId),
            OMOP_CONCEPT.outpatientVisit,
            visit.startDate,
            visit.startTimestamp,
            visit.endDate,
            visit.endTimestamp,
            OMOP_CONCEPT.ehrType,
            preceding,
          ],
        );
        preceding = id;
      }
    }

    for (const note of snapshot.notes) {
      const id = await allocateId(client, "CompositionVersion", note.sourceId, "note", note.hash);
      keep.note.push(note.sourceId);
      await client.query(
        `INSERT INTO omop.note (
           note_id, person_id, note_date, note_datetime, note_type_concept_id, note_class_concept_id,
           note_title, note_text, encoding_concept_id, language_concept_id, visit_occurrence_id,
           note_source_value, note_event_field_concept_id
         ) VALUES ($1, $2, $3, $4, $5, 0, $6, $7, 0, 0, $8, $9, 0)`,
        [
          id,
          personIds.get(note.personId),
          note.date,
          note.timestamp,
          OMOP_CONCEPT.ehrType,
          note.title,
          note.text,
          note.appointmentId == null ? null : (visitIds.get(note.appointmentId) ?? null),
          note.templateCode,
        ],
      );
      for (const section of note.sections) {
        await client.query(
          `INSERT INTO omop.x_note_section (note_id, section_ordinal, section_type, start_utf16, end_utf16)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, section.ordinal, section.type, section.start, section.end],
        );
      }
    }

    for (const item of snapshot.measurements) {
      const group = await allocateId(client, "Observation", item.sourceId, "measurement_group", sha256(item));
      keep.measurement_group.push(item.sourceId);
      for (const value of item.values) {
        const key = valueKey(item.sourceId, value.component);
        const id = await allocateId(client, "Observation", key, "measurement", sha256([item.sourceId, value]));
        keep.measurement.push(key);
        await client.query(
          `INSERT INTO omop.measurement (
             measurement_id, person_id, measurement_concept_id, measurement_date, measurement_datetime,
             measurement_type_concept_id, value_as_number, unit_concept_id, visit_occurrence_id,
             measurement_source_value, measurement_source_concept_id, unit_source_value
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, $11)`,
          [
            id,
            personIds.get(item.personId),
            value.conceptId,
            item.date,
            item.timestamp,
            item.origin === "calculation" ? OMOP_CONCEPT.calculatedType : OMOP_CONCEPT.extractedType,
            value.value,
            value.unitConceptId,
            item.appointmentId === null ? null : (visitIds.get(item.appointmentId) ?? null),
            value.sourceValue,
            value.unit,
          ],
        );
        await client.query(
          `INSERT INTO omop.x_measurement_meta (measurement_id, group_ref, component, origin, review_state, time_basis)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, group, value.component, item.origin, item.reviewState, item.timeBasis],
        );
      }
      for (const dependency of item.dependencies) {
        await client.query("INSERT INTO soap_ehr_etl.measurement_dependency (group_ref, observation_id, source_version_id) VALUES ($1, $2, $3)", [
          group,
          dependency.observationId,
          dependency.sourceVersionId,
        ]);
      }
    }

    for (const period of snapshot.periods) {
      const personId = personIds.get(period.personId);
      await client.query(
        `INSERT INTO omop.observation_period (
           observation_period_id, person_id, observation_period_start_date,
           observation_period_end_date, period_type_concept_id
         ) VALUES ($1, $1, $2, $3, $4)`,
        [personId, period.startDate, period.endDate, OMOP_CONCEPT.ehrType],
      );
    }

    // keys of sources that are no longer published are dropped: the private map keeps only what is live
    for (const [source, target] of MANAGED) {
      await client.query(
        "DELETE FROM soap_ehr_etl.source_key_map WHERE source_table = $1 AND target_table = $2 AND source_id <> ALL($3::text[])",
        [source, target, keep[target]],
      );
    }

    await client.query("DELETE FROM omop.cdm_source WHERE cdm_source_abbreviation = 'soap-ehr'");
    await client.query(
      `INSERT INTO omop.cdm_source (
         cdm_source_name, cdm_source_abbreviation, cdm_holder, source_description,
         source_documentation_reference, cdm_etl_reference, source_release_date, cdm_release_date,
         cdm_version, cdm_version_concept_id, vocabulary_version
       ) VALUES (
         'soap-ehr de-identified analytical projection', 'soap-ehr', 'soap-ehr local operator',
         'De-identified, pseudonymized, read-only OMOP projection of the clinical record. Treat as sensitive.',
         'docs/omop.md', 'scripts/omop-etl.ts', $1, DATE '2024-09-30', '5.4.2', 0, 'bootstrap-2026-12'
       )`,
      [snapshot.snapshotAt.toISOString().slice(0, 10)],
    );

    const report = await verifyWritten(client, snapshot);
    const statistics = {
      ...report,
      counts: expectedCounts(snapshot),
      coverage: snapshot.coverage,
    };
    await client.query(
      `UPDATE soap_ehr_etl.etl_run
          SET status = 'completed', completed_at = now(), statistics = $2::jsonb,
              policy_version = $3, ner_revision = $4
        WHERE run_id = $1`,
      [runId, JSON.stringify(statistics), snapshot.policyVersion, snapshot.nerRevision],
    );
    await client.query("COMMIT");
    return statistics;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export async function startRun(client: Client, runId: string, snapshotAt: Date) {
  await client.query(
    `INSERT INTO soap_ehr_etl.etl_run (run_id, status, started_at, source_snapshot_at)
     VALUES ($1, 'running', now(), $2)`,
    [runId, snapshotAt],
  );
}

/** Failure is recorded with its fixed label only, after the rollback, outside the publication transaction. */
export async function failRun(client: Client, runId: string, label: string) {
  await client.query(
    `UPDATE soap_ehr_etl.etl_run SET status = 'failed', completed_at = now(), error_message = $2 WHERE run_id = $1`,
    [runId, label],
  );
}

/** The latest published generation's recorded digest, or null when no run ever completed. */
export async function lastPublished(client: Client) {
  const result = await client.query<{ completed_at: Date; policy_version: string | null; run_id: string; statistics: { targetDigest?: string } | null }>(
    `SELECT run_id, completed_at, policy_version, statistics FROM soap_ehr_etl.etl_run
      WHERE status = 'completed' AND statistics ? 'targetDigest' ORDER BY completed_at DESC LIMIT 1`,
  );
  return result.rows[0] ?? null;
}
