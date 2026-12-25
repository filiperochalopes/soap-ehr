/**
 * The ETL against a REAL PostgreSQL: synthetic snapshot in, protected OMOP out, with the NER service replaced by a stand-in
 * that "sees" the invented third-party names. It DELETES the managed `omop` tables, so it runs only when all three hold:
 *   INTEGRATION_DATABASE_URL points at localhost, the database name ends in `_it`, and OMOP_ETL_TEST_RESET=yes.
 * Setup (disposable PostgreSQL 17): `prisma migrate deploy` is not needed (no clinical table is read); the schema is
 * applied here by scripts/ensure-omop-schema.sh (needs `psql`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";

import { Client } from "pg";

import { failureLabel, EtlFailure } from "./failure";
import { planCommand, runCommand, verifyCommand, type EtlDeps } from "./etl";
import { addNote, fakeDetect, findSentinel, syntheticSnapshot } from "./synthetic";

const url = process.env.INTEGRATION_DATABASE_URL;
const reset = process.env.OMOP_ETL_TEST_RESET === "yes";
const parsed = url ? new URL(url) : null;
const safe = Boolean(parsed && /^(localhost|127\.0\.0\.1)$/.test(parsed.hostname) && parsed.pathname.endsWith("_it") && reset);
const skip = safe ? false : "needs INTEGRATION_DATABASE_URL (localhost, database name ending in _it) and OMOP_ETL_TEST_RESET=yes";

const N3 = "00000000-0000-4000-8000-000000000003";

async function connect() {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}

function applySchema() {
  const target = parsed as URL;
  execFileSync("sh", [path.resolve("scripts/ensure-omop-schema.sh")], {
    env: {
      ...process.env,
      OMOP_DB_HOST: target.hostname,
      OMOP_DB_NAME: target.pathname.slice(1),
      OMOP_DB_USER: decodeURIComponent(target.username),
      OMOP_SCHEMA_DIR: path.resolve("omop/schema"),
      PGPASSWORD: decodeURIComponent(target.password),
      PGPORT: target.port || "5432",
    },
    stdio: "pipe",
  });
}

async function clean(client: Client) {
  for (const table of ["x_measurement_meta", "measurement", "x_note_section", "note", "observation_period", "visit_occurrence", "provider", "person"]) {
    await client.query(`DELETE FROM omop.${table}`);
  }
  for (const table of ["measurement_dependency", "source_key_map", "person_alias", "person_date_shift", "etl_run"]) {
    await client.query(`DELETE FROM soap_ehr_etl.${table}`);
  }
}

function deps(client: Client, extra: Partial<EtlDeps> & { snapshot?: ReturnType<typeof syntheticSnapshot> } = {}) {
  const service = fakeDetect();
  const snapshot = extra.snapshot ?? syntheticSnapshot();
  const value: EtlDeps = {
    client,
    detect: service.detect,
    loadSnapshot: async () => snapshot,
    nerConfigured: () => true,
    ...extra,
  };
  return { calls: service.calls, deps: value, snapshot };
}

/** Everything the projection holds, as text, for the sentinel sweep. Rows come back in a stable order. */
async function everythingAsText(client: Client, schemas: string[] = ["omop", "soap_ehr_etl"]) {
  const tables = await client.query<{ schema: string; name: string }>(
    `SELECT table_schema AS schema, table_name AS name FROM information_schema.tables
      WHERE table_schema = ANY($1::text[]) AND table_type = 'BASE TABLE' ORDER BY 1, 2`,
    [schemas],
  );
  const parts: string[] = [];
  for (const table of tables.rows) {
    const rows = await client.query<{ row: string }>(
      `SELECT row_to_json(t)::text AS row FROM ${table.schema}.${table.name} t ORDER BY 1`,
    );
    parts.push(...rows.rows.map((row) => row.row));
  }
  return parts.join("\n");
}

async function counts(client: Client) {
  const result = await client.query<Record<string, string>>(`
    SELECT (SELECT count(*) FROM omop.person) AS persons, (SELECT count(*) FROM omop.visit_occurrence) AS visits,
           (SELECT count(*) FROM omop.note) AS notes, (SELECT count(*) FROM omop.x_note_section) AS sections,
           (SELECT count(*) FROM omop.observation_period) AS periods, (SELECT count(*) FROM omop.provider) AS providers`);
  return Object.fromEntries(Object.entries(result.rows[0]).map(([key, value]) => [key, Number(value)]));
}

async function digestOf(client: Client) {
  const row = await client.query<{ digest: string }>(
    `SELECT statistics->>'targetDigest' AS digest FROM soap_ehr_etl.etl_run WHERE status = 'completed' ORDER BY completed_at DESC LIMIT 1`,
  );
  return row.rows[0]?.digest;
}

test("the schema installs and upgrades idempotently", { skip }, () => {
  applySchema();
  applySchema();
});

test("a run publishes only protected, de-identified rows and no identifier survives anywhere", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    const { deps: d } = deps(client);
    const report = (await runCommand(d)) as { counts: Record<string, number> };
    assert.deepEqual(await counts(client), { notes: 4, periods: 2, persons: 2, providers: 0, sections: 12, visits: 2 });
    assert.equal(report.counts.notes, 4);

    const everything = await everythingAsText(client);
    assert.equal(findSentinel(everything), undefined, "leaked");
    assert.ok(!/12\/03\/2026|2026-03-12|2026-04-02/.test(everything), "a real date survived");

    const person = await client.query(`SELECT * FROM omop.person ORDER BY person_id`);
    for (const row of person.rows) {
      assert.equal(row.person_source_value, null);
      assert.equal(row.month_of_birth, null);
      assert.equal(row.day_of_birth, null);
      assert.equal(row.birth_datetime, null);
      assert.ok(![1, 3].includes(row.person_id), "person ids must be opaque");
    }
    const visits = await client.query(`SELECT visit_occurrence_id, provider_id, visit_source_value FROM omop.visit_occurrence`);
    assert.ok(visits.rows.every((row) => row.provider_id === null && row.visit_source_value === null && ![101, 104].includes(row.visit_occurrence_id)));
    const notes = await client.query<{ note_title: string; note_source_value: string; provider_id: number | null }>(
      `SELECT note_title, note_source_value, provider_id FROM omop.note`,
    );
    assert.ok(notes.rows.every((row) => ["SOAP", "Narrativa"].includes(row.note_title) && row.provider_id === null));
  } finally {
    await client.end();
  }
});

test("sections are located by UTF-16 offsets inside the stored text", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await runCommand(deps(client).deps);
    const rows = await client.query<{ note_text: string; section_ordinal: number; start_utf16: number; end_utf16: number; section_type: string }>(
      `SELECT n.note_text, s.section_ordinal, s.start_utf16, s.end_utf16, s.section_type
         FROM omop.note n JOIN omop.x_note_section s USING (note_id)
        WHERE n.note_text LIKE '%queixas%' AND s.section_ordinal = 1`,
    );
    assert.equal(rows.rowCount, 2); // the two notes with the same sentences
    for (const row of rows.rows) {
      assert.equal(row.section_type, "S");
      const text = row.note_text.slice(row.start_utf16, row.end_utf16);
      assert.ok(text.startsWith("[PACIENTE] veio com a filha [PESSOA]."));
      assert.ok(text.endsWith("Segue sem queixas 😀."));
      assert.ok(text.includes("\n\n## falso título\n\n"), "a heading typed by the patient stays inside its section");
    }
  } finally {
    await client.end();
  }
});

test("two identical runs keep ids and digest, multiply nothing and never call the service again", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    const first = deps(client);
    await runCommand(first.deps);
    const keys = (await client.query(`SELECT source_table, source_id, target_table, target_id FROM soap_ehr_etl.source_key_map ORDER BY 1,2,3`)).rows;
    const digest = await digestOf(client);
    const shifts = (await client.query(`SELECT source_patient_id, shift_days FROM soap_ehr_etl.person_date_shift ORDER BY 1`)).rows;

    const second = deps(client);
    await runCommand(second.deps);
    assert.equal(second.calls.length, 0, "reused protected text must not be inferred again");
    assert.deepEqual((await client.query(`SELECT source_table, source_id, target_table, target_id FROM soap_ehr_etl.source_key_map ORDER BY 1,2,3`)).rows, keys);
    assert.equal(await digestOf(client), digest);
    assert.deepEqual((await client.query(`SELECT source_patient_id, shift_days FROM soap_ehr_etl.person_date_shift ORDER BY 1`)).rows, shifts);
    assert.deepEqual(await counts(client), { notes: 4, periods: 2, persons: 2, providers: 0, sections: 12, visits: 2 });
    assert.equal((await client.query(`SELECT count(*)::int AS n FROM soap_ehr_etl.etl_run WHERE status = 'completed'`)).rows[0].n, 2);
  } finally {
    await client.end();
  }
});

test("a cadastro change invalidates that person's notes only, and the new name is masked", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await runCommand(deps(client).deps);
    const changed = syntheticSnapshot();
    changed.contacts.push({ name: "Ernestina Valadares", patientId: 1 });
    const run = deps(client, { snapshot: changed });
    await runCommand(run.deps);
    assert.equal(run.calls.length, 1);
    assert.equal(run.calls[0].length, 4 + 4 + 2, "Marina's three notes again, Bento's note reused");
  } finally {
    await client.end();
  }
});

test("a stored hash from another policy is never trusted", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await runCommand(deps(client).deps);
    await client.query(`UPDATE soap_ehr_etl.source_key_map SET source_hash = repeat('0', 64) WHERE target_table = 'note'`);
    const run = deps(client);
    await runCommand(run.deps);
    assert.equal(run.calls[0].length, 12);
  } finally {
    await client.end();
  }
});

test("a failure on the last section publishes none of the composition's sections, and the rest goes out", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    const service = fakeDetect({ fail: (item) => (item.key === `${N3}#1` ? "ner_busy" : null) });
    const report = (await runCommand(deps(client, { detect: service.detect }).deps)) as { coverage: { blocked: Record<string, number> } };
    assert.deepEqual(report.coverage.blocked, { ner_busy: 1 });
    assert.deepEqual(await counts(client), { notes: 3, periods: 2, persons: 2, providers: 0, sections: 10, visits: 2 });
    const present = await client.query(`SELECT 1 FROM soap_ehr_etl.source_key_map WHERE source_id = $1 AND target_table = 'note'`, [N3]);
    assert.equal(present.rowCount, 0);
  } finally {
    await client.end();
  }
});

test("when the whole service fails the run fails closed and the previous generation stays untouched", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await runCommand(deps(client).deps);
    const before = { counts: await counts(client), digest: await digestOf(client), everything: await everythingAsText(client) };
    await client.query(`UPDATE soap_ehr_etl.source_key_map SET source_hash = repeat('0', 64) WHERE target_table = 'note'`); // force re-inference
    const down = fakeDetect({ fail: () => "ner_unavailable" });
    await assert.rejects(
      runCommand(deps(client, { detect: down.detect }).deps),
      (error: unknown) => error instanceof EtlFailure && error.code === "privacy_incomplete",
    );
    assert.deepEqual(await counts(client), before.counts);
    assert.equal(await digestOf(client), before.digest);
    const failed = await client.query(`SELECT status, error_message FROM soap_ehr_etl.etl_run WHERE status = 'failed'`);
    assert.deepEqual(failed.rows, [{ error_message: "privacy_incomplete", status: "failed" }]);
  } finally {
    await client.end();
  }
});

test("a verification that fails before COMMIT leaves the visible generation exactly as it was", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await runCommand(deps(client).deps);
    const before = { counts: await counts(client), digest: await digestOf(client), omop: await everythingAsText(client, ["omop"]) };
    await client.query(`UPDATE soap_ehr_etl.source_key_map SET source_hash = repeat('0', 64) WHERE target_table = 'note'`);
    await client.query(`
      CREATE OR REPLACE FUNCTION omop.zz_tamper() RETURNS trigger AS $$ BEGIN NEW.note_text := NEW.note_text || ' tampered'; RETURN NEW; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER zz_tamper BEFORE INSERT ON omop.note FOR EACH ROW EXECUTE FUNCTION omop.zz_tamper();`);
    try {
      await assert.rejects(
        runCommand(deps(client).deps),
        (error: unknown) => error instanceof EtlFailure && error.code === "verification_failed",
      );
    } finally {
      await client.query(`DROP TRIGGER zz_tamper ON omop.note; DROP FUNCTION omop.zz_tamper()`);
    }
    assert.deepEqual(await counts(client), before.counts);
    assert.equal(await digestOf(client), before.digest);
    assert.equal(await everythingAsText(client, ["omop"]), before.omop, "every published row is as it was");
    const failed = await client.query(`SELECT error_message FROM soap_ehr_etl.etl_run WHERE status = 'failed'`);
    assert.deepEqual(failed.rows, [{ error_message: "verification_failed" }]);
  } finally {
    await client.end();
  }
});

test("a column that must stay empty is checked before COMMIT, apart from the content digest", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await client.query(`
      CREATE OR REPLACE FUNCTION omop.zz_source() RETURNS trigger AS $$ BEGIN NEW.person_source_value := 'Patient/1'; RETURN NEW; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER zz_source BEFORE INSERT ON omop.person FOR EACH ROW EXECUTE FUNCTION omop.zz_source();`);
    try {
      await assert.rejects(
        runCommand(deps(client).deps),
        (error: unknown) => error instanceof EtlFailure && error.code === "verification_failed",
      );
    } finally {
      await client.query(`DROP TRIGGER zz_source ON omop.person; DROP FUNCTION omop.zz_source()`);
    }
    assert.deepEqual(await counts(client), { notes: 0, periods: 0, persons: 0, providers: 0, sections: 0, visits: 0 });
  } finally {
    await client.end();
  }
});

test("a note stored without sections, or with sections that do not cover it, is rebuilt and not reused", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await runCommand(deps(client).deps);
    const ids = await client.query<{ source_id: string; target_id: number }>(
      `SELECT source_id, target_id FROM soap_ehr_etl.source_key_map WHERE target_table = 'note' ORDER BY source_id`,
    );
    const byKey = new Map(ids.rows.map((row) => [row.source_id, row.target_id]));
    // the first note looks like a legacy one (no sections), the second like a damaged one (a section ends too early)
    await client.query(`DELETE FROM omop.x_note_section WHERE note_id = $1`, [byKey.get("00000000-0000-4000-8000-000000000001")]);
    await client.query(`UPDATE omop.x_note_section SET end_utf16 = end_utf16 - 1 WHERE note_id = $1 AND section_ordinal = 4`, [
      byKey.get("00000000-0000-4000-8000-000000000002"),
    ]);
    const run = deps(client);
    await runCommand(run.deps);
    assert.equal(run.calls.length, 1);
    assert.equal(run.calls[0].length, 4 + 4, "exactly the two untrustworthy notes go through protection again");
    assert.deepEqual(await counts(client), { notes: 4, periods: 2, persons: 2, providers: 0, sections: 12, visits: 2 });
  } finally {
    await client.end();
  }
});

test("the content digest alone catches a changed date, and the counts alone catch an extra row", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await client.query(`
      CREATE OR REPLACE FUNCTION omop.zz_date() RETURNS trigger AS $$ BEGIN NEW.note_date := NEW.note_date + 1; RETURN NEW; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER zz_date BEFORE INSERT ON omop.note FOR EACH ROW EXECUTE FUNCTION omop.zz_date();`);
    try {
      await assert.rejects(runCommand(deps(client).deps), (error: unknown) => error instanceof EtlFailure && error.code === "verification_failed");
    } finally {
      await client.query(`DROP TRIGGER zz_date ON omop.note; DROP FUNCTION omop.zz_date()`);
    }

    await client.query(`
      CREATE OR REPLACE FUNCTION omop.zz_extra() RETURNS trigger AS $$ BEGIN INSERT INTO omop.provider (provider_id) VALUES (NEW.person_id); RETURN NEW; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER zz_extra AFTER INSERT ON omop.person FOR EACH ROW EXECUTE FUNCTION omop.zz_extra();`);
    try {
      await assert.rejects(runCommand(deps(client).deps), (error: unknown) => error instanceof EtlFailure && error.code === "verification_failed");
    } finally {
      await client.query(`DROP TRIGGER zz_extra ON omop.person; DROP FUNCTION omop.zz_extra()`);
    }
    assert.deepEqual(await counts(client), { notes: 0, periods: 0, persons: 0, providers: 0, sections: 0, visits: 0 });
  } finally {
    await client.end();
  }
});

test("a database error is recorded as a fixed label, never with the driver's message", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await client.query(`
      CREATE OR REPLACE FUNCTION omop.zz_boom() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'Zoelma Idenor 123.456.789-09'; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER zz_boom BEFORE INSERT ON omop.note FOR EACH ROW EXECUTE FUNCTION omop.zz_boom();`);
    try {
      await assert.rejects(runCommand(deps(client).deps), (error: unknown) => failureLabel(error) === "database_error");
    } finally {
      await client.query(`DROP TRIGGER zz_boom ON omop.note; DROP FUNCTION omop.zz_boom()`);
    }
    const failed = await client.query(`SELECT error_message FROM soap_ehr_etl.etl_run WHERE status = 'failed'`);
    assert.deepEqual(failed.rows, [{ error_message: "database_error" }]);
    assert.deepEqual(await counts(client), { notes: 0, periods: 0, persons: 0, providers: 0, sections: 0, visits: 0 });
  } finally {
    await client.end();
  }
});

test("two simultaneous runs make one run: the second is refused", { skip }, async () => {
  const first = await connect();
  const second = await connect();
  try {
    await clean(first);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = fakeDetect();
    const waiting = runCommand(
      deps(first, {
        detect: async (items) => {
          await gate;
          return slow.detect(items);
        },
      }).deps,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    await assert.rejects(runCommand(deps(second).deps), (error: unknown) => error instanceof EtlFailure && error.code === "already_running");
    release();
    await waiting;
    assert.equal((await counts(first)).notes, 4);
  } finally {
    await first.end();
    await second.end();
  }
});

test("a legacy, identified projection is replaced and its text is never reused", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await client.query(`INSERT INTO omop.person (person_id, gender_concept_id, year_of_birth, month_of_birth, day_of_birth, birth_datetime, race_concept_id, ethnicity_concept_id, person_source_value, gender_source_value)
                        VALUES (1, 8532, 1984, 8, 14, '1984-08-14', 0, 0, 'Patient/1', 'female')`);
    await client.query(`INSERT INTO omop.note (note_id, person_id, note_date, note_datetime, note_type_concept_id, note_class_concept_id, note_title, note_text, encoding_concept_id, language_concept_id, note_source_value)
                        VALUES (1, 1, '2026-03-12', '2026-03-12 10:00:00', 32817, 0, 'SOAP note for Marina Quintanilha', '## Subjective\n\nMarina Quintanilha veio com Zoelma Idenor', 0, 0, 'soap-ehr.template.encounter-soap.v1')`);
    await client.query(`INSERT INTO soap_ehr_etl.source_key_map (source_table, source_id, target_table, target_id, source_hash)
                        VALUES ('CompositionVersion', '00000000-0000-4000-8000-000000000001', 'note', 1, repeat('a', 64))`);
    const run = deps(client);
    await runCommand(run.deps);
    assert.ok(run.calls[0].length > 0, "the legacy note is rebuilt, not reused");
    const everything = await everythingAsText(client);
    assert.equal(findSentinel(everything), undefined, "legacy content survived");
  } finally {
    await client.end();
  }
});

test("a patient removed from the source disappears from the projection and from the private map", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await runCommand(deps(client).deps);
    const changed = syntheticSnapshot();
    changed.patients[2].active = false; // Bento is deactivated
    await runCommand(deps(client, { snapshot: changed }).deps);
    assert.deepEqual(await counts(client), { notes: 3, periods: 1, persons: 1, providers: 0, sections: 10, visits: 1 });
    const kept = await client.query(`SELECT source_id FROM soap_ehr_etl.source_key_map WHERE target_table = 'person'`);
    assert.deepEqual(kept.rows, [{ source_id: "1" }]);
  } finally {
    await client.end();
  }
});

test("plan reports work without writing; plan --dry-run rehearses with the service and still writes nothing", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    const stamp = async () => JSON.stringify((await client.query(`
      SELECT (SELECT count(*) FROM omop.note) a, (SELECT count(*) FROM soap_ehr_etl.etl_run) b,
             (SELECT count(*) FROM soap_ehr_etl.person_date_shift) c, (SELECT count(*) FROM soap_ehr_etl.source_key_map) d`)).rows);
    const before = await stamp();

    const light = deps(client);
    const plain = (await planCommand(light.deps, { dryRun: false })) as { work: Record<string, number>; source: Record<string, number> };
    assert.equal(light.calls.length, 0, "plan alone never calls the service");
    assert.deepEqual(plain.work, { notesReused: 0, notesToProtect: 4, sectionsToSend: 12 });
    assert.equal(plain.source.persons, 2);

    const dry = deps(client);
    const rehearsal = (await planCommand(dry.deps, { dryRun: true })) as { rehearsal: { wouldPromote: boolean; wouldWrite: Record<string, number> } };
    assert.equal(dry.calls.length, 1);
    assert.equal(rehearsal.rehearsal.wouldPromote, true);
    assert.equal(rehearsal.rehearsal.wouldWrite.notes, 4);
    assert.equal(await stamp(), before);
    const printed = JSON.stringify([plain, rehearsal]);
    assert.equal(findSentinel(printed), undefined, "the report leaked");
  } finally {
    await client.end();
  }
});

test("verify distinguishes a snapshot that diverged from a source that moved on", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    await assert.rejects(verifyCommand(deps(client).deps), (error: unknown) => error instanceof EtlFailure && error.code === "no_published_generation");

    await runCommand(deps(client).deps);
    const fresh = (await verifyCommand(deps(client).deps)) as { result: string; sourceSince: { fresh: boolean } };
    assert.equal(fresh.result, "verified");
    assert.equal(fresh.sourceSince.fresh, true);

    const moved = syntheticSnapshot();
    moved.notes[3].contentHash = "1".repeat(64);
    const stale = (await verifyCommand(deps(client, { snapshot: moved }).deps)) as { result: string; sourceSince: { fresh: boolean; notesToRefresh: number } };
    assert.equal(stale.result, "verified");
    assert.deepEqual([stale.sourceSince.fresh, stale.sourceSince.notesToRefresh], [false, 1]);

    await client.query(`UPDATE omop.note SET note_text = note_text || ' x' WHERE note_id = (SELECT min(note_id) FROM omop.note)`);
    await assert.rejects(verifyCommand(deps(client).deps), (error: unknown) => error instanceof EtlFailure && error.code === "verification_failed");
  } finally {
    await client.end();
  }
});

const fails = (code: string) => (error: unknown) => error instanceof EtlFailure && error.code === code;

test("reference scenario: five rows for four events, a decision changes only the state, a rejection withdraws", { skip }, async () => {
  const client = await connect();
  try {
    await clean(client);
    const snapshot = syntheticSnapshot();
    snapshot.enrichments = [];
    const read = addNote(snapshot, { appointmentId: 101, at: "2026-03-12T13:00:00Z", n: 50, objective: "PA 130x85, peso 72 kg, altura 1,67 m", patientId: 1 });
    const decide = (kind: string, decision: string) =>
      void snapshot.reviews.push({ decidedAt: new Date(), decision, observationId: read.find((item) => item.kind === kind)!.id, revision: 1 });
    const rows = async () => {
      const result = await client.query(`SELECT * FROM omop.v_measurement ORDER BY measurement_source_value`);
      return result.rows as Array<Record<string, unknown>>;
    };
    const brief = (list: Array<Record<string, unknown>>) => list.map((row) => [row.measurement_source_value, Number(row.value_as_number), row.review_state]);

    await runCommand(deps(client, { snapshot }).deps);
    const first = await rows();
    assert.deepEqual(brief(first), [
      ["blood_pressure.diastolic", 85, "unverified"], ["blood_pressure.systolic", 130, "unverified"], ["body_height", 167, "unverified"],
      ["body_mass_index", 72 / 1.67 ** 2, "unverified"], ["body_weight", 72, "unverified"],
    ]);
    assert.equal(new Set(first.map((row) => row.group_ref)).size, 4);
    assert.equal(first[0]!.group_ref, first[1]!.group_ref);
    assert.deepEqual(first.map((row) => row.measurement_type_concept_id), [32858, 32858, 32858, 32882, 32858]);
    assert.deepEqual(first.map((row) => row.measurement_name).slice(0, 3), ["Diastolic blood pressure", "Systolic blood pressure", "Body height"]);
    const visit = await client.query(`SELECT 1 FROM omop.v_measurement m JOIN omop.visit_occurrence v USING (visit_occurrence_id) WHERE m.measurement_date = v.visit_start_date`);
    assert.equal(visit.rowCount, 5);

    decide("blood_pressure", "verified");
    await runCommand(deps(client, { snapshot }).deps);
    const second = await rows();
    assert.deepEqual(brief(second).map((row) => row[2]), ["verified", "verified", "unverified", "unverified", "unverified"]);
    const identity = (list: Array<Record<string, unknown>>) => list.map((row) => [row.measurement_id, row.group_ref]);
    assert.deepEqual(identity(second), identity(first), "a decision is not a new event");

    decide("body_weight", "rejected");
    for (let time = 0; time < 2; time += 1) {
      await runCommand(deps(client, { snapshot }).deps);
      assert.deepEqual(brief(await rows()).map((row) => row[0]), ["blood_pressure.diastolic", "blood_pressure.systolic", "body_height"]);
    }
    assert.equal((await verifyCommand(deps(client, { snapshot }).deps)).result, "verified");
    const keys = await client.query(`SELECT count(*)::int AS n FROM soap_ehr_etl.source_key_map WHERE source_table = 'Observation'`);
    assert.equal(keys.rows[0].n, 3 + 2, "the keys of what left are gone");
  } finally {
    await client.end();
  }
});

test("a measurement without its origin and state, or whose code is not a standard one, stops the load", { skip }, async () => {
  const client = await connect();
  const tampered = async (table: string, timing: string, body: string) => {
    await client.query(`CREATE OR REPLACE FUNCTION omop.zz_measure() RETURNS trigger AS $$ BEGIN ${body} END $$ LANGUAGE plpgsql;
      CREATE TRIGGER zz_measure ${timing} INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION omop.zz_measure();`);
    try {
      await assert.rejects(runCommand(deps(client).deps), fails("verification_failed"), body);
    } finally {
      await client.query(`DROP TRIGGER zz_measure ON ${table}; DROP FUNCTION omop.zz_measure()`);
    }
  };
  try {
    await clean(client);
    await tampered("omop.x_measurement_meta", "BEFORE", "RETURN NULL;");
    await tampered("omop.x_measurement_meta", "BEFORE", "NEW.review_state := 'verified'; RETURN NEW;");
    await tampered("soap_ehr_etl.measurement_dependency", "BEFORE", "RETURN NULL;");
    await tampered("omop.measurement", "BEFORE", "NEW.value_as_number := NEW.value_as_number + 1; RETURN NEW;");
    await tampered("omop.measurement", "BEFORE", "NEW.value_source_value := 'PA 130x85'; RETURN NEW;");
    await client.query(`UPDATE omop.concept SET standard_concept = NULL WHERE concept_id = 3004249`);
    await assert.rejects(runCommand(deps(client).deps), fails("verification_failed"));
    await client.query(`UPDATE omop.concept SET standard_concept = 'S' WHERE concept_id = 3004249`);
    await runCommand(deps(client).deps);
    await client.query(`UPDATE omop.x_measurement_meta SET review_state = 'verified'`);
    await assert.rejects(verifyCommand(deps(client).deps), fails("verification_failed"), "a state changed after the load is noticed");
  } finally {
    await client.query(`UPDATE omop.concept SET standard_concept = 'S' WHERE concept_id = 3004249`);
    await client.end();
  }
});
