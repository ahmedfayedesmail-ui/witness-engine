# Automatic mapping validation plan — before production

This plan deliberately separates a promising heuristic from a production-grade auto-ingestion feature. The current v0.11.0 tests prove deterministic behavior on synthetic fixtures, not a measured false-positive rate across enterprise systems.

## Corpus design

Start with 8–12 authorized, representative source applications/processes, as required by the WITNESS real-world validation approach; expand to 20+ before broad compatibility claims. Include multiple export styles from ERP/procurement, order management, ticketing/case management, finance/invoicing, CRM/service operations and workflow systems. Include CSVs from more than one locale and with distinct header conventions; include files with missing rows, reused IDs, event IDs, business statuses, timestamps without zones, alternate date formats, multilingual values, malformed quoting and similar-looking but semantically wrong columns.

For every fixture, have a reviewer label the real case/instance key, activity/event type, event timestamp, optional event identity and source ordering field. Store the labels and fixture hash as a reviewed ground-truth manifest, not embedded raw production data.

## Metrics

Measure per-field precision and recall, end-to-end exact-mapping precision, fraction routed to review, invalid-import block rate, data-quality warning recall, latency, peak memory, and whether outputs disclose uncertainty. Report results separately by system, locale, format and data-quality class. Do not aggregate away an unsafe result for one class with high accuracy elsewhere.

## Proposed promotion gates

These are proposed engineering gates and have not yet been met:

1. Zero incorrect *automatic* case/activity/timestamp mappings in the held-out validation corpus. If a single confidently accepted mapping is wrong, tighten the threshold or require review for that segment.
2. All low-confidence, ambiguous, insufficient-sample, timezone-incomplete, sampled-empty-required-field and technically ambiguous timestamp-label fixtures stay out of automatic import. The automatic import command must validate the full file before writing output so defects outside the profiling sample cannot pass the import route.
3. Repeated runs on identical source bytes yield identical recommendations and hashes.
4. Changed source bytes invalidate the old recommendation, including BOM/encoding/line-ending changes.
5. No raw cell values or secrets appear in mapping reports, logs or errors.
6. Resource-bound tests cover the maximum event count and maximum byte budget without silently truncating rows.
7. Independent review signs off on the ground-truth manifest and acceptance report.

Precision is prioritized over the auto-map rate. A lower auto-map rate with no observed false automatic mappings is preferable to an attractive but unsafe one-click rate.

## Scope limits

CSV v0.11.0 is case-centric. It cannot infer arbitrary source semantics and does not automatically import direct databases, APIs, SAP/ERP connectors, XES, or all OCEL formats. Such adapters need separate source contracts, credentials/security policy, pagination/change semantics, privacy review, source fingerprints, ground-truth fixtures and capability-specific tests. Object-centric data must retain event-object and object-object relationships; it must not be forced into a case-centric model without an explicitly chosen object type/projection.


## Additional semantic guard from v0.13.0

Adversarial synthetic testing found that `Created At`, `Database Timestamp`, and `Ingestion Timestamp` could receive high structural scores despite not proving that they describe the time a business activity occurred. The mapper now routes configured row-lifecycle/system-processing timestamp labels to review. This closes the known synthetic cases, not every possible paraphrase or source-system convention. See `AUTO-MAPPING-SEMANTIC-SAFETY.md` and the labelled `benchmarks/auto-mapping-corpus.js`.
