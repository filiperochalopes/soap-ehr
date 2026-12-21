# OMOP analytical projection

`soap-ehr` uses OMOP CDM 5.4.2 as the **single de-identified, rebuildable**
research projection. The clinical source of truth remains the canonical tables in
the PostgreSQL `soap_ehr` database. The CDM lives in the `omop` schema and the
private ETL control data in `soap_ehr_etl`; no web request reads from either and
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

`MEASUREMENT` (and the other clinical domains) are not populated yet: they
depend on the structured observations of steps 7 to 9 of the plan. SOAP prose is
never guessed into a coded fact.

### What the protection does to a text

One pure function (`app/lib/privacy/protect.ts`, policy `union-v1`) is applied to
every section, in the coordinates of the original text, ranges united before
replacing:

| Range | Placeholder |
| --- | --- |
| CPF, CNS, phone, e-mail | `[REMOVIDO]` |
| full dates: `12/03/2026`, `2026-03-12`, `12 de março de 2026`, `março de 2026` | `[DATA]` |
| the patient's names (including merged cadastros) | `[PACIENTE]` |
| the registered contacts' names | `[CONTATO]` |
| anything **either** NER model tagged as a person, widened to whole words | `[PESSOA]` |

"Doubt protects": there are no clinical exceptions yet. An exception enters only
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
`person_alias`, `person_date_shift`, `etl_run`, `schema_version`. **Back this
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
- 32817, EHR.

This bootstrap is not a substitute for the OHDSI Standardized Vocabularies. A
real research environment must load a licensed Athena export, document its
version in `CDM_SOURCE`, review mappings (for example with Usagi), and run the
OHDSI Data Quality Dashboard before analysis or federation.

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

Read-access lockdown of the legacy tables and the dedicated read role; the
same-transaction revocation of a sensitive change in the clinical record; the
extended cadastro (initials, social name); the independent recall evaluation of
the policy; the nightly orchestrator (step 5); the restricted views and the MCP
contract change (step 6); `MEASUREMENT` (steps 7 to 9).
