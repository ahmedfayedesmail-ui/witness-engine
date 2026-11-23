# WITNESS Process Readiness Gate v1

## Why it exists

A structurally valid event log is not automatically representative of a full business process, and a large data set is not automatically suitable for every inference. This command provides an explicit, machine-readable gate before downstream plain-language insights or comparison are relied upon.

## Command

```sh
node ./bin/witness.js process readiness \
  --input ./examples/event-log.json \
  --model ./examples/reference-model-orders.json \
  --output ./readiness-report.json \
  --locale ar
```

Options:

- `--input`: `witness-process-event-log.v1` JSON.
- `--model`: optional `witness-process-reference-model.v1` JSON declaring activities, adjacent transitions, start activities, and end activities.
- `--output`: a new report path. Existing reports are not overwritten without `--force`; inputs cannot be used as output targets.
- `--locale en|es|ar`: localized summary/check language.
- `--min-events`, `--min-cases`, `--min-activities`: configurable exploratory sample thresholds; defaults are 30 events, 10 cases, and 2 distinct activities.
- `--min-boundary-coverage`: the fraction of cases whose first and last recorded activities match the declared model boundaries; defaults to `0.95`.

## Status contract

- `BLOCKED_NON_COMPARABLE`: structural, timestamp, ordering, or extraction quality does not permit comparable analysis. Exit code `10`.
- `REVIEW_REQUIRED`: data are structurally comparable, but the configured exploratory sample threshold or supplied model-boundary coverage needs review. Exit code `9`.
- `READY_FOR_EXPLORATORY_ANALYSIS`: structural validation and configured sample thresholds pass. Exit code `0`.

No status means production-ready, audit-certified, or decision-grade. The report permanently states `productionReady: false`.

## What the boundary check proves—and does not prove

When a reference model is supplied, WITNESS checks whether the first and last recorded activity of each case belong to that model's allowed start/end activity sets. If all cases match, this means only that *recorded boundaries agree with the supplied model*. It does not prove that the export includes every event, that the chosen model is correct, that each case correlation is correct, or that intermediate events were not lost.

Without a reference model, lifecycle scope is `UNVERIFIED`. Analysis may still be useful for exploration, but the system does not authorize end-to-end lifecycle or end-to-end cycle-time claims. The cycle-time metric still means the span between the earliest and latest *recorded* timestamps for a case.

## Evidence, privacy, and source claims

The report includes a deterministic fingerprint of the input object and only aggregate counts; it does not include raw case identifiers. It distinguishes source metadata presence from authentication. A source hash or adapter name in a file is declared metadata: this CLI alone cannot cryptographically authenticate who produced it or prove that extraction was complete. Such claims require a trusted connector contract, independently verifiable provenance, and source-side coverage evidence.

## Downstream policy

The readiness report is a separate gate; it does not silently modify an event log, baseline, allowlist, or source file. Consumers should honor its flags:

- `exploratoryAnalysisAllowed`: false for non-comparable data.
- `automatedOperationalPatternInsightsAllowed`: true only for `READY_FOR_EXPLORATORY_ANALYSIS`.
- `endToEndLifecycleCompletenessEstablished`: always false until a future source-specific completeness protocol proves more than the event log can show.
- `productionReady`: always false.

## Limitations

This is a conservative eligibility assessment, not a complete statistical power calculation, source-system completeness proof, causal analysis, Petri-net replay, or universal process model validator. Sample thresholds must be calibrated to the business domain and validated against representative, authorized data before production use.
