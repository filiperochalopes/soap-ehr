# AGENTS.md

## Clinical Data Loss Guardrails

- Patient registration and SOAP/narrative note entry must never fail with the default red error screen while the user is typing.
- Any save, plugin, attachment, loader, or render failure that can be handled locally must surface as an in-app toast or panel message and preserve the current route context.
- Unsaved clinical text must be persisted continuously before network requests or navigation. The SOAP route uses encrypted local draft storage so refreshes, render failures, and accidental reloads can restore the draft.
- Do not use the browser-visible login token as a draft encryption key. The auth cookie is intentionally `httpOnly`; keep that boundary intact. Browser draft ciphertext may live in `localStorage`, with encryption keys managed separately by Web Crypto/IndexedDB.
- Clear clinical drafts only after a confirmed successful save or an explicit user discard action. Validation errors and backend failures must keep the draft intact.
- When adding new patient-facing clinical input surfaces, add the same autosave, before-unload protection, and recoverable error handling before shipping.

## Clinical data architecture — project defaults

- **openEHR is the clinical source of truth.** Keep identified, versioned compositions in `public`. Preserve the original note. Store valid extractions as separate, linked, structured observations from the start, not in a second editable facts store. Keep only review decisions in the review table, within the protected record.
- **Origin and review are independent.** Preserve the source version, section, exact span, extractor/version and time, or the inputs and formula for a calculation. Distinguish event time, documentation, extraction and review. Verification confirms transcription, not a new measurement. Do not double count an event or erase its secondary origin.
- **Review is optional, not a publication gate.** Include valid unverified observations by default in clinical charts, FHIR and the de-identified OMOP and MCP views. Always convey origin and review state. Let authorized clinicians inspect the exact evidence in the existing history panel and verify or reject in context. Withdraw rejected or superseded results and dependent calculations; preserve the audit trail. Never infer verification from age, display or reprocessing.
- **FHIR is an authorized interoperability projection** of the record, not another store. Preserve the distinction between the result's status, its origin and who reviewed it.
- **OMOP is the single de-identified, rebuildable analytical projection** in the same PostgreSQL database. No identified OMOP alongside it, no parallel de-identification replica. Treat pseudonymized data as sensitive. Rebuilding `omop` must never lose a clinical fact or review decision.
- **ETL transforms, never authors clinical data.** Keep sensitive mappings and run metadata private in `soap_ehr_etl`. The batch job calls the internal NER service before publishing. Fail closed on incomplete protection; never serve raw or stale invalidated data, log patient text or block saving care notes on enrichment, NER or ETL.
- **MCP is a read interface, not a repository.** Serve clinical history and measurements through restricted views with a dedicated read role. No fallback to identified tables, lookup keys or per-request NER. Resolve identity and scheduling outside the agent in an authorized workflow. Do not assume a nightly job protects fresh text sent elsewhere.
- **Qwen is an independent local research tool**, never a production or request dependency. Only reviewed, tested and versioned changes reach production. Use synthetic fixtures and aggregate metrics, not real records, for shared evidence.

These are design requirements, not a claim that legacy paths already comply. See [v0.4 delivery plan](docs/plano-v0.4.md) for the migration and acceptance tests.
