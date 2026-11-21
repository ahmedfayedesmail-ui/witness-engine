# Process model discovery (Phase F)

`witness process discover-model` turns a comparable process analysis into a structural description of the observed process: which activities branch, where paths merge, which steps repeat, which activities form cycles, and which activities cannot reach an outcome.

## What already existed

`witness process analyze` already emits `processModel`: activities with event, case, start and end counts, plus directly-follows transitions with frequency, case count and waiting-time percentiles. Conformance (`witness process conformance`) checks event logs against a hand-written `witness-process-reference-model.v1`. The optional Rust4PM adapter can return an upstream DFG artifact. None of these reported model structure or produced a reference model from observations. Discovery builds on the existing `processModel` and does not recompute it from events.

## Command

```sh
node ./bin/witness.js process discover-model \
  --input ./analysis.json \
  --output ./model.json \
  --reference-model-output ./candidate-model.json \
  --min-transition-cases 2 \
  --min-transition-share 0.05
```

- `--input`: a `witness-process-analysis.v1` file from `analyze` or `analyze-run`.
- `--min-transition-cases` (default 1) and `--min-transition-share` (default 0, range 0–1): a transition is kept only when it occurs in at least that many cases and that share of cases. Everything else is listed under `rareTransitions`; nothing is dropped silently.
- `--reference-model-output`: optional. Writes the kept structure as a `witness-process-reference-model.v1` candidate that `conformance` accepts.
- Existing outputs are not replaced without `--force`, and outputs may not alias the input.

Exit codes: `0` model discovered; `10` the analysis is not comparable, so the report is a diagnostic with no model or candidate; `2` invalid input or options.

## Output contract (`witness-process-model-discovery.v1`)

| Field | Meaning |
|---|---|
| `source` | Analysis schema, runId, SHA-256 fingerprint of the analysis, `activityLabelPolicy`, `semanticScope` |
| `coverage` | Total cases, transition occurrences kept vs total, rare transition count |
| `model.activities` | Counts plus sorted `successors` and `predecessors` within the kept structure (self-loops excluded) |
| `model.transitions` | Kept transitions with frequency, case count, case share and waiting time |
| `model.startActivities` / `endActivities` | Observed boundaries with case counts and shares |
| `structure.branchPoints` / `mergePoints` | Activities with two or more distinct successors / predecessors |
| `structure.selfLoops` | Activities observed directly following themselves |
| `structure.cycles` | Strongly connected groups of two or more activities (rework loops) |
| `structure.unreachableFromStart` / `noPathToEnd` | Activities the kept structure cannot reach from a start, or from which no end is reachable |
| `complexity` | Counts and density (kept transitions / activities²) |
| `referenceModelCandidate` | Present when at least one transition is kept; `discovery.reviewStatus` is always `UNREVIEWED_CANDIDATE` |

Output is deterministic: lists are sorted by activity name, and the same analysis always yields the same report.

## Limits

At most 1,000 activities and 20,000 transitions per analysis; larger inputs fail with `MODEL_ACTIVITY_LIMIT_EXCEEDED` / `MODEL_TRANSITION_LIMIT_EXCEEDED`. At most 500 rare transitions are listed; `coverage.rareTransitionsTruncated` says when more exist. Cycle detection is iterative and does not depend on stack depth.

## What the model does not establish

- A directly-follows model cannot tell exclusive choice from concurrency or interleaving. It is not a Petri net, BPMN model or process tree.
- It describes the supplied observations only. An unobserved path is not impossible, and an observed path is not correct.
- The candidate reference model is unreviewed. Checking the same event log against it is conformant by construction; it becomes useful only after a person reviews it and it is applied to other runs.
- For WITNESS scans, activities are exploration steps (`semanticScope: witness-exploration-session`), not business activities. The default label policy collapses all actions of one kind into one activity; `--include-action-text` gives finer activities but can contain user-visible text.
