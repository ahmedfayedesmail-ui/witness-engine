# WITNESS Process Insights — evidence-linked, plain-language reporting

## Purpose

The `insights` command is a first step toward making Process Mining usable without requiring the operator to learn process-mining terminology first. It converts already-computed WITNESS aggregate analysis into localized action cards. It deliberately does not attempt to discover process facts that are not present in the source reports.

## Usage

```sh
node ./bin/witness.js process insights \
  --analysis ./examples/sample-insights-current-analysis.json \
  --conformance ./examples/sample-insights-conformance.json \
  --drift ./examples/sample-insights-drift.json \
  --output ./insights-ar.json --locale ar
```

Supported locales are `en`, `es`, and `ar`. `--minimum-cases` accepts 1–100000 and defaults to 10. The current thresholds are conservative starting points, not statistically validated universal defaults. They must be evaluated against an application-specific representative corpus and reviewed by process owners before production use.

## Current insight rules

| Insight | Trigger | Interpretation guard |
|---|---|---|
| Data-quality blocker | Source analysis is non-comparable | Suppresses operational conclusions.
| Small sample | Case count is below `minimum-cases` | Reports insufficient coverage; recurring-pattern heuristics are withheld.
| Repeated-activity pattern | At least 20% of cases repeat an activity and sample meets minimum | Repetition is not automatically an error; it may be legitimate.
| Long-tail cycle time | P95 is at least twice P50 and sample meets minimum | Describes spread, not root cause.
| Dominant path | Most common path is at least 60% and there is more than one variant | Dominance does not imply quality or risk.
| Long-tail transition wait | Recurring transition has at least the minimum sample and P95/P50 at least 2 | Wait may reflect calendars, business hours or timestamps, not only queueing.
| Conformance deviation | A comparable conformance report has deviating cases | Applies only to the supplied reference model and its documented checker.
| Cohort performance difference | At least the minimum cases in both cohorts and median cycle-time difference at least 50% | Descriptive association; not causal effect.
| Variant drift | A comparable drift report has at least one changed entry | A change is not automatically a regression.

## Evidence and trust contract

- The report contains stable insight IDs and JSON-path-like source paths for every factual card.
- Input reports must use expected versioned schemas and explicit comparability flags. Comparable report summaries are checked for internal consistency.
- Stable SHA-256 fingerprints bind the report to the objects actually supplied. The fingerprint does not authenticate who created the source file.
- Raw case IDs are not copied into insight cards. Aggregate activity labels may appear in a transition insight because they are needed to locate the process step; treat output files with the same access policy as the source analysis.
- Non-comparable analysis suppresses operational-pattern conclusions. A non-comparable optional conformance or drift report produces a warning and lowers overall evidence status.
- No model call is made. The same validated inputs and options must produce byte-stable JSON content.
- A performance difference or repeated activity is not causal proof. Recommendations ask an operator to investigate rather than claim a cause.

## Limits

This is a local deterministic rules layer, not a conversational agent, a complete process advisor, or a UI experience. It does not automatically infer business semantics, fetch operational data, establish true business-case identity, or generate a process model. The existing native conformance method validates activity membership, start/end boundaries and adjacent transitions; it is not Petri-net token replay or optimal alignment. Threshold selection needs evaluation on representative, permissioned data.

## Synthetic demonstration

The `sample-insights-*` event log, analysis, conformance, drift and Arabic report files form one reproducible synthetic example. The sample has 20 cases, and includes five cases with a repeated payment activity, two long-duration cases, five transition deviations and a new path variant relative to the baseline. It demonstrates the output shape and evidence links, not a live application outcome.
