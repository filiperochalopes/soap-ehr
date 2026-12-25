-- What the MCP may read: three plain views over the de-identified projection, and the role that reads them.
-- Idempotent; applied by scripts/ensure-omop-schema.sh once the application migrations exist. Needs a role that can
-- create roles. No row of patient data is stored here: dropping the schema loses nothing.
--
-- soap_ehr_mcp_owner   no login; owns the views and may read only the columns listed below.
-- soap_ehr_mcp_reader  the login of the MCP (MCP_DATABASE_URL). It reaches the views and nothing else. It is created
--                      WITHOUT a password, so nobody can use it until the operator sets one:  \password soap_ehr_mcp_reader
--
-- The views decide on every read what is still valid, so a correction, a merge or an inactivation in the record takes
-- effect at once instead of at the next nightly load.
--
-- A later migration that changes a column used here has to drop the schema first and apply this file again:
--   DROP SCHEMA mcp CASCADE;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'soap_ehr_mcp_owner') THEN
    CREATE ROLE soap_ehr_mcp_owner NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'soap_ehr_mcp_reader') THEN
    CREATE ROLE soap_ehr_mcp_reader LOGIN NOINHERIT CONNECTION LIMIT 5;
    ALTER ROLE soap_ehr_mcp_reader SET default_transaction_read_only = on;
    ALTER ROLE soap_ehr_mcp_reader SET statement_timeout = '10s';
    ALTER ROLE soap_ehr_mcp_reader SET search_path = '';
  END IF;
EXCEPTION
  WHEN duplicate_object OR unique_violation THEN NULL; -- roles belong to the whole server: another database just did it
END
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles r
     WHERE r.rolname IN ('soap_ehr_mcp_owner', 'soap_ehr_mcp_reader')
       AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
            OR EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid))
  ) THEN
    RAISE EXCEPTION 'the MCP roles have privileges they must not have';
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS mcp;
DROP VIEW IF EXISTS mcp.measurement;
DROP VIEW IF EXISTS mcp.note;
DROP VIEW IF EXISTS mcp.patient;

-- One row per code still valid. `person_id` is null when the patient is not in the published load.
CREATE VIEW mcp.patient AS
WITH generation AS (
  SELECT run_id, completed_at, policy_version, source_snapshot_at AT TIME ZONE 'UTC' AS read_at
    FROM soap_ehr_etl.etl_run
   WHERE status = 'completed' AND statistics ? 'targetDigest'
   ORDER BY completed_at DESC
   LIMIT 1
)
SELECT reference.code AS reference,
       person.person_id,
       person.year_of_birth,
       person.gender_source_value AS gender,
       generation.run_id AS generation_id,
       generation.completed_at AS generation_at,
       generation.policy_version,
       -- a name, a merge or a contact changed after the load: the published text may lack a name it should hide
       COALESCE(changed.any, false) AS registration_changed,
       current_notes.total AS current_notes,
       -- never read for measurements, or not readable: a value missing here says nothing about them
       current_notes.unread AS unread_notes,
       (SELECT count(DISTINCT meta.group_ref)::integer
          FROM omop.measurement measurement JOIN omop.x_measurement_meta meta ON meta.measurement_id = measurement.measurement_id
         WHERE measurement.person_id = person.person_id) AS published_measurements
  FROM public."AgentReference" reference
  JOIN public."Patient" patient
    ON patient.id = reference.patient_id
   AND patient.active AND NOT patient.is_draft AND patient.merged_into_patient_id IS NULL
  LEFT JOIN generation ON true
  LEFT JOIN soap_ehr_etl.source_key_map person_key
    ON person_key.source_table = 'Patient' AND person_key.target_table = 'person' AND person_key.source_id = patient.id::text
  LEFT JOIN omop.person person ON person.person_id = person_key.target_id
  CROSS JOIN LATERAL (
    -- the registrations of this patient now, and those of the load (one may have been split off since)
    WITH RECURSIVE merged AS (
      SELECT patient.id AS id
      UNION
      SELECT child.id FROM public."Patient" child JOIN merged ON child.merged_into_patient_id = merged.id
    )
    SELECT array_agg(merged.id) AS now_ids,
           array_agg(merged.id) || ARRAY(
             SELECT alias.source_patient_id FROM soap_ehr_etl.person_alias alias WHERE alias.canonical_patient_id = patient.id
           ) AS all_ids
      FROM merged
  ) family
  CROSS JOIN LATERAL (
    SELECT EXISTS (SELECT 1 FROM public."Patient" p WHERE p.id = ANY (family.all_ids) AND p.updated_at >= generation.read_at)
        OR EXISTS (SELECT 1 FROM public."Contact" c WHERE c.patient_id = ANY (family.all_ids) AND c.updated_at >= generation.read_at)
        AS any
  ) changed
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS total,
           (count(*) FILTER (
             WHERE version.template_id = 'soap-ehr.template.encounter-soap.v1'
               AND NOT EXISTS (SELECT 1 FROM public."EnrichmentMark" mark WHERE mark.source_version_id = version.id AND mark.outcome <> 'failed')
           ))::integer AS unread
      FROM public."CompositionVersion" version
      JOIN public."VersionedComposition" versioned ON versioned.id = version.versioned_composition_id
      JOIN public."EhrRecord" ehr ON ehr.id = versioned.ehr_id
     WHERE ehr.patient_id = ANY (family.now_ids)
       AND version.template_id IN ('soap-ehr.template.encounter-soap.v1', 'soap-ehr.template.encounter-narrative.v1')
       AND NOT EXISTS (SELECT 1 FROM public."CompositionVersion" later WHERE later.preceding_version_id = version.id)
  ) current_notes
 WHERE reference.expires_at > now() AT TIME ZONE 'UTC';

-- The protected notes of those patients, without the ones corrected since the load. `sections` locates each section
-- inside `note_text` in UTF-16 units.
CREATE VIEW mcp.note AS
SELECT patient.reference,
       note.note_id,
       note.note_datetime,
       CASE note.note_title WHEN 'SOAP' THEN 'soap' ELSE 'narrativa' END AS kind,
       note.note_text,
       (SELECT json_agg(json_build_object('type', section.section_type, 'start', section.start_utf16, 'end', section.end_utf16)
                        ORDER BY section.section_ordinal)
          FROM omop.x_note_section section WHERE section.note_id = note.note_id) AS sections
  FROM mcp.patient patient
  JOIN omop.note note ON note.person_id = patient.person_id
  JOIN soap_ehr_etl.source_key_map note_key
    ON note_key.source_table = 'CompositionVersion' AND note_key.target_table = 'note' AND note_key.target_id = note.note_id
 WHERE NOT patient.registration_changed
   AND EXISTS (SELECT 1 FROM public."CompositionVersion" version WHERE version.id = note_key.source_id::char(36))
   AND NOT EXISTS (
     SELECT 1 FROM public."CompositionVersion" later WHERE later.preceding_version_id = note_key.source_id::char(36)
   );

-- One row per event in force. It leaves as soon as any reading it rests on is rejected, or its note is corrected. A
-- verification made after the load shows up only in the next one: until then the value is still "unverified".
CREATE VIEW mcp.measurement AS
SELECT patient.reference,
       meta.group_ref AS measurement_id,
       split_part(min(measurement.measurement_source_value), '.', 1) AS kind,
       min(measurement.measurement_date) AS measured_on,
       min(measurement.measurement_datetime) AS measured_at,
       min(meta.origin) AS origin,
       min(meta.review_state) AS review_state,
       min(meta.time_basis) AS time_basis,
       json_agg(json_build_object('component', meta.component, 'value', measurement.value_as_number, 'unit', measurement.unit_source_value)
                ORDER BY meta.component) AS "values"
  FROM mcp.patient patient
  JOIN omop.measurement measurement ON measurement.person_id = patient.person_id
  JOIN omop.x_measurement_meta meta ON meta.measurement_id = measurement.measurement_id
 WHERE NOT patient.registration_changed
   AND EXISTS (SELECT 1 FROM soap_ehr_etl.measurement_dependency dependency WHERE dependency.group_ref = meta.group_ref)
   AND NOT EXISTS (
     SELECT 1 FROM soap_ehr_etl.measurement_dependency dependency
      WHERE dependency.group_ref = meta.group_ref
        AND (
          (dependency.source_version_id IS NOT NULL
           AND (NOT EXISTS (SELECT 1 FROM public."CompositionVersion" version WHERE version.id = dependency.source_version_id)
                OR EXISTS (SELECT 1 FROM public."CompositionVersion" later WHERE later.preceding_version_id = dependency.source_version_id)))
          OR EXISTS (
            SELECT 1 FROM public."ExtractionReview" review
             WHERE review.observation_id = dependency.observation_id AND review.decision = 'rejected'
               AND NOT EXISTS (
                 SELECT 1 FROM public."ExtractionReview" newer
                  WHERE newer.observation_id = review.observation_id AND newer.revision > review.revision
               )
          )
        )
   )
 GROUP BY patient.reference, meta.group_ref;

REVOKE ALL ON SCHEMA mcp FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA mcp FROM PUBLIC;

-- the owner: no name, document, contact detail, title or clinical content is in this list
GRANT USAGE ON SCHEMA public, omop, soap_ehr_etl, mcp TO soap_ehr_mcp_owner;
GRANT SELECT (code, patient_id, expires_at) ON public."AgentReference" TO soap_ehr_mcp_owner;
GRANT SELECT (id, active, is_draft, merged_into_patient_id, updated_at) ON public."Patient" TO soap_ehr_mcp_owner;
GRANT SELECT (patient_id, updated_at) ON public."Contact" TO soap_ehr_mcp_owner;
GRANT SELECT (id, preceding_version_id, versioned_composition_id, template_id) ON public."CompositionVersion" TO soap_ehr_mcp_owner;
GRANT SELECT (source_version_id, outcome) ON public."EnrichmentMark" TO soap_ehr_mcp_owner;
GRANT SELECT (observation_id, revision, decision) ON public."ExtractionReview" TO soap_ehr_mcp_owner;
GRANT SELECT (id, ehr_id) ON public."VersionedComposition" TO soap_ehr_mcp_owner;
GRANT SELECT (id, patient_id) ON public."EhrRecord" TO soap_ehr_mcp_owner;
GRANT SELECT (person_id, year_of_birth, gender_source_value) ON omop.person TO soap_ehr_mcp_owner;
GRANT SELECT (note_id, person_id, note_datetime, note_title, note_text) ON omop.note TO soap_ehr_mcp_owner;
GRANT SELECT ON omop.x_note_section, omop.x_measurement_meta TO soap_ehr_mcp_owner;
GRANT SELECT (measurement_id, person_id, measurement_date, measurement_datetime, measurement_source_value, value_as_number, unit_source_value)
  ON omop.measurement TO soap_ehr_mcp_owner;
GRANT SELECT ON soap_ehr_etl.measurement_dependency TO soap_ehr_mcp_owner;
GRANT SELECT (source_table, source_id, target_table, target_id) ON soap_ehr_etl.source_key_map TO soap_ehr_mcp_owner;
GRANT SELECT (source_patient_id, canonical_patient_id) ON soap_ehr_etl.person_alias TO soap_ehr_mcp_owner;
GRANT SELECT (run_id, status, completed_at, source_snapshot_at, policy_version, statistics) ON soap_ehr_etl.etl_run TO soap_ehr_mcp_owner;
ALTER VIEW mcp.patient OWNER TO soap_ehr_mcp_owner;
ALTER VIEW mcp.note OWNER TO soap_ehr_mcp_owner;
ALTER VIEW mcp.measurement OWNER TO soap_ehr_mcp_owner;

GRANT USAGE ON SCHEMA mcp TO soap_ehr_mcp_reader;
GRANT SELECT ON mcp.patient, mcp.note, mcp.measurement TO soap_ehr_mcp_reader;
