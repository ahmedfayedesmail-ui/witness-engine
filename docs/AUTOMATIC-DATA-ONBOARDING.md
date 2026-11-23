# WITNESS Automatic Data Onboarding — v0.13.0

## Purpose

WITNESS should hide Process Mining mechanics from the usual user. They should provide a source export and receive a safe recommendation, not be expected to know what a case ID, activity, timestamp or object-centric relationship means. This increment implements the first **CSV onboarding slice** of that UX goal. It is not a universal connector or a claim that every arbitrary source can be inferred without supervision.

## User flow

1. `suggest-csv-mapping` inspects a bounded CSV file, auto-detects comma/semicolon/tab/pipe from the header when the delimiter is not specified, validates row shape, and profiles up to 10,000 sampled rows (5,000 by default).
2. It ranks candidate case, activity and timestamp columns using a combination of multilingual header aliases and value-shape evidence. Optional event-ID and source-sequence columns may also be suggested.
3. If all required role scores are high, top choices are distinct, alternative columns are sufficiently separated, at least 10 rows are sampled, and at least 95% of sampled timestamps are timezone-explicit, it emits `AUTO_MAP_HIGH_CONFIDENCE`.
4. Otherwise it emits a `REVIEW_REQUIRED` or `INSUFFICIENT_EVIDENCE` report with explicit blockers and candidate explanations. Technical lifecycle timestamps (for example `Created At`, `Database Timestamp`, `Ingestion Timestamp`, or `Last Modified`) are never enough to authorize automatic event-time mapping. Sampled blank case/activity/time values also block automatic mapping.
5. `import-csv-auto` re-reads the exact source file and compares SHA-256 before mapping, then recomputes the recommendation from those exact bytes rather than trusting editable report fields. It refuses a changed source or a modified mapping report. It parses and analyzes all rows before publication; if full-file process analysis is non-comparable, no automatic-import output is written.
6. The resulting event log preserves source column mapping, source SHA-256 and mapping recommendation metadata; the regular process analyzer still decides comparability based on event data quality.

## One-command guided experience

For customers who do not want to learn process-mining mechanics, the integrated CLI offers a single guarded path for CSV input:

```sh
node ./bin/witness.js process auto \
  --input ./examples/sample-auto-mapping.csv \
  --output ./process-report.json \
  --summary-output ./process-summary.txt \
  --locale en
```

The command creates one `witness-process-automatic-analysis.v1` JSON report containing the source fingerprint, mapping evidence, process analysis, readiness assessment, and localized insights. Optional `--summary-output` writes a separate localized human-readable `.txt` summary with coverage, top findings, and next steps, without copying case-level event rows. It validates the current source bytes and re-computes the mapping before analysis. If mapping confidence is insufficient, it writes a `REVIEW_REQUIRED` report without analyzing the events. A comparable but small dataset can still require review; the report never certifies production readiness or proves complete business lifecycle coverage. Exit code `0` means ready for exploratory analysis, `9` means review is required, and `10` means the data is non-comparable.

## Commands

WITNESS CLI:

```sh
node ./bin/witness.js process suggest-csv-mapping \
  --input ./examples/sample-auto-mapping.csv \
  --output ./mapping-suggestion.json

node ./bin/witness.js process import-csv-auto \
  --input ./examples/sample-auto-mapping.csv \
  --mapping ./mapping-suggestion.json \
  --output ./event-log.json

node ./bin/witness.js process analyze \
  --input ./event-log.json \
  --output ./process-analysis.json
```

In the current isolated working-copy integration, the actual WITNESS entry point is wired to these commands as `witness process suggest-csv-mapping ...` and `witness process import-csv-auto ...`. The live branch HEAD was independently checked as `ced8381f4a402f7041ff7c67262f616408993cf6`; the downloaded ZIP itself has no `.git` metadata, so re-confirm the branch and HEAD in a real Git checkout before committing.

## Safety and trust contract

- No row values are written into the mapping report. The report contains headers, aggregate profiles, ranked suggestions, confidence scores and reason codes.
- The source bytes are bounded to 100 MiB and 250,000 data rows; the analysis profile is bounded to 10,000 rows. Input must be a regular non-symlink file and valid UTF-8.
- Delimiter detection is header-based. If the header does not uniquely identify a separator, detection fails closed and asks for an explicit delimiter.
- Automatic mapping is limited to role selection; it does not prove that the chosen identifier actually represents the business-process case. A structurally convincing file can still be semantically wrong.
- Timezone-naive timestamps are never auto-import eligible. Row-lifecycle labels that may mean database/ingestion time rather than business event time also require review. No dates, event order or source values are invented.
- A source fingerprint is a content identity check, not a digital signature and not proof of who created the source.
- The decision uses deterministic aliases and aggregate value statistics, not an ML model or a language-agnostic guarantee. Aliases currently include common English, Spanish and Arabic headers; other locales can be handled by data-shape signals, but ambiguous semantics require user review.
- Automatic import is not yet implemented for XES, OCEL XML/SQLite/CSV/Parquet, database connectors, SAP, ERP APIs, streaming events, or application-specific payloads. Those need separate adapters and conformance tests.

## Why this follows the Process Mining foundations

The classic event-log minimum described by Celonis is CaseID, Activity and Timestamp. The mapper aims to identify those structural fields while being conservative when evidence is weak. OCEL 2.x represents richer events, objects and their relationships; this CSV mapper does **not** flatten or claim object-centric compatibility. The OCEL object model remains a separate adapter path that requires explicit object type semantics.

References:

- Celonis Event Logs (File Upload): https://docs.celonis.com/en/event-logs--file-upload-
- OCEL 2.0/2.1 specification overview: https://www.ocel-standard.org/specification/overview/
- OCEL 2.1 CSV format: https://www.ocel-standard.org/specification/formats/csv/

These sources support design requirements, not feature parity claims.

## Acceptance criteria for promoting this slice

- Tests cover each supported delimiter, multilingual aliases, source mutation after mapping, small samples, ambiguous fields, missing timezone offsets, row-width corruption, invalid UTF-8, source overwrite prevention and no raw cell leakage.
- CLI tests invoke the integrated `bin/witness.js process` entry point and cover analysis, source-overwrite protection and automatic mapping.
- The feature is integrated in an isolated source working copy and its focused tests were rerun there. The ZIP has no `.git` metadata, so exact-branch diff/status and acceptance must still be verified in a genuine Git checkout.
- Before production use, evaluate false-positive mapping rates with a representative and held-out corpus across exports from several systems, locales, header conventions and data quality conditions. The 24-fixture synthetic benchmark is not a real-world accuracy estimate.


## v0.13.0 semantic safety update

The current mapper adds `TEMPORAL_SEMANTICS_AMBIGUOUS` for technical timestamp labels and requires sampled completeness of case ID/activity/timestamp. The automatic CLI also validates the full event log before writing; a defect beyond the profiling sample cannot become an imported-but-non-comparable log through the automatic route. The labelled synthetic benchmark has 24 fixtures and zero false automatic acceptances for that set only. See `AUTO-MAPPING-SEMANTIC-SAFETY.md`; no production accuracy claim is made.
