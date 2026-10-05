# WITNESS Deep Behavioral Intelligence — R&D Technical Specification

**Status:** Research baseline — implementation not yet approved  
**Scope:** Four flagship capabilities only  
**Baseline:** WITNESS main 1dada2c4e8a47a96d821cf50ded32c0c0a990967  
**Related issue:** #59

## 1. Objective

Build a deep, evidence-backed behavioral-forensics layer on top of the existing WITNESS engine:

1. Behavioral Causality / Time-Travel Diagnosis
2. Counterfactual Behavioral Analysis
3. Impossible State / Causal Proof
4. Behavioral Archaeology

The goal is not feature count and not a general-purpose model checker. The goal is to make WITNESS able to discover difficult behavioral failures, reconstruct the path that produced them, test safe counterfactual alternatives, connect behavioral changes to history, and publish a defensible evidence chain.

The system must never trade safety or evidence integrity for depth.

## 2. Existing architecture to compose, not replace

The current WITNESS code already provides:

- browser/runtime observation and safe action classification;
- behavior contracts and invariant checks;
- state and transition modeling;
- change-impact analysis;
- business-truth checks, including explicitly allowed cross-origin read-only observation;
- persona collision analysis;
- regression memory;
- evidence hash chain and signed evidence;
- replay artifacts;
- critical workflow proof;
- release gate and release decision proof.

The new layer should consume these outputs and emit additional artifacts. A rewrite of the scanner, browser runtime, or commercial authorization system is out of scope.

Primary modules to integrate with:

- src/state-model.js
- src/behavior.js
- src/exploration.js
- src/journey.js
- src/change-impact.js
- src/business-truth.js
- src/persona-collision.js
- src/regression-memory.js
- src/evidence.js
- src/replay.js
- src/critical-workflow-proof.js
- src/release-gate.js

## 3. Core epistemic contract

WITNESS must distinguish four evidence levels:

### OBSERVED
Directly recorded from the application, repository, browser, network, or configured read-only truth source.

### REPRODUCED
The same behavior was re-executed under a recorded intervention/replay and the relevant outcome was observed again.

### SUPPORTED
Multiple independent observations/interventions support the same explanation, but a causal claim is not yet proven.

### PROVEN
The causal/property claim satisfies the explicit proof contract defined below. This is a stricter technical term and must not be used as marketing shorthand.

The engine must never silently promote:

- temporal order -> causation;
- correlation -> causation;
- candidate state -> reachable invalid state;
- behavioral difference -> regression cause.

Every explanation must include its evidence basis.

## 4. Behavioral event model

Create a normalized event record without changing existing evidence semantics:

~~~json
{
  "schema": "witness-behavior-event.v1",
  "id": "event:...",
  "runId": "...",
  "parentEventId": "...",
  "timestamp": "...",
  "sequence": 17,
  "source": "browser|network|repository|state|truth",
  "actor": "customer",
  "kind": "navigation|interaction|request|response|state-transition|webhook|retry|observation",
  "action": {
    "kind": "link-navigation",
    "label": "Checkout",
    "selector": "..."
  },
  "beforeState": "state:...",
  "afterState": "state:...",
  "request": {
    "method": "GET",
    "url": "...",
    "status": 200
  },
  "evidenceRefs": ["evidence:..."]
}
~~~

Requirements:

- deterministic stable IDs where possible;
- no secrets;
- bounded payload sizes;
- links to existing evidence entries instead of copying sensitive material;
- explicit ordering source and clock limitations.

## 5. Causality model

### 5.1 Causal edge types

The engine should represent:

- sequence: B occurred after A;
- dependency: B could not be observed without A;
- state-transition: A changed the modeled state before B;
- intervention-supported: changing A changed B in a controlled replay;
- necessary-condition: removing/changing A prevents B in the tested scenario;
- sufficient-condition: the tested intervention is sufficient to reproduce B in the tested scenario;
- correlation-only: observed association with no intervention support.

Intervention-supported is evidence of a causal relationship, but is not by itself definitive causal proof. Definitive causal language requires replay-proven or full-causal-proof status under the proof contract.

### 5.2 First divergence

WITNESS may emit firstDivergence only when:

1. the expected and observed trajectories share a common prefix;
2. the divergence point is ordered by recorded events/states;
3. the preceding prefix is supported by evidence;
4. an alternative candidate earlier in the prefix does not better explain the divergence under the configured analysis;
5. replay/counterfactual evidence is available when the claim is marked as causal.

Otherwise use candidateDivergence.

### 5.3 Causal claim object

~~~json
{
  "schema": "witness-causal-claim.v1",
  "claim": "payment confirmation was consumed before canonical order state was committed",
  "level": "SUPPORTED|PROVEN",
  "causeRefs": ["event:17"],
  "effectRefs": ["state:42"],
  "intervention": {
    "type": "replay-reorder",
    "target": "event:16",
    "variant": "after:event:17"
  },
  "evidenceRefs": ["evidence:101", "evidence:109"],
  "limitations": []
}
~~~

No claim may use PROVEN unless the proof contract passes.

## 6. Counterfactual Behavioral Analysis

### 6.1 Design

Counterfactual exploration works from an observed execution, not from unconstrained random fuzzing.

Start with a baseline trajectory:

~~~text
S0 -> E1 -> S1 -> E2 -> S2 -> E3 -> S3
~~~

Generate bounded variants:

~~~text
S0 -> E1 -> E2 -> E3
S0 -> E2 -> E1 -> E3
S0 -> E1 -> delay(E2) -> E3
S0 -> E1 -> duplicate(E2) -> E3
S0 -> E1 || E2 -> E3
~~~

Only interventions with an explicit safety policy may run.

### 6.2 Safe intervention classes

Initial v1:

- bounded event delay;
- safe event reorder where the events are replayable;
- duplicate observation/event replay in a test fixture;
- bounded retry;
- controlled concurrency of non-destructive operations;
- read-only fault timing;
- session separation;
- provider response replay in a sandbox/fixture;
- deterministic fixture-level response substitution.

Forbidden:

- real payment;
- real purchase;
- real refund;
- transfer/withdrawal;
- destructive mutation;
- production state mutation;
- bypassing authentication;
- forged identity/session material.

### 6.3 State-space control

Use bounded exploration and reductions:

- depth bound;
- intervention count bound;
- time-delay buckets;
- event dependency graph;
- commutativity/independence checks;
- partial-order reduction;
- dominance pruning;
- duplicate-state pruning;
- stop-on-confirmed-proof;
- maximum wall-clock budget.

Inspired by systematic concurrency testing and partial-order reduction, but adapted to application behavior rather than thread scheduling. CHESS demonstrates that systematic interleaving plus bounded/reduced exploration can uncover and reproduce difficult concurrency defects; practical reductions are therefore required. [1][2]

### 6.4 Counterfactual result

~~~json
{
  "schema": "witness-counterfactual.v1",
  "baselineRunId": "...",
  "branchId": "...",
  "intervention": {
    "type": "delay-event",
    "eventId": "event:17",
    "delayMs": 7500
  },
  "baselineOutcome": {
    "terminalState": "state:good",
    "findingIds": []
  },
  "counterfactualOutcome": {
    "terminalState": "state:invalid",
    "findingIds": ["BUSINESS-TRUTH-001"]
  },
  "delta": {
    "statesChanged": true,
    "firstDivergenceEventId": "event:18"
  },
  "evidenceRefs": []
}
~~~

## 7. Impossible State / Causal Proof

Use the technical term **reachable invalid state**.

An invalid state is a modeled state that violates at least one explicit invariant, contract, or business-truth predicate.

A state is not proven reachable merely because it is inferred by a graph algorithm.

### 7.1 Proof levels

**CANDIDATE**
The engine inferred a potentially invalid combination.

**REACHED**
The browser/runtime actually observed the state.

**REPRODUCED**
The state was reached again from a recorded replay/intervention.

**PROVEN-REACHABLE**
The engine has a complete, verifiable event/state path from the run start to the invalid state, with integrity-checked evidence at every required step.

### 7.2 Reachability proof requirements

A PROVEN-REACHABLE result requires:

- start state reference;
- ordered event list;
- state snapshots/fingerprints;
- invariant/contract identifier;
- exact violated predicate;
- evidence references;
- integrity verification;
- replay information where available;
- no unresolved authorization/safety ambiguity.

### 7.3 Minimal path

After detecting an invalid state, attempt a bounded minimization pass:

- remove redundant events;
- collapse commuting events;
- reduce delay magnitude;
- remove duplicate interventions;
- compare whether the invalid state remains reachable.

Output:

~~~json
{
  "schema": "witness-reachability-proof.v1",
  "classification": "PROVEN-REACHABLE",
  "invalidState": "state:...",
  "violatedInvariant": "order-paid-must-be-fulfillable",
  "path": ["event:1","event:7","event:12","event:18"],
  "minimalPathCandidate": ["event:1","event:12","event:18"],
  "minimality": "bounded-tested-not-global",
  "evidenceRefs": [],
  "replayRef": "replay/..."
}
~~~

Do not call a bounded minimum a mathematically global minimum.

## 8. Behavioral Archaeology

### 8.1 Goal

Treat behavioral history as a first-class artifact keyed to:

- repository commit;
- application origin;
- test/scan configuration;
- persona;
- environment class;
- behavior/state fingerprints;
- findings;
- evidence digest.

This follows the direction of Behavioral Co-Versioning research, which proposes pairing Git history with an append-only runtime behavior archive to enable semantic behavioral diffs and retrospective regression localization. [3]

### 8.2 Archaeology pipeline

~~~text
current behavior
      |
      v
compare historical behavior
      |
      v
identify first known divergent revision
      |
      v
bounded historical replay
      |
      v
behavioral bisect
      |
      v
candidate introduction window
      |
      v
evidence-backed historical report
~~~

### 8.3 Historical claim taxonomy

- behavior-first-seen
- behavior-last-seen
- behavior-changed-between
- introduced-in-window
- reproduced-at-commit
- historical-correlation

Never claim “commit X caused the bug” unless the same causal proof standard is satisfied.

Git bisect is useful for finding a first failing revision, but it identifies a search boundary; it does not by itself prove causality. [4]

## 9. Causal Proof Engine

The four capabilities converge in one analyzer:

~~~text
Observed trajectory
      |
      v
State/event graph
      |
      +--> invariant violation
      |
      +--> candidate divergence
      |
      v
Counterfactual interventions
      |
      v
Outcome comparison
      |
      v
Causal claim scoring
      |
      +--> supported hypothesis
      |
      +--> reproducible cause
      |
      v
Reachability / causal proof
      |
      v
Behavioral history correlation
      |
      v
Evidence bundle + release decision
~~~

The analyzer must preserve uncertainty.

## 10. Evidence scoring

Initial deterministic scoring proposal:

- E0 — no evidence: hypothesis only;
- E1 — observed: direct observation exists;
- E2 — repeated: observed more than once under equivalent conditions;
- E3 — intervention-supported: a controlled intervention changes the outcome; use cautious causal wording and do not call the cause definitive;
- E4 — replay-proven: the same counterfactual/replay reproduces the claimed effect under equivalent initial conditions;

- E5 — full causal proof: reachability path, intervention comparison, repeatability requirements, and evidence integrity all satisfy the proof contract.

These levels are not statistical confidence percentages. They are evidence-contract levels.

## 11. Safety model

Every intervention receives:

~~~text
EVENT
  -> TARGET GUARD
  -> AUTHORIZATION CHECK
  -> SAFETY POLICY CHECK
  -> INTERVENTION BOUND
  -> EXECUTE
  -> OBSERVE
  -> VERIFY
  -> AUDIT
~~~

Any failed guard means:

~~~text
BLOCKED
~~~

No automatic fallback may broaden permissions or switch to production.

## 12. Causal claim guardrail

The reporting layer must enforce the evidence ladder. At E0-E2, use hypothesis/observation language. At E3, use wording such as “intervention-supported relationship” and expose limitations. The words “root cause”, “caused”, or equivalent definitive causal phrasing require E4 or E5 and a valid proof object. This guardrail is deterministic and must run before human-readable report generation.

## 13. Performance model

All deep analysis must have explicit budgets:

- maximum branches;
- maximum depth;
- maximum interventions per branch;
- maximum browser contexts;
- maximum wall-clock;
- maximum evidence size;
- maximum historical revisions per archaeology run.

Every run reports:

- attempted branches;
- pruned branches;
- completed branches;
- budget exhaustion;
- proof found;
- unresolved candidates.

The output must make it obvious whether a result is exhaustive within the configured bounded search or merely sampled.

## 14. First fixture: checkout/webhook race

Build a local deterministic fixture, not a production application.

Required behavior:

1. create order intent;
2. receive payment authorization observation;
3. delay webhook;
4. allow duplicate webhook;
5. commit order state;
6. reconcile payment state;
7. intentionally expose one reachable invalid combination under a specific event ordering.

Expected WITNESS result:

- discover candidate invalid state;
- confirm reachability;
- identify first divergence;
- execute at least one counterfactual branch;
- show the branch that avoids the invalid state;
- produce a causal/reachability proof artifact;
- optionally correlate introduction to a fixture commit in a later archaeology test.

## 15. Tests required before integration

Minimum test families:

### Unit
- event normalization;
- deterministic event IDs;
- causal edge classification;
- evidence-level transitions;
- intervention validation;
- commutativity checks;
- path minimization;
- historical behavior matching.

### Fixture integration
- known webhook race;
- duplicate event;
- delayed event;
- retry;
- concurrent safe requests;
- fixed false-positive cases.

### Negative-path safety
- destructive action is blocked;
- missing authorization is blocked;
- production target is blocked;
- forbidden intervention never executes;
- malformed intervention is rejected;
- evidence tampering invalidates proof.

### Determinism
Same fixture + same configuration must yield equivalent proof structure and stable hashes where timestamps are excluded from canonical comparison.

## 16. Commercial mapping — provisional only

No entitlement changes until technical proof exists.

Working proposal:

### Free
- one bounded preview;
- candidate detection only;
- no deep counterfactual exploration;
- no signed causal proof.

### Pro
- full Behavioral Causality;
- full Behavioral Archaeology;
- bounded Counterfactual Analysis;
- basic reachable-invalid-state detection.

### Enterprise Shield
- deep Counterfactual Analysis;
- deep reachable-invalid-state exploration;
- full Causal Proof;
- larger budgets and broader history;
- integration with enterprise release governance.

### Protection Engine
- signed defense proof;
- critical workflow protection;
- release decision integration.

These boundaries must be re-evaluated against measured compute cost and demonstrated customer value before changing src/commercial-config.js.

## 17. Research references

[1] Microsoft Research, CHESS: A systematic testing tool for concurrent software.  
https://www.microsoft.com/en-us/research/publication/chess-a-systematic-testing-tool-for-concurrent-software/

[2] Microsoft Learn, Tools and Techniques to Identify Concurrency Issues.  
https://learn.microsoft.com/en-us/archive/msdn-magazine/2008/june/tools-and-techniques-to-identify-concurrency-issues

[3] Kessel, M. (2026), Treating Run-time Execution History as a First-Class Citizen: Co-Versioning Run-time Behavior alongside Code.  
https://arxiv.org/abs/2604.16933

[4] Git documentation, git-bisect.  
https://git-scm.com/docs/git-bisect

[5] Johnson, Brun, Meliou, Causal Testing: Finding Defects' Root Causes.  
https://arxiv.org/abs/1809.06991

[6] Ma, Eisty (2026), Applications of Causality in Software Testing: A Rapid Review.  
https://arxiv.org/abs/2606.15683

## 18. Definition of Done for R&D gate

The R&D is successful only if WITNESS can demonstrate, on a deterministic fixture:

1. a hard-to-find behavioral failure;
2. an explicit reachable invalid state;
3. a bounded counterfactual that changes the outcome;
4. a justified first divergence;
5. a replayable proof path;
6. an evidence-integrity verification result;
7. a historical behavioral comparison;
8. no unsafe action and no production mutation;
9. no regression in existing CI coverage;
10. a clear distinction between proven facts and unresolved hypotheses.

Only after this gate may implementation be promoted from research branch to mainline feature work.

## 19. Feature Freeze intent

After these four capabilities pass the above gate and are hardened, **no additional major capabilities should be added in the current product phase**.

Subsequent work is limited to:

- bug fixes;
- security fixes;
- reliability/performance;
- compatibility;
- UX/report clarity;
- commercial packaging;
- customer-driven hardening.

New capability ideas go to a parking lot rather than entering the product automatically.
