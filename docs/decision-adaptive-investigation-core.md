# Decision: adapter contract, capability profile and outcome classes

Status: accepted, 2026-10-29. Builds on [investigation-engine.md](investigation-engine.md).

## Problem

The repeated repairs of the last sessions (guard-caused findings, POST reads, null arguments, cross-origin
reads, 405 answers) had three structural causes, not many unrelated bugs:

1. **Protocol knowledge lived in the core.** PostgREST rules were plain functions called from the guard and
   from business truth. A second protocol would have meant new branches in both.
2. **What a scan could conclude was only known afterwards.** A check that could never succeed (a null
   argument, an undeclared operation, no `when.pathPattern`) was discovered per transition, as one more
   `INCONCLUSIVE`. Nothing said up front which conclusions were reachable.
3. **"Not confirmed" was one bucket.** Unavailable evidence, a missing permission, WITNESS's own failure and
   an outcome WITNESS prevented all ended as `INCONCLUSIVE` or `inconclusive`, so a reader could not tell
   what to change. A UI success claim nobody checked was not recorded at all.

## Decision

- **Adapter contract** ([operation-safety.js](../src/operation-safety.js), `ADAPTERS`). An adapter declares
  `capabilities` (what it represents exactly, for example `nullArguments: 'unsupported'`), `assurance` (for
  each safety claim, its level: `protocol-documented`, `independently-verified` or
  `owner-declared-unverified`, and its basis), and four operations the core calls: `encodeArguments`,
  `rewrite`, `authorizeRead`, `readUrl`. `readOnlyRewrite`, `authorizeBackendRead` and `backendRpcUrl` only
  dispatch. [adapter-conformance.test.js](../tests/adapter-conformance.test.js) runs against every adapter.
- **Capability profile** ([capabilities.js](../src/capabilities.js), `witness-capabilities.v1`). Built from
  the configuration before any page is opened (`result.capabilities`, `capabilities.json`, and
  `witness capabilities` without a browser). Each business-truth check is `ready`, `conditional` (decided by
  the target's answer) or `unsupported` (with the reason, the argument, and what would make it checkable).
  The strategy is `state-verified` when a check can confirm, otherwise `ui-and-network-only`.
- **Outcome classes** ([outcomes.js](../src/outcomes.js)). Every finding and business-truth observation gets
  `outcome: {class, reason, needs, explanation}`: `confirmed-contradiction`, `confirmed-defect`,
  `reproduced-defect`, `verified-consistent`, `observed-anomaly`, `inconclusive`, `unsupported`,
  `execution-failure`. `confidence` and `verdict` are unchanged, so the release gate and existing consumers
  read the same values. A contradiction WITNESS caused keeps its observed verdict and is re-labelled
  `inconclusive` (not erased). A success claim no independent observation confirmed or contradicted goes to
  `result.investigation.unverifiedClaims`.

## Sources and what they changed

- Barr et al., *The Oracle Problem in Software Testing* (IEEE TSE 2015): a business-truth check is a
  specified oracle; a UI claim alone has none, so it can be observed but never confirmed. Hence
  `unverifiedClaims` and the `ui-and-network-only` strategy.
- RFC 9110 §9.2.1: "safe" is what the client expects, not what the server guarantees. Read-only rests on a
  server mechanism (PostgREST's READ ONLY transaction), recorded as `protocol-documented`, never on the method.
- PostgREST docs and source (`docs/references/transactions.rst`, `functions.rst`, `App.hs`): GET/HEAD run
  READ ONLY; no query-string form for SQL NULL; a `Server: postgrest/<version>` header exists but is
  undocumented and strippable. Hence null stays unsupported and backend identity stays
  `owner-declared-unverified`; the header is recorded only as `self-reported` identity evidence.
- LSP capabilities: an absent capability is unsupported. Hence the profile lists what exists and treats the
  rest as absent.
- Metamorphic and property-based testing (Hypothesis; Chen et al.): the conformance suite checks relations on
  seeded random inputs (reorder invariance, null-refusal monotonicity, exact argument names) instead of
  hand-picked cases.
- Pearl's ladder (association, intervention, counterfactual): a symptom that co-occurs with a WITNESS
  intervention is association only, so adjudication records the intervention and makes the outcome
  `inconclusive`; it never claims the intervention or the application caused it.

## Rejected

- A general behavioural graph or event store replacing the scan result: larger than the problem, and it
  would break the evidence contracts. The existing result keeps its shape; new fields are additive.
- Probing a backend to verify its identity (for example `GET /`): it is an operation the owner did not
  declare. Identity verification is an explicit prerequisite outside WITNESS.
- Sending null by omission, by `Prefer: tx=rollback`, or as POST: each changes meaning or is not read-only.
- Learned or LLM oracles: not reproducible, and no independent evidence.

## Acceptance criteria (measured in the final report)

1. Held-out set ([held-out-scenarios.mjs](../tests/support/held-out-scenarios.mjs), verdicts written before
   the first run) passes, and its before/after difference is attributable to the new capabilities only.
2. Oracle scoring (ground truth from fixture state, [oracle-score.mjs](../tests/support/oracle-score.mjs)):
   zero false positives, false negatives and unwarranted conclusions across S1–S13 and H1–H6.
3. Adapter conformance passes; every refusal reason has a coverage-limit message and an outcome class.
4. Full suite: no new failures beyond the known environment ones.
