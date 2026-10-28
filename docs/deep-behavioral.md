# Deep Behavioral Intelligence

WITNESS treats Behavioral Causality, Counterfactual Behavioral Analysis, Reachable Invalid-State Analysis, and Behavioral Archaeology as one evidence-first capability family.

The architecture is intentionally layered:

`observe → timeline → divergence → bounded intervention → reachable invalid state → minimized path → independent replay → causal proof → historical context → verified evidence`

The layers are composable, but each one keeps its own evidence boundary. A successful lower-level result never silently upgrades a higher-level claim.

## 1. Counterfactual Behavioral Analysis

### Runtime contract

The supported intervention classes are:

- `delay-event`
- `reorder-events`
- `duplicate-event-replay`
- `bounded-retry`
- `controlled-concurrency`
- `read-only-fault-timing`
- `session-separation`
- `provider-response-replay`
- `fixture-response-substitution`

Every intervention must remain bounded and safe. Production execution, destructive actions, uncontrolled concurrency, arbitrary provider calls, fabricated authentication and hidden side effects are denied.

The planner emits:

- `witness-counterfactual-plan.v1`
- bounded search metadata
- deterministic candidate identifiers
- explicit `execution: not-run` state
- `safety: fail-closed`
- explicit budget exhaustion when the candidate set exceeds the configured cap

Execution produces `witness-counterfactual-execution.v1` and is fixture-only. The normal scanner does not execute counterfactual interventions when the environment is unknown.

### Product entry

The normal scan produces `deep-behavior.json` with the timeline, behavior digest, sequence edges, counterfactual plan and readiness metadata.

The deeper analysis boundary is the unified command:

```bash
witness deep case \
  --historical-window <window.json> \
  --counterfactual-execution <execution.json> \
  [--replay-evidence <replay.json>] \
  [--invalid-state-evidence <invalid-state.json>] \
  [--invariant <invariant.json>] \
  [--initial-state <state.json>] \
  [--output <case.json>]
```

The CLI composes already-produced evidence; it does not run browser exploration, Git replay, signing, billing or production mutation.

## 2. Reachable Invalid State

An invalid-state finding is only meaningful when the forbidden state is actually reachable from the supplied initial state.

The representation preserves:

- initial state and its digest;
- transition/event sequence;
- violating transition;
- violating state and state digest;
- invariant identity and definition;
- evidence references;
- full path suitable for replay;
- bounded minimized path where independent replay provides one.

The implementation supports declarative `forbidden-state` invariants. Path minimization is explicitly reported as `bounded-greedy` or `evidence-supplied`; neither label claims globally minimal execution.

A pre-existing invalid initial state blocks full causal proof with `INITIAL_STATE_ALREADY_INVALID`. Missing evidence, mismatched invariants, unrelated reachability paths, and foreign minimized events fail closed.

The Pro (basic-depth) deep case applies the same input checks before reachability: a counterfactual execution that is not `completed` and `valid` blocks with `INVALID_COUNTERFACTUAL_EXECUTION`, missing timelines with `COUNTERFACTUAL_TIMELINE_MISSING`, digests that do not match the supplied timelines with `CURRENT_EXECUTION_DIGEST_MISMATCH`, and an already-invalid initial state with `INITIAL_STATE_ALREADY_INVALID`. Its claim is `intervention-supported` only when the intervention changed the outcome; otherwise it is `observed`. Basic depth never claims E4 or E5.

Do not collapse these states:

`observed invalid state` ≠ `reachable invalid state` ≠ `replay-proven invalid state` ≠ `full causal proof`.

## 3. Behavioral Causality / Time-Travel Diagnosis

The causal evidence ladder is:

| Level | Meaning | Causal wording |
|---|---|---|
| E0 | hypothesis | no |
| E1 | observed | no |
| E2 | repeated | no |
| E3 | intervention-supported | no |
| E4 | replay-proven | allowed only within the verified replay contract |
| E5 | full-causal-proof | allowed only after the complete verifier contract passes |

The proof envelope is `witness-causal-proof.v1`.

The alignment layer is `witness-causal-evidence-bridge.v1`. It checks current execution digests, historical good/bad alignment, bounded-safe intervention, independent replay alignment, and invalid-state/minimized-replay readiness.

The handoff layer is `witness-aligned-causal-proof.v1`. It reuses the existing proof builder and verifier. There is no second causal-proof engine.

The verifier independently checks proof-hash integrity, claim rank consistency, evidence presence, state digests, invariant identity, reachability, path binding, minimized-path bounds, replay identity and intervention safety.

A recomputed hash does not make semantically altered evidence valid.

## 4. Behavioral Archaeology

Archaeology combines persisted behavior memory with Git history.

The output can identify:

- known behavior revisions;
- first-known-bad observation;
- last-known-good / first-known-bad introduction windows;
- bounded historical replay candidates;
- isolated historical replay results;
- historical behavior comparison.

The main schemas are:

- `witness-behavior-archaeology.v1`
- `witness-historical-replay-plan.v1`
- `witness-historical-replay-execution.v1`
- `witness-historical-replay-comparison.v1`
- `witness-historical-replay-pipeline.v1`
- `witness-historical-replay-window.v1`

Historical execution uses an isolated local Git worktree and fails closed on invalid plans, missing executors, non-commit revisions or cleanup failures.

Historical localization is correlation, not commit causality.

CLI entry points:

```bash
witness archaeology \
  --repo <path> \
  --memory <memory.json> \
  [--max-revisions <n>] \
  [--output <archaeology.json>] \
  [--replay-plan <plan.json>] \
  [--max-replays <n>] \
  [--max-history-distance <n>]

witness archaeology compare \
  --archaeology <archaeology.json> \
  --execution <execution.json> \
  [--replay-id <id>] \
  [--output <comparison.json>]
```

The historical replay executor remains an explicit execution boundary rather than being silently invoked by the archaeology report command.

## 5. Unified Case Artifact

The unified artifact is `witness-deep-behavior-case.v1`.

It records:

- deterministic input digests;
- historical plan/window metadata;
- counterfactual execution metadata;
- bridge output;
- proof output;
- verifier output;
- evidence references;
- safety boundary;
- causal claim level;
- deterministic case fingerprint;
- explicit next-action guidance.

The case is an analysis artifact. It does not itself assert that a production application was causally proven.

When an independently replayed artifact already carries `minimizedEvents`, the proof boundary accepts that bounded evidence as an evidence-supplied minimized path after checking that every supplied event belongs to the counterfactual execution. A foreign event blocks the pipeline.

## 6. Repeated and Adversarial Validation

The Deep Behavioral test suite covers:

- deterministic timeline normalization and divergence;
- bounded counterfactual planning;
- unsafe and production intervention rejection;
- branch-budget exhaustion;
- fixture-only execution;
- reachable invalid-state discovery;
- bounded path minimization;
- historical correlation limits;
- bounded historical planning;
- isolated worktree replay;
- missing/invalid evidence;
- independent replay mismatch;
- initial-invalid-state blocking;
- invariant mismatch;
- semantic state tampering after hash recomputation;
- path binding failures;
- minimized-path boundary checks;
- claim rank inconsistency;
- unified deep case composition;
- CLI repeatability.

The final closure demonstration is deterministic and fixture-only. It is not production evidence.

## 7. Final Claim Boundary

WITNESS can truthfully present the implemented family as:

**behavioral exploration + counterfactual analysis + reachable invalid-state detection + behavioral archaeology + historical replay + evidence-backed causal analysis + verified proof paths.**

WITNESS must not claim universal autonomous root-cause detection, arbitrary production causality, SOC 2 certification, or customer production proof based only on deterministic fixtures.

## 8. Closure Gate

The four capabilities are considered closed only when all of the following remain true on the current main:

1. Implementation is integrated into real WITNESS flows.
2. A legitimate CLI/product entry exists where appropriate.
3. Machine-readable artifacts and evidence references are stable.
4. Bounds and safety are explicit.
5. Negative and adversarial paths fail closed.
6. Important proof paths are repeated, not trusted after one run.
7. The full GitHub Actions suite is green post-merge.
8. README and public product language match the implementation.
9. No deep capability remains as an undocumented helper-only module.
10. The final end-to-end fixture demonstration connects the four capabilities without manufacturing production claims.

After this closure gate is satisfied, stop adding Deep Behavioral features and move to the separate Commercial Truth / Owner Authority / Protection Engine / fulfillment backlog.
