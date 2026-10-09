# WITNESS Adaptive Control Loop v1 — Design Proposal

**Status:** Proposed design only; not implemented and not a compatibility claim.  
**Design baseline inspected:** PR #207 exact source head `01cb6f5b8a510d3765fd39b5ea8ec804f773e676`.  
**Baseline CI:** Run #917 passed 9/9 jobs on that exact head; 510/510 unit tests, Authority RLS integration 4/4. PR #207 remains Draft/unmerged.  
**Purpose:** Add evidence-grounded adaptation to the existing WITNESS engine without tailoring the core to Juice Shop or building a parallel scanner.

## 1. Decision summary

WITNESS already has a reusable scanner, authorization gates, route discovery, safe-action inventory, bounded journey exploration, action prioritization, a behavior/state model, evidence capture, replay, regression memory, and a 47-category compatibility matrix. Do not start over.

The first proposed improvement is a small, inspectable **adaptive control loop** around existing candidate selection and journey exploration:

`observe → normalize → propose candidates → enforce policy → rank permitted actions → execute within budget → verify outcome → update scoped memory → choose next action or stop`

The first version should be deterministic and evidence-driven. AI/LLM planning may later suggest hypotheses or candidate actions behind the same contract, but it is not required to prove the first version and can never override policy or manufacture a confirmed finding.

## 2. Source audit snapshot — what exists already

Inspected on the exact PR #207 head:

| Existing component | Current role | Design implication |
|---|---|---|
| `src/scanner.js` | Orchestrates scan, route/persona loops, observations, journey exploration, findings, graph, coverage and memory | Extend an existing seam; do not create a second scanner |
| `src/authorization.js`, `src/target-guard.js`, `src/policy.js` | Target grants, origin/network checks and default-deny safety policy | These remain authoritative gates; adaptation cannot expand scope |
| `src/discovery.js`, `src/exploration.js` | Route discovery, action inventory, safe-action selection and bounded page settlement | Retain observed candidate provenance and uncertainty |
| `src/journey.js` | Bounded safe journey exploration, preferred workflow actions, observed transitions and navigation re-entry checks | Most likely integration seam for choosing the next safe action |
| `src/planner.js` | Persona choice from repository role signals and deterministic action ranking via preferred-action matches and static label/action heuristics | Existing scorer is an initial baseline, not yet an evidence-feedback controller |
| `src/behavior.js`, `src/state-model.js`, `src/graph.js` | Semantic snapshots, contract observations, state/transition model and route/form/action graph | Reuse normalized outcomes; preserve source evidence separately |
| `src/memory.js`, `src/regression-memory.js` | Per-origin behavioral/regression snapshots, critical workflow comparison, run history and regression signals | Preserve target memory isolation; do not use raw target history as global learning |
| `docs/compatibility-matrix.v1.json` | 47 named compatibility categories with measured/boundary/unsupported statuses | Audit every public support status back to a directly resolvable certificate or CI proof |

Specific limitations to validate in code before implementation:
- `prioritizeActions` primarily uses preferred workflow matches and static action-label/selector heuristics. It does not itself rank by newly observed state novelty, verified prior outcomes, or calibrated uncertainty.
- Existing memory compares a target's runs and intentionally rejects a different application origin. Keep that safety boundary. Cross-target strategy hints, if useful, must live in a separate schema with stricter data minimization and provenance.
- The `buildBehaviorGraph` helper represents route/form/button containment; other scan stages also collect journey and state-transition observations. Do not assume that one helper alone is the complete behavioral truth graph.
- The base Compatibility Lab runner executes 11 declared checks and compares two semantic scans. The wider 47-category matrix references separate certificate evidence. Matrix category labels alone do not replace an audit that each supporting proof is present, current and correctly scoped.

## 3. Product requirements

### R1 — Generalization
Use the same core engine across multiple materially different target families. A new application should normally require a URL, explicit authorization, workflow/policy configuration and available evidence—not core-code patches named after that application.

### R2 — Evidence-first decision-making
Every attempted action and every candidate the planner declines or blocks must have a reason code. Every reported result must link to observations/evidence. Planner hypotheses remain hypotheses until deterministic checks and, where appropriate, independent replay confirm them.

### R3 — Hard safety boundary
Authorization, origin/network restrictions, forbidden-action policy, execution budgets and stop conditions are evaluated before ranking. A high utility score can never make a blocked action executable. v1 performs no purchases, checkout, payments, destructive operations, production mutations or fabricated authentication. Ambiguous actions remain review-required or blocked.

### R4 — Bounded, explainable decisions
Each scan has fixed budgets (routes, actions per page, total actions, time, retries and evidence size). The output explains the chosen action, alternatives skipped, policy result, score factors, budget remaining and stop reason. A scan must stop safely when there is no permitted, sufficiently useful next action.

### R5 — Stable results
Given the same normalized observations, policy, candidate set, planner version and seed, candidate ordering and decision records must be deterministic. Runtime nondeterminism should be reported, not hidden.

### R6 — Memory separation and minimization
Keep existing origin-scoped memory for that application's behavior/regression. If cross-target strategy memory is justified after the benchmark, it stores only abstract action/observation features, measured outcome counts, confidence, applicability bounds, version and evidence references. It must not retain raw DOM/text, secrets, cookies, auth material, customer data, complete target URLs, or selectors in a portable/global bucket.

### R7 — Explicit uncertainty
Distinguish at least: observed, verified outcome, no visible change, execution failed, unstable/ambiguous, policy-blocked, unsupported, budget-exhausted and not-run. Missing evidence is never success.

### R8 — Backward compatibility
Existing CLI arguments and schemas stay unchanged unless a separately reviewed migration is required. New report fields are additive and versioned. Existing deterministic scan behavior, signed evidence and current security tests must remain valid.

## 4. Proposed internal contracts

Names are provisional until traced against existing schemas; do not create duplicates of equivalent current structures.

### Action candidate
- stable run-scoped candidate ID;
- action kind and sanitized semantic signature;
- source page/state and references to discovery/evidence records;
- safe selector alternatives available only within the current target/session;
- declared preconditions and expected observation class;
- policy/risk classification and the reason for that classification;
- novelty / already-observed state signal;
- whether this action advances a configured critical workflow;
- previous outcome summary applicable to this same target;
- execution cost/budget estimate and confidence/unknown markers.

### Policy decision
A separate, deterministic gate before scoring: `ALLOW`, `BLOCK`, or `REVIEW_REQUIRED`, with rule version, scope/grant reference (non-secret identifier), allowed origin decision, and reason code. Candidate scores cannot change this result.

### Planner decision record
- schema and planner version;
- selected candidate ID or explicit stop decision;
- permitted candidates considered;
- rejected/blocked alternatives with reason codes;
- score components (workflow relevance, uncovered-state novelty, expected information gain, stable prior outcomes, repeat penalty, cost/budget and uncertainty);
- deterministic tie-break information/seed;
- current budgets and stop condition;
- links to observations used for the choice.

The exact score equation and tie-breaking rule are **not decided yet**. Freeze them only after the compatibility audit and fixture design establish measurable expected outcomes. Avoid a complex ML model or arbitrary weights in v1.

### Outcome record
Capture before/after state signatures, route change, sanitized network summary, page settlement/stability, execution status, findings/evidence references, and whether the observation actually answered the candidate hypothesis. Record failures and no-ops distinctly from blocked actions. Raw sensitive response bodies are never copied into portable memory.

## 5. Proposed decision policy

The control loop should use this order:

1. **Observe:** collect current route/state, action inventory, network/runtime observations and known workflow obligations.
2. **Normalize:** produce stable candidate/outcome signatures without dropping provenance or sensitive-data redaction.
3. **Hard filter:** deny anything outside authorization, origin, action policy or budget. Do this before utility scoring.
4. **Rank eligible candidates:** use declared workflow priority, newly reachable/unknown states, information value, measured same-target outcome, repeated/no-op penalty, execution cost and uncertainty. Document factor values.
5. **Execute one bounded step:** use existing action execution and page-settlement safeguards. Do not batch unreviewed mutations.
6. **Verify:** compare before/after snapshots and network observations. Record an outcome even if there was no visible change or execution failed.
7. **Update target memory:** preserve current per-origin behavior and regression history; do not upgrade a hypothesis into a finding.
8. **Continue or stop:** stop on exhausted budget, policy ambiguity, unstable runtime, no useful permitted candidates, authorization expiry or risk boundary.

The baseline should run with deterministic heuristics first. An optional model may later propose additional candidates or explain hypotheses, but only candidates normalized into this schema enter the same policy gate.

## 6. Validation strategy — eight independent gates before implementation is considered complete

1. **Source trace:** map every proposed contract to an existing module or prove why a new abstraction is necessary. Remove duplicate responsibilities.
2. **Requirements review:** each requirement maps to a test, negative test, report field and evidence artifact.
3. **Threat review:** explicitly test origin changes, authorization expiry/mismatch, SSRF/private resolution, blocked actions, unsafe HTTP methods, secret-bearing responses, over-budget loops and model prompt-injection/untrusted page text.
4. **Schema/API review:** validate required fields, enum values, redaction, backwards-compatible defaults and unknown-version rejection.
5. **Determinism review:** same frozen input/seed yields byte-equivalent normalized decision sequences; unstable runtime is explicit.
6. **Unit/negative tests:** scores and stop reasons, tie-breaking, no-op penalties, unknown action classification, blocked action cannot execute even with maximal priority, memory scope violations, corrupted memory, and expired authorization.
7. **Integration/conformance review:** synthetic target with multiple states, a controlled safe route/action workflow, network degradation, an auth boundary and sensitive fake payload; test on at least two materially different targets without target-specific core patches, then on Velora only when its runner and authorization are available. Repeat defined deterministic cases at least eight times across the validation stage.
8. **Release/evidence review:** run full tests, package safety, runtime doctor, compatibility matrix and relevant browser/DB integration on the exact source SHA; inspect reports/artifacts and compare against the baseline. A green aggregate alone is insufficient if any expected evidence is missing.

Eight checks reduce risk but cannot prove defect-free software. Any failed gate blocks calling the change complete; fix the cause rather than weakening the expected behavior.

## 7. Metrics and explicit completion gate

For every benchmark run, report the denominator and evidence for:
- routes/states/actions discovered and classified;
- actions permitted, blocked, attempted, completed and failed;
- critical workflow steps expected/pass/fail/blocked/not-run;
- new states and transitions observed;
- hypotheses proposed versus verified findings;
- repeated/no-op/unstable action rates;
- unsupported/unknown capability calibration;
- independent repeatability and regression outcomes;
- target-specific source patches/configuration required;
- runtime, scan budget and artifact/evidence completeness.

v1 is eligible for review only if:
- zero blocked actions execute in the dedicated safety suite;
- zero non-authorized origins are visited in boundary tests;
- each executed action has a policy decision and outcome record;
- deterministic fixtures reproduce the planned normalized output on eight repeated runs;
- no existing critical security/regression test regresses;
- the same core completes the declared workflow on at least two materially different synthetic/authorized targets, with limitations reported honestly;
- all metrics use explicit denominators and missing proof remains `NOT_RUN`/unknown rather than PASS.

These are proposal gates, not a claim that v1 already passes them. Customer ROI and universal compatibility are not acceptance criteria for a single engineering change.

## 8. Baseline compatibility audit before implementation

The matrix currently has 47 categories: 35 `measured`, 6 `measured-existing-ci`, 1 `contract-measured`, 1 `measured-eol`, 2 `boundary-only`, and 2 `unsupported-by-web-scanner`. Evidence is split between the Compatibility Lab and target-specific certificates. Before changing the engine:
- resolve each category to its named artifact/certificate, tested WITNESS SHA, target/runtime/version, summary and evidence digest;
- check whether the exact artifact is accessible and still consistent with the record;
- separate full runtime execution from contract-level observation and legacy/EOL evidence;
- mark only unsupported or unverifiable claims as such after inspecting their underlying certificate—do not mechanically downgrade the categories from this summary;
- rerun no historical target simply to recreate an artifact; create a new versioned execution when a fresh measurement is required.

## 9. Execution order and change boundaries

1. Finish the source/evidence mapping and compatibility-claim traceability audit.
2. Freeze the adaptive-control-loop contract, fixture specification, baseline report and threat model.
3. Choose the correct code parent after the current Draft Authority/security stack is reviewed; do not base new source work on an unmerged or stale branch by assumption.
4. Implement one small vertical slice around the existing journey/planner seam in an isolated feature branch; do not modify billing, production Authority DB, signing, provider activation or unrelated website files.
5. Run the eight validation gates, collect exact-SHA evidence, fix failures, and repeat failed gates. Preserve all existing successful runs and the original Juice Shop Run #17 artifact.
6. Demonstrate the same core across distinct targets; only then decide whether a portable strategy-memory layer or optional model planner adds measured value.

## 10. Claims we do not make

This design does not claim that WITNESS already has autonomous cross-target learning, that the proposed loop is novel in the market, that the matrix proves universal compatibility, that tests guarantee zero bugs, or that Pro/Enterprise/Protection Engine are commercially proven. Each claim requires separate direct evidence.
