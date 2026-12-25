CREATE SCHEMA IF NOT EXISTS soap_ehr_etl;

-- Legacy: note ids were sequential. New ids are random and opaque (see scripts/omop/publish.ts); the sequence stays so
-- an existing installation keeps working until its first run with the new ETL.
CREATE SEQUENCE IF NOT EXISTS soap_ehr_etl.note_id_seq AS integer START WITH 1;

CREATE TABLE IF NOT EXISTS soap_ehr_etl.source_key_map (
  source_table varchar(64) NOT NULL,
  source_id varchar(255) NOT NULL,
  target_table varchar(64) NOT NULL,
  target_id integer NOT NULL,
  source_hash char(64) NOT NULL,
  transformed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_table, source_id, target_table),
  UNIQUE (target_table, target_id)
);

CREATE TABLE IF NOT EXISTS soap_ehr_etl.person_alias (
  source_patient_id integer PRIMARY KEY,
  canonical_patient_id integer NOT NULL,
  resolved_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS soap_ehr_etl.etl_run (
  run_id uuid PRIMARY KEY,
  status varchar(20) NOT NULL,
  started_at timestamptz NOT NULL,
  completed_at timestamptz NULL,
  source_snapshot_at timestamptz NOT NULL,
  statistics jsonb NULL,
  error_message text NULL
);

-- v2: what each run applied, and the private per-person date shift. Never readable by the MCP or by research users.
ALTER TABLE soap_ehr_etl.etl_run ADD COLUMN IF NOT EXISTS policy_version varchar(64) NULL;
ALTER TABLE soap_ehr_etl.etl_run ADD COLUMN IF NOT EXISTS ner_revision varchar(64) NULL;

CREATE TABLE IF NOT EXISTS soap_ehr_etl.person_date_shift (
  source_patient_id integer PRIMARY KEY,
  shift_days integer NOT NULL CHECK (abs(shift_days) BETWEEN 31 AND 365),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS soap_ehr_etl.schema_version (
  component varchar(64) PRIMARY KEY,
  version varchar(64) NOT NULL,
  installed_at timestamptz NOT NULL DEFAULT now()
);

-- Local extension of the CDM (the official DDL is untouched). Where each section starts and ends INSIDE the already
-- protected omop.note.note_text, in UTF-16 code units (what JavaScript's slice uses). No section title, no original offset.
CREATE TABLE IF NOT EXISTS omop.x_note_section (
  note_id integer NOT NULL REFERENCES omop.note (note_id) ON DELETE CASCADE,
  section_ordinal smallint NOT NULL CHECK (section_ordinal > 0),
  section_type char(1) NOT NULL CHECK (section_type IN ('S', 'O', 'A', 'P', 'N')),
  start_utf16 integer NOT NULL CHECK (start_utf16 >= 0),
  end_utf16 integer NOT NULL,
  PRIMARY KEY (note_id, section_ordinal),
  CHECK (end_utf16 > start_utf16)
);

-- Local extension: what the CDM has no column for. One row per omop.measurement, always (the load refuses to publish
-- otherwise). `group_ref` joins the values of one event: the two of a pressure share it, and share one decision.
-- For a calculation, `review_state` is that of its inputs.
CREATE TABLE IF NOT EXISTS omop.x_measurement_meta (
  measurement_id integer PRIMARY KEY REFERENCES omop.measurement (measurement_id) ON DELETE CASCADE,
  group_ref integer NOT NULL,
  component varchar(20) NOT NULL,
  origin varchar(20) NOT NULL CHECK (origin IN ('text-extraction', 'calculation')),
  review_state varchar(20) NOT NULL CHECK (review_state IN ('unverified', 'verified')),
  time_basis varchar(20) NOT NULL CHECK (time_basis IN ('encounter', 'document-date')),
  UNIQUE (group_ref, component)
);

-- The way to read measurements, for research too: omop.measurement alone does not say that a value was read from text by
-- rules, nor whether anybody checked it.
CREATE OR REPLACE VIEW omop.v_measurement AS
SELECT m.measurement_id, m.person_id, m.measurement_concept_id, concept.concept_name AS measurement_name,
       m.measurement_date, m.measurement_datetime, m.value_as_number, m.unit_concept_id, m.unit_source_value,
       m.visit_occurrence_id, m.measurement_type_concept_id, m.measurement_source_value,
       meta.group_ref, meta.component, meta.origin, meta.review_state, meta.time_basis
  FROM omop.measurement m
  JOIN omop.x_measurement_meta meta ON meta.measurement_id = m.measurement_id
  JOIN omop.concept concept ON concept.concept_id = m.measurement_concept_id;

-- Private: which readings each published event rests on, so that a rejection or a corrected note withdraws it from the
-- MCP at once. `source_version_id` is null for a copy of a dated result: only its rejection matters.
CREATE TABLE IF NOT EXISTS soap_ehr_etl.measurement_dependency (
  group_ref integer NOT NULL,
  observation_id varchar(100) NOT NULL,
  source_version_id char(36) NULL,
  PRIMARY KEY (group_ref, observation_id)
);

INSERT INTO soap_ehr_etl.schema_version (component, version)
VALUES
  ('omop-cdm', '5.4.2'),
  ('soap-ehr-etl', '3')
ON CONFLICT (component) DO UPDATE SET version = EXCLUDED.version;
