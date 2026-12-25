/**
 * Where the MCP reads from: the restricted views of omop/schema/mcp-read.sql, with a role of their own. There is no
 * other way in. Without MCP_DATABASE_URL, or with a role that can see more than the views, nothing is served; the
 * application's own connection is never used instead.
 */
import { Pool } from "pg";

import type { HistoryRepo, ProtectedMeasurement, ProtectedNote } from "./protected-history";

/** A refusal with a fixed text: a driver message could carry a parameter. */
export class HistoryUnavailable extends Error {}

const PATIENT_SQL = `
  SELECT person_id IS NOT NULL AS published, year_of_birth, gender, generation_id, generation_at, policy_version,
         registration_changed, current_notes, unread_notes, published_measurements
    FROM mcp.patient WHERE reference = $1`;
const NOTES_SQL = `
  SELECT note_id, to_char(note_datetime, 'YYYY-MM-DD') AS day, kind, note_text, sections
    FROM mcp.note WHERE reference = $1 ORDER BY note_datetime DESC, note_id DESC`;
const MEASUREMENTS_SQL = `
  SELECT measurement_id AS id, to_char(measured_on, 'YYYY-MM-DD') AS day, kind, origin, review_state AS "reviewState", time_basis AS "timeBasis", "values"
    FROM mcp.measurement WHERE reference = $1 ORDER BY measured_on DESC, measured_at DESC NULLS LAST, measurement_id DESC`;
/** True when the role reaches any table or view outside the `mcp` schema (the system catalogs aside). */
const TOO_POWERFUL_SQL = `
  SELECT (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user)
      OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname NOT IN ('mcp', 'pg_catalog', 'information_schema')
           AND n.nspname NOT LIKE 'pg\\_%'
           AND pg_catalog.has_schema_privilege(n.oid, 'USAGE') AND pg_catalog.has_any_column_privilege(c.oid, 'SELECT')
      ) AS unsafe`;

type PatientRow = {
  current_notes: number;
  gender: string | null;
  generation_at: Date | null;
  generation_id: string | null;
  policy_version: string | null;
  published: boolean;
  published_measurements: number;
  registration_changed: boolean;
  unread_notes: number;
  year_of_birth: number | null;
};
type NoteRow = { day: string; kind: ProtectedNote["kind"]; note_id: number; note_text: string; sections: ProtectedNote["sections"] | null };

export function createHistoryRepo(connectionString: string | undefined): HistoryRepo {
  let pool: Pool | null = null;
  return {
    async read(reference) {
      if (!connectionString) {
        throw new HistoryUnavailable("the MCP has no database of its own");
      }
      pool ??= new Pool({ connectionString, connectionTimeoutMillis: 5_000, max: 3 }).on("error", () => undefined);
      let client;
      try {
        client = await pool.connect();
      } catch {
        throw new HistoryUnavailable("the MCP database did not answer");
      }
      let broken = true;
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"); // patient and notes of one same load
        if ((await client.query<{ unsafe: boolean }>(TOO_POWERFUL_SQL)).rows[0]?.unsafe !== false) {
          throw new HistoryUnavailable("the MCP role can read more than its views");
        }
        const patient = (await client.query<PatientRow>(PATIENT_SQL, [reference])).rows[0];
        const notes = patient ? (await client.query<NoteRow>(NOTES_SQL, [reference])).rows : [];
        const measurements = patient ? (await client.query<ProtectedMeasurement>(MEASUREMENTS_SQL, [reference])).rows : [];
        await client.query("COMMIT");
        broken = false;
        return patient
          ? {
              birthYear: patient.year_of_birth,
              currentNotes: patient.current_notes,
              gender: patient.gender,
              generation:
                patient.generation_id && patient.generation_at
                  ? { at: patient.generation_at, id: patient.generation_id, policyVersion: patient.policy_version }
                  : null,
              measurements,
              notes: notes.map((note) => ({ day: note.day, id: note.note_id, kind: note.kind, sections: note.sections ?? [], text: note.note_text })),
              published: patient.published,
              publishedMeasurements: patient.published_measurements,
              registrationChanged: patient.registration_changed,
              unreadNotes: patient.unread_notes,
            }
          : null;
      } catch (error) {
        throw error instanceof HistoryUnavailable ? error : new HistoryUnavailable("the MCP views could not be read");
      } finally {
        client.release(broken);
      }
    },
  };
}
