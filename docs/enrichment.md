# Measurements derived from notes

`soap-ehr` reads the measurements a clinician typed in the **Objective of a SOAP note** and stores them as structured
openEHR observations linked to that note. It is deterministic (rules, no model), runs after the note is saved and never
changes the note. The design rules are in [AGENTS.md](../AGENTS.md).

**State:** measurements and blood tests are read, stored, charted and reviewed in the patient's history, and served as FHIR
([below](#fhir)), in the de-identified OMOP projection ([omop.md](omop.md)) and through the MCP ([mcp.md](mcp.md)). Nothing
is in production and the automatic run is off by default (`ENRICHMENT_ENABLED=false`): with it off
and nothing stored, the screen is the same as before.

## What is read

| Kind | Accepted | Unit | openEHR archetype (revision checked) |
| --- | --- | --- | --- |
| Blood pressure | `PA 130x85`, `PA 13x8`, `cmHg` converted; both arms (`PA BD 136/84 BE 132/82`), never legs | mm[Hg] | `blood_pressure.v2` (2.0.17) |
| Weight | `Peso 72,5 kg`, grams converted | kg | `body_weight.v2` (2.1.12) |
| Height | `Altura 1,67 m`, `1m67`, `Alt 167` | cm | `height.v2` (2.1.1) |
| Body mass index | **calculated**, never read from the text | kg/m2 | `body_mass_index.v2` (2.1.0) |
| Heart rate | `FC 78`, `bpm`; `60bpm` right after the pressure | /min | `pulse.v2` (2.0.9) |
| Respiratory rate | `FR 16 irpm`, `IR 15 ipm`; the abbreviation **needs its unit** | /min | `respiration.v2` (2.0.12) |
| Oxygen saturation | `SpO2 97%`, `SatO2 97`; `Sat` **needs `%`** | % | `pulse_oximetry.v1` (1.1.6) |
| Waist circumference | `circunferência da cintura 92`; `CC` and `cintura` alone **need `cm`** | cm | `waist_circumference.v1` (1.0.5) |
| Abdominal circumference | `circunferência abdominal 104`; `CA` **needs `cm`** | cm | `body_segment_circumference.v1` (1.0.1), segment "Abdome" |
| Temperature (axillary) | `Tax 36,5`, `Temperatura 36,6 ºC`; `T` **needs `°C`**; never oral, rectal or tympanic | Cel | `body_temperature.v2` (2.1.11) |
| Capillary glucose | `HGT 110`, `glicemia capilar 98`, `dextro 54` | mg/dL | `laboratory_test_result.v1` (1.2.8) + `laboratory_test_analyte.v1` (1.2.3) |

The nodes in `app/lib/enrichment/catalog.ts` were compared with the ADL published in the openEHR CKM at those
revisions. Waist and abdomen are separate series and are never merged.

Not read, on purpose: ankle-brachial index, hip, head circumference, mean arterial pressure, a written BMI, body
composition, the rate or pressure of an ECG, Holter, echocardiogram or MAPA, and anything in a narrative note or in
another section.

### Blood tests

HbA1c, glucose, total/LDL/HDL cholesterol, triglycerides, creatinine, urea, sodium, potassium, uric acid, AST, ALT, GGT,
TSH, free T4, haemoglobin, haematocrit, MCV, leukocytes, platelets, ferritin, vitamin B12, vitamin D and total PSA, each an
analyte of `laboratory_test_result.v1`.

- Read only inside a **dated** block, `Lab (12/03/2026) Hb 13,6 ... LDL 97`, up to the next kind of exam. No date, an
  impossible one or one after the consultation: no result.
- The clinical time is the **date of the test**, marked `document-date`; its hour (midday UTC) means nothing and is not shown.
- What is also measured in urine is not read after `EAS` or `urina`. A unit that is not the test's leaves it out. The same
  test twice on one day with different values is left out.
- Written without a unit, a value is taken in the unit of the table in `catalog.ts`, which is how the notes are written.
- The same result copied into several notes is **one** point. Rejecting it withdraws every copy.
- CRP is not read: the notes use mg/dL and mg/L without always saying which.

### When a number is left out

The extractor prefers missing a reading to inventing one. It leaves out, and counts by kind and reason:

- `ambiguous`: the label or unit admits another reading (`FR 18` may be the rheumatoid factor, `CA 125` is a tumour marker);
- `context`: the words around it say it is a target, somebody else's, reported, or from another day or place (`em casa`,
  `ontem`, `última consulta`, `12/03:`, `meta`, `mãe com`, `refere`);
- `implausible`: outside the technical limits. They reject impossible numbers, not abnormal ones.

Ranges (`FC 60-100`) and lists (`HGT 110, 130, 150`) are not readings.

### Quality on real notes

Measured on 24/12/2026 with the Objective of 299 current notes (text only, no identifier; 3 more that mentioned a name were
never exported). The rules were written looking at 200 of them, then frozen, and the other 99 were read once:

| Blind sample, frozen rules | Readings | Wrong value | Doubtful date |
| --- | --- | --- | --- |
| Vital signs and body measures | 233 | 0 | 0 |
| Blood tests | 787 | 1 (the 25 of `Vitamina D3 25-OH` read as the result) | 10, all in one note |

Both errors were then fixed, so this sample is no longer blind. Limits of this evidence: one author's way of writing, one
reviewer (the agent, not the clinician), notes of the same patient may be on both sides, and recall was not counted
exhaustively: values without a label (`61kg`) or in an undated block are known to be missed.

## How it is stored

One enrichment composition per note, versioned, with one `OBSERVATION` per reading (template
`soap-ehr.template.note-enrichment.v1`). Each observation carries, in a local `extraction_provenance.v1` CLUSTER inside
the archetype's protocol: origin (`text-extraction` or `calculation`), extractor and version, processing time, basis of
the clinical time, and the source section and `[start, end)` range in UTF-16 units. A `LINK` points at the exact note
version. **The snippet is not copied**; the note is the only place that has it.

- The time of a reading is the encounter's, marked `encounter`: the note does not give another one.
- The author is a technical user (`EXTRACTOR`/`NA`), inactive, with no token. It is not a clinician.
- The composition has no appointment and is not a note: history, FHIR, MCP, export and the OMOP ETL select notes by
  template (`NOTE_TEMPLATE_IDS`), so it never appears as one.
- Reading is strict: content this template would not have written is refused as a whole and counted as unreadable.

**Identity.** The id of an observation is derived from the note version, section, range, kind, value and time. Running
again changes nothing. A newer rule that only moves the borders keeps the observation and its decision, so a rejected
reading does not come back; one that reads another value makes a new, unreviewed observation. Another version of the note
always makes new observations. A reading that matches two earlier ones is left out and counted as a conflict.

**BMI** is calculated only from the single weight and the single height of the same note, at full precision, and points at
both. It is never reviewed itself: it is `verified` when both inputs are, and it disappears with either of them.

## What is in force

`getPatientMeasurements` (`app/lib/enrichment/measurements.server.ts`) is the only reader for the
screen and FHIR; the nightly OMOP load applies the same pure rule (`in-force.ts`) to its own snapshot. It returns unverified readings
by default, with their state, and leaves out what was rejected, what came from a note version that was corrected, and any
calculation that depended on either. `unreadable` above zero means the series may be incomplete and has to be shown.

A decision is recorded with `recordExtractionReview`. It is refused (`source_changed`) as soon as the note is corrected,
even before the enrichment is processed again, and (`not_reviewable`) for a calculated value.

## On screen

The history tab shows one chart per kind (`app/components/workspace/measurements-section.tsx`), loaded from
`/patients/:id/measurements` apart from the note: a failure there shows a notice and never touches the text being written.
A point that nobody verified has a thin dashed ring, which says nothing about the value; there are no reference ranges.
Selecting it, also by keyboard, shows the value, the exact words of the note and **Verificar** / **Rejeitar**. "Ver na nota"
scrolls the history to the words, even with that section filtered out. Without the exact source on screen nothing can be decided.

## Running it

```bash
pnpm enrich:backfill                        # rehearsal: reads everything pending, writes nothing (the default)
pnpm enrich:backfill --apply --limit 20     # writes, at most 20 notes
pnpm enrich:backfill --apply                # writes everything pending
```

The report has only counts: notes by outcome, and per kind what was created, kept, replaced, in conflict or left out.
Exit 1 means some note failed. Each note is one transaction and is marked in `EnrichmentMark` when done, so an interrupted
run is resumed by running it again. A note that fails is tried three times and then only again when the rules change.

With `ENRICHMENT_ENABLED=true`, each SOAP note saved in the interface is processed right after its commit, in the
background: it cannot delay or fail the save. Imported notes, and one lost to a restart, wait for the backfill.

**To undo:** set `ENRICHMENT_ENABLED=false`. Existing notes are not affected in any case. Changing a rule requires a new
version in `VITALS_EXTRACTOR` (or `BMI_FORMULA`), which makes every note pending again.

## FHIR

`GET /fhir/Observation?patient={id}` returns what is in force, from the same reader as the charts, newest first. Nothing is
stored as FHIR. It needs a `full` token, like the rest of the API. The Objective of a note as text keeps its own id
(`soap-observation-*`) and contract.

| Question | Answer in the resource |
| --- | --- |
| Was it checked? | `status`: `preliminary` until a clinician verifies the transcription, then `final`. Search returns both unless `status` is given |
| Where did it come from? | extension `capture-origin`: `text-extraction` or `calculation`. Verifying does not change it |
| Exact review state | extension `extraction-review`; for the BMI, `input-review` (verified only when weight and height are) |
| A client that ignores extensions | still gets `preliminary` and a sentence in `note` |
| Who did what | `GET /fhir/Provenance?target=Observation/{id}`: one for the software, one per human decision |

- **Versions.** `meta.versionId` is 1 plus the number of decisions. `/_history/{n}` rebuilds any of them from the trail.
- **Withdrawal.** Rejected, replaced or read from a note that was corrected: out of the search, and `410 Gone` by id. If it
  had been `final` and was then rejected, the read answers `entered-in-error` **without the value**. A client that keeps
  copies has to read by id again, or search again, to learn of it: there is no notification.
- **Gaps.** A `warning` OperationOutcome in the Bundle says how many notes were not read.
- **Addresses.** The definitions live under `https://ehr.filipelopes.med.br/fhir` (`FHIR_CANONICAL_BASE`) and are served at
  those same addresses. They are permanent once published.
- **Codes** are in `app/lib/enrichment/terminology.ts`, each looked up in the OHDSI vocabulary of 27-FEB-26. Reviewed by
  the clinician on 25/12/2026 ([page and answers](labs/auditoria-codigos)). Some say more than the text because they hold
  for every note of this clinic: glucose is **fasting**, temperature is **axillary**, the waist is taken **midway between the
  lowest rib and the iliac crest**, LDL is **calculated**, vitamin D is **D3**. A reading that says otherwise (rectal
  temperature, a tolerance test, D2) is not read. Abdomen and hematocrit use SNOMED CT: for hematocrit, every LOINC term
  names a method the note does not state.

To check the resources with the official validator (synthetic data, nothing leaves the machine but the download of public
packages):

```bash
FHIR_EXAMPLES_DIR=/tmp/fhir node --import tsx --test app/lib/fhir/measurement.test.ts
mkdir -p /tmp/ig && cp /tmp/fhir/conformance-*.json /tmp/ig/
java -jar validator_cli.jar /tmp/fhir -version 4.0.1 -tx n/a -ig /tmp/ig   # 7.0.10: 50 resources, 0 errors
```

Without a terminology server the validator does not check the codes themselves; that was done against the OHDSI vocabulary.

This material contains content from LOINC (http://loinc.org), copyright Regenstrief Institute, Inc. and the LOINC Committee,
available at no cost under the license at http://loinc.org/license.
