# OMOP analytical projection

`soap-ehr` uses OMOP CDM 5.4.2 as the **single de-identified, rebuildable**
research projection. The clinical source of truth remains the canonical tables in
the PostgreSQL `soap_ehr` database. The CDM lives in the `omop` schema and the
private ETL control data in `soap_ehr_etl`; the only web request that reads them is
the MCP, through the restricted views of [mcp-read.sql](../omop/schema/mcp-read.sql), and
the ETL never writes back to the EHR tables in `public`. The design rules are in
[AGENTS.md](../AGENTS.md) and the delivery plan in [plano-v0.4.md](plano-v0.4.md).

**Treat the output as sensitive.** It is pseudonymized and de-identified by rule
and by model, not anonymous: a protection layer reduces the risk, it does not
remove it. The previous ETL published identified rows (original ids, CRM, dates,
note titles with the patient's name, the full prose). That output is retired:
the first run of this ETL replaces it entirely and never reuses its text.

The PostgreSQL DDL, primary keys, constraints and indexes under
`omop/schema/official/` are unmodified files from the official OHDSI
`CommonDataModel` tag `v5.4.2`. Local additions are in
`omop/schema/soap-ehr-etl.sql` (idempotent; applied on a new and on an existing
install by `scripts/ensure-omop-schema.sh`).

Official references:

- https://ohdsi.github.io/CommonDataModel/cdm54.html
- https://ohdsi.github.io/CommonDataModel/cdmPrivacy.html
- https://github.com/OHDSI/CommonDataModel/releases/tag/v5.4.2

## Current ETL mapping

| soap-ehr source | OMOP destination | Rule |
| --- | --- | --- |
| canonical, non-draft, **active** `Patient` with a birth date | `PERSON` | merged cadastros resolve to one person; opaque random id; gender 8507/8532 when known; **year of birth only** (of the shifted birth date); no source value |
| `Patient.mergedIntoPatientId` | `soap_ehr_etl.person_alias` | private; keeps every source patient id and its canonical person |
| `AuthUser` | *(omitted)* | no `PROVIDER` rows; `provider_id` is null everywhere |
| `Appointment` with status `fulfilled` | `VISIT_OCCURRENCE` | Outpatient Visit (9202), EHR provenance (32817); future, cancelled and booked appointments are not visits; no source value |
| latest `CompositionVersion` of a SOAP or narrative composition | `NOTE` | one note per composition; sections protected, joined by a blank line; controlled title `SOAP` / `Narrativa`; no free title |
| the protected note's sections | `omop.x_note_section` | **local extension**: type (S/O/A/P/N) and start/end in UTF-16 code units inside `note_text` |
| clinical dates of a person's published events | `OBSERVATION_PERIOD` | earliest and latest shifted date |
| extraction metadata | `CDM_SOURCE`, `soap_ehr_etl.etl_run` | each run records its status, policy version, NER revision and counts, or a fixed failure label |

| each value of a measurement in force ([enrichment.md](enrichment.md)) | `MEASUREMENT` + `omop.x_measurement_meta` | verified or not; two rows for a pressure; standard concept and unit; type NLP (32858), or Standard algorithm from EHR (32882) for the BMI; shifted date, without an hour and without a visit when only the day of the exam is known |

SOAP prose is never guessed into a coded fact here: the ETL reads the observations the enrichment already stored, through
the same rule as the charts (`app/lib/enrichment/in-force.ts`).

### Measurements: read them from `omop.v_measurement`

`MEASUREMENT` has no column to say that a value was read from text by rules or that nobody checked it. That is in
`omop.x_measurement_meta`, one row per measurement, and `omop.v_measurement` joins the two. **Use the view, and take the
metadata along in any export**: the bare table makes an unverified reading look like any other measurement.

| Column | Meaning |
| --- | --- |
| `origin` | `text-extraction` or `calculation` |
| `review_state` | `unverified` or `verified`; for a calculation, of its inputs |
| `group_ref` | joins the values of one event. Count events by it, not by rows |
| `component` | `systolic`, `diastolic` or `value` |
| `time_basis` | `encounter`, or `document-date` (the day written next to the result) |

- Ids do not change when a value is verified. A rejection removes every value of the event and the BMI that used it.
- A result copied into several notes is one event.
- A note blocked by the name protection still contributes its numbers: they carry no text.
- A row without its metadata, or whose concept or unit is not a standard one, stops the publication.
- Nothing appears before the notes are read: the automatic reading is off by default and old notes need
  `pnpm enrich:backfill`.

### What the protection does to a text

One pure function (`app/lib/privacy/protect.ts`, policy `union-v2`) is applied to
every section, in the coordinates of the original text, ranges united before
replacing:

| Range | Placeholder |
| --- | --- |
| CPF, CNS, phone, e-mail | `[REMOVIDO]` |
| full dates: `12/03/2026`, `2026-03-12`, `12 de março de 2026`, `março de 2026` | `[DATA]` |
| the patient's names (including merged cadastros) and dotted initials: `R.V.T.`, `R. Trindade` | `[PACIENTE]` |
| the registered contacts' names and dotted initials | `[CONTATO]` |
| the capitalised name after "nome social" or "prefere ser chamada de" | `[PESSOA]` |
| anything **either** NER model tagged as a person, widened to whole words | `[PESSOA]` |

Initials without dots are left alone, because they would be `HAS`, `IAM` or `MAS`.

"Doubt protects": the only clinical exception is a closed list of abbreviations (`P.A.`,
`F.C.`, `F.R.`, `H.D.A.`, `H.M.A.`, `H.P.P.`, `H.F.`, `A.P.`) before `:` or a number, for the patient whose
initials are the same. An exception enters only
with its reason, counter-example, aggregate evidence and a negative test, and
bumps `PRIVACY_POLICY_VERSION`. A composition is published **whole or not at
all**: one section without a valid answer from the service blocks the
composition (its previous version leaves the projection too).

A shape such as `PA 13/8` is not a date and stays; two-part dates (`12/03`) are
not masked for the same reason.

### Dates

Every event of one person moves by the **same private number of days**
(`soap_ehr_etl.person_date_shift`, never readable by consumers), so intervals and
order survive. The default range is 31 to 365 days, either direction, and the
wall-clock time is the clinic's (`getUiTimeZone`). These are defaults pending the
deployment decision on granularity and quasi-identifiers.

## Running the ETL

```bash
pnpm omop:etl plan               # counts and prerequisites; no writes, no model call
pnpm omop:etl plan --dry-run     # full rehearsal in memory with the real service; no writes
pnpm omop:etl run                # protect, publish in one transaction, verify before COMMIT
pnpm omop:etl verify             # the published snapshot against itself, and the source against it
```

Unknown commands or flags are refused. `DATABASE_URL`, `OMOP_DATABASE_URL` and
`NER_SERVICE_URL` are required for `run` and `plan --dry-run`; `plan` and
`verify` never call the service. Output and `etl_run.error_message` contain only
counts and fixed labels (`usage`, `configuration`, `source_read`,
`privacy_incomplete[:code]`, `privacy_violation`, `verification_failed`,
`publication_failed`, `database_error`, `already_running`, `unexpected`): never
text, names, identifiers, SQL or a driver message.

- **One executor per database** (a PostgreSQL advisory lock); a second `run` is
  refused with `already_running`.
- **No transaction is open during inference.** The service is called first, the
  database transaction after.
- **Reuse.** A note whose source content, cadastro names, policy version and
  accepted service builds are unchanged keeps its already protected text and is
  not sent to the service again. A legacy note (no sections) or one whose
  sections do not cover its text is never reused.
- **Publication** replaces the managed domains in one transaction, verifies
  (counts, links, columns that must stay empty, sections covering the text, a
  SHA-256 of the whole content) **before COMMIT**, and records success in the
  same transaction. A failed verification rolls back and leaves the visible
  generation exactly as it was; the failure is then recorded with its label.
- **Fail closed.** If every composition that needed inference is blocked (the
  service is down), the run fails and the previous generation stays. If only some
  are blocked, the rest is published and the blocked ones are counted in
  `coverage.blocked`. Before writing, the output is checked once more: protecting
  it again with the record's own names must change nothing.
- `verify` fails (`verification_failed`) if the published rows no longer match the
  digest recorded at publication, and reports separately how far the source has
  moved (`sourceSince`) without calling the service.
- `NER_SERVICE_URL` is a plain `http(s)` origin on the compose `ner` network
  ([ner/README.md](../ner/README.md)); the accepted service builds are pinned in
  `AUTHORIZED_NER_REVISIONS`.

### Private control data (`soap_ehr_etl`)

`source_key_map` (opaque random ids; the invalidation hash of each note),
`person_alias`, `person_date_shift`, `measurement_dependency` (which readings each
measurement rests on), `etl_run`, `schema_version`. **Back this
schema up with the clinical data**: without the maps and the shifts the
continuity of pseudonyms and dates across rebuilds is lost. Nothing in it is
readable by the MCP or by research users.

## Vocabulary boundary

The local stack includes only a bootstrap vocabulary sufficient for executable
tests:

- concept 0, no matching concept;
- 8507, Male;
- 8532, Female;
- 9202, Outpatient Visit;
- 32817, EHR; 32858, NLP; 32882, Standard algorithm from EHR;
- the 37 measurement and 17 unit concepts of `app/lib/enrichment/terminology.ts`, copied from
  the OHDSI vocabulary v5.0 27-FEB-26 (LOINC 2.80, SNOMED CT International 2025-02-01, UCUM 1.8.2).

This bootstrap is not a substitute for the OHDSI Standardized Vocabularies. A
real research environment must load a licensed Athena export, document its
version in `CDM_SOURCE`, review mappings (for example with Usagi), and run the
OHDSI Data Quality Dashboard before analysis or federation.

## Nightly job

`scripts/omop-nightly.sh` is a POSIX script for the Docker **host**. The app container has no Docker socket and no
part in it. It drives two services that exist only for this job (both off by default: `docker compose up -d` starts the
database and the app and nothing else):

- `soap-ehr-etl`, profile `etl`: its own stage of the `Dockerfile` (`target: etl`) with `tsx` and the ETL sources, which
  the production app image deliberately does not have. No port, no volume, 1 CPU, 1 GiB, read-only root, networks `data`
  and `ner` only. The app image (`runner` stage) is unchanged.
- `soap-ehr-ner`, profile `ner`, `restart: "no"`: started by the job and stopped by it.

```bash
OMOP_COMPOSE_ARGS="-f compose.yml" scripts/omop-nightly.sh run     # one night, by hand or from the scheduler
scripts/omop-nightly.sh check                                      # is the snapshot fresh? exit 0 ok, 1 late, 2 stale
```

`run` does, in order: take the host lock; stop an orphan NER left by a killed run; `plan` (no model, no write); **start
the NER only if `work.notesToProtect > 0`** and wait for its health check; `run`; `verify`; stop the NER if, and only if,
this job started it. A run is never skipped for lack of new text, because a removal or a policy change has to be applied
even then. If another process already runs the NER it is used and left alone. Every step is bounded in time.

| Exit | Meaning |
| --- | --- |
| 0 | night completed and the NER, if started, is stopped |
| 10 / 12 / 13 | plan / ETL run / verification failed (`etl_run.error_message` has the fixed label) |
| 11 | the NER was not healthy within `OMOP_NER_HEALTH_TIMEOUT` (180 s); it is stopped again |
| 14 | the run passed `OMOP_RUN_TIMEOUT` (3600 s) and its container was removed |
| 15 | the data was published but the NER this job started could not be stopped; the mark stays and the next run retries |
| 20 | another run is active (nothing was done; a second simultaneous trigger lands here) |
| 30 | interrupted (`SIGINT`/`SIGTERM`/`SIGHUP`): job container removed, own NER stopped, lock freed |

**State** is in `data/omop-nightly/` (`OMOP_NIGHTLY_STATE_DIR`, git-ignored): `status` (last attempt, last success, NER
mark), `log.jsonl` (one line per event: durations of plan, NER readiness, run and verify, peak memory in MiB of the NER and
of the job when a sample was taken, otherwise `unknown`), and `last-plan|run|verify.json`, the ETL's own count-only
reports. Nothing in them is text or an identifier, and the job never reads the NER container's log. Percentiles of the
durations are computed offline from `log.jsonl`.

**Freshness.** `check` compares the last success with `OMOP_LATE_AFTER_HOURS` (26) and `OMOP_STALE_AFTER_HOURS` (50):
late after one missed window, stale after two. These are conservative proposals to be agreed before activation. `check`
only reports; wiring its exit code to an alert belongs to the deployment. The MCP refuses a load older than 50 hours by
itself (`STALE_AFTER_HOURS`).

**Schedule (not activated).** Run it from the host's scheduler after the backup, with the timezone declared and clear of
the maintenance window, in the clinic's timezone (cron: `CRON_TZ=<zone>`), for example `30 3 * * *` running
`cd /var/www/apps/ehr.filipelopes.med.br && scripts/omop-nightly.sh run`.
Pick the hour only after confirming the backup and maintenance times. Disabling the entry changes no note and no
published row; the snapshot only ages.

**Manual run and recovery.**

- By hand: `scripts/omop-nightly.sh run` (same lock, same cleanup).
- A run that was killed without cleanup (power, `kill -9`) leaves `data/omop-nightly/lock` with a dead pid. The next run
  sees the pid is gone, takes the lock over, and stops the NER it had marked as started. The database's own advisory lock
  died with the connection, and it, not the host lock, is what guarantees a single publication.
- A lock whose pid is alive is never taken over. Remove `data/omop-nightly/lock` by hand only after confirming no run is
  active (`ps`, `docker ps`).
- Reprocessing by version needs no flag: a new `PRIVACY_POLICY_VERSION` or an accepted NER build changes the notes' hashes,
  so the next `plan` lists them in `notesToProtect`. There is no retry loop: a failed night is a failed night and the
  previous safe generation stays until the next window.

## Local execution

Start the shared PostgreSQL database and install the pinned CDM schema:

```bash
docker compose -f compose.yml -f compose.dev.yml --profile omop up -d \
  soap-ehr-db soap-ehr-omop-init
docker compose -f compose.yml -f compose.dev.yml up -d soap-ehr-ner   # the person-name service
```

Then run the commands above with
`DATABASE_URL="postgresql://clinic:<password>@127.0.0.1:5438/soap_ehr"`,
`OMOP_DATABASE_URL` set to the same value and `NER_SERVICE_URL` pointing at the
service (it publishes no port; from the host use `docker run -p 127.0.0.1:<port>:8080`
on the built image, or run the ETL inside the app container).

## Tests

`pnpm run test` runs the pure suites (`scripts/omop/*.test.ts`, `app/lib/privacy/*.test.ts`).
Two suites need a real service and are skipped otherwise:

- `app/lib/privacy/ner-client.integration.test.ts`: runs when `NER_SERVICE_URL` points at the service (set by `compose.dev.yml` for the app container).
- `scripts/omop/etl.integration.test.ts`: **deletes the managed `omop` tables.** It runs only when
  `INTEGRATION_DATABASE_URL` is on localhost, the database name ends in `_it` and
  `OMOP_ETL_TEST_RESET=yes`. It applies the schema with `scripts/ensure-omop-schema.sh`
  (needs `psql`) and uses synthetic data and a stand-in for the service.

## Not done yet (see the plan, step 4 onward)

A field for the social name in the registration (today only the cue in the text and the name
service protect it); the independent recall evaluation of the policy on new real notes; names in
ALL CAPS, which the models miss more often; scheduling the nightly job on the server and measuring it on the target
CPU (step 5, authorization needed); linking a
measurement to its `NOTE`; the OHDSI Data Quality Dashboard. Plugins and the export still
use the older `scrubClinicalText` rules, without the name service.
