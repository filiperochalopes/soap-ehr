# Measurements derived from notes

`soap-ehr` reads the measurements a clinician typed in the **Objective of a SOAP note** and stores them as structured
openEHR observations linked to that note. It is deterministic (rules, no model), runs after the note is saved and never
changes the note. The design rules are in [AGENTS.md](../AGENTS.md).

**State:** the extractor, the storage, the reader and the review service exist. No screen, FHIR resource, OMOP table or
MCP tool uses them yet, and the automatic run is off by default (`ENRICHMENT_ENABLED=false`).

## What is read

| Kind | Accepted | Unit | openEHR archetype (revision checked) |
| --- | --- | --- | --- |
| Blood pressure | `PA 130x85`, `PA 13x8`, `cmHg` converted | mm[Hg] | `blood_pressure.v2` (2.0.17) |
| Weight | `Peso 72,5 kg`, grams converted | kg | `body_weight.v2` (2.1.12) |
| Height | `Altura 1,67 m`, `1m67`, `Alt 167` | cm | `height.v2` (2.1.1) |
| Body mass index | **calculated**, never read from the text | kg/m2 | `body_mass_index.v2` (2.1.0) |
| Heart rate | `FC 78`, `bpm` | /min | `pulse.v2` (2.0.9) |
| Respiratory rate | `FR 16 irpm`; the abbreviation **needs its unit** | /min | `respiration.v2` (2.0.12) |
| Oxygen saturation | `SpO2 97%`, `SatO2 97`; `Sat` **needs `%`** | % | `pulse_oximetry.v1` (1.1.6) |
| Waist circumference | `circunferência da cintura 92`; `cintura` alone **needs `cm`** | cm | `waist_circumference.v1` (1.0.5) |
| Abdominal circumference | `circunferência abdominal 104`; `CA` **needs `cm`** | cm | `body_segment_circumference.v1` (1.0.1), segment "Abdome" |
| Temperature | `Tax 36,5`, `Temperatura 36,6 ºC`; `T` **needs `°C`** | Cel | `body_temperature.v2` (2.1.11) |
| Capillary glucose | `HGT 110`, `glicemia capilar 98`, `dextro 54` | mg/dL | `laboratory_test_result.v1` (1.2.8) + `laboratory_test_analyte.v1` (1.2.3) |

The nodes in `app/lib/enrichment/catalog.ts` were compared with the ADL published in the openEHR CKM at those
revisions. Waist and abdomen are separate series and are never merged.

Not read, on purpose: laboratory results, HbA1c, venous glucose, ankle-brachial index, hip, head circumference, mean
arterial pressure, a written BMI, `CC` (it does not say which circumference), and anything in a narrative note or in
another section.

### When a number is left out

The extractor prefers missing a reading to inventing one. It leaves out, and counts by kind and reason:

- `ambiguous`: the label or unit admits another reading (`FR 18` may be the rheumatoid factor, `CA 125` is a tumour marker);
- `context`: the words around it say it is a target, somebody else's, reported, or from another day or place (`em casa`,
  `ontem`, `última consulta`, `12/03:`, `meta`, `mãe com`, `refere`);
- `implausible`: outside the technical limits. They reject impossible numbers, not abnormal ones.

Ranges (`FC 60-100`) and lists (`HGT 110, 130, 150`) are not readings.

**The quality on real notes has not been measured.** The tests are synthetic. Precision and recall per kind on an
independent annotated sample are a condition to turn a kind on.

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

`getPatientMeasurements` (`app/lib/enrichment/measurements.server.ts`) is the only reader. It returns unverified readings
by default, with their state, and leaves out what was rejected, what came from a note version that was corrected, and any
calculation that depended on either. `unreadable` above zero means the series may be incomplete and has to be shown.

A decision is recorded with `recordExtractionReview`. It is refused (`source_changed`) as soon as the note is corrected,
even before the enrichment is processed again, and (`not_reviewable`) for a calculated value.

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
