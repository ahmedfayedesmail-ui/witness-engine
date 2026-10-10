# WITNESS Adaptive Control Loop v1 — Frozen First-Slice Contract

Status: Frozen contract for the first isolated vertical slice. This is not a claim that the complete adaptive-control-loop proposal is implemented or release-complete.

Parent baseline: PR #208 exact green commit 69d80404e04d0da3912c0e63c913d26dcb5e72db (Run #934, 9/9 jobs successful). This implementation is stacked on the PR #208 branch and must not target main directly.

## Scope of this slice

Add deterministic, inspectable decision and outcome records around the existing journey/planner seam. Reuse the existing action classifier, safe-action selector, priority heuristic, authorization-origin scope, page snapshot, page-settlement and evidence event store. Do not add a second scanner, cross-target learning, LLM planner, new CLI flags, or new authorization capabilities.

The records are additive:
- \`witness-adaptive-decision.v1\`
- \`witness-adaptive-outcome.v1\`

The existing scan schema, CLI arguments, safety policy and authorization grant are unchanged. Selectors stay in the in-memory browser session and are not copied into decision/outcome records.

## Frozen policy and ranking order

1. Validate that the current page remains on the origin authorized for this scan.
2. Classify every observed action using the existing WITNESS classifier.
3. Hard-block destructive intent, human authentication/anti-bot gates, disabled/invisible controls, form submits, malformed URLs, unsupported schemes, and navigation to another origin. Unknown classifications are REVIEW_REQUIRED.
4. Only actions already returned by the existing selectSafeActions function can enter ranking. A candidate marked BLOCK or REVIEW_REQUIRED can never be selected, regardless of workflow preference or ranking factors.
5. Rank permitted candidates by a lexicographic tuple, descending:
   - configured critical-workflow relevance (1/0);
   - unvisited same-origin destination novelty (1/0);
   - successful same-target prior outcome (1/0);
   - negative repeat/no-op/failure penalty;
   - the existing deterministic prioritizeActions priority, converted to a descending rank;
   - negative source index as the final stable tie-break.
6. Execute the selected action through the existing bounded click and settlement path. Every attempt gets an outcome record; failure/no-op causes a fresh decision excluding already-attempted candidates for that step.
7. Stop with an explicit reason when the transition budget is exhausted, the current origin no longer matches the authorized scope, no permitted candidate remains, or all remaining candidates require review.

This is a lexicographic ranking, not a weighted sum. It does not let a utility score override any safety policy decision.

## Record contract

Decision records include schema/planner version, stable run-scoped decision and candidate IDs, source route/state hash, non-secret authorization-scope reference, every candidate's policy decision and reason code, explainable score factors, candidate/budget denominators, selected candidate or stop reason, tie-break rule, and observation evidence references.

Outcome records include the decision/candidate IDs, source and destination route paths (query/hash omitted), before/after state hashes, execution result, page-settlement stability/retry summary, whether the declared observation class was answered, next-choice reason code, and a journey-transition evidence reference. Raw page text, response bodies, cookies, tokens, DOM selectors and URL query values are not portable in these records.

The prior-outcome signal is scoped to a single exploreJourneys invocation/authorized target. No shared or cross-origin memory is created by this slice.

## Threat model and negative boundaries

- A blocked action cannot execute even if a workflow configuration gives it maximal preference.
- External-origin anchors are blocked before scoring; browser runtime origin/network guards remain independently authoritative.
- Unsupported navigation schemes and unknown action classifications fail closed.
- A current page outside the original authorized origin produces a stop decision, not an adaptive recovery.
- Sensitive text/body/query material is not copied into the adaptive decision or outcome records.
- Attempt budgets remain bounded by the existing per-step safe-action cap and maxTransitions journey budget.
- No payment, checkout, mutation, fabricated authentication, provider operation, production database write, or production deployment is introduced.

## First-slice validation map

- deterministic serialization repeated 8 times with a frozen run ID/input;
- blocked-destructive action beats no scoring factor and cannot be selected;
- cross-origin navigation is blocked;
- unknown action produces REVIEW_REQUIRED and a stop when no permitted action exists;
- no-op outcome lowers the rank of the same action for the same route/target;
- zero budget emits a stop reason;
- outcome records contain hashes and sanitized route paths, not sensitive raw content;
- existing full suite, compatibility runner, browser/DB integrations, package safety, and runtime doctor must pass on the exact feature SHA.

The broader design still requires at least two materially different target fixtures, broader threat gates (including SSRF, expiry, unsafe HTTP methods, secret-bearing responses and malformed memory), and eight repeat runs across the validation stage. Until those independent gates pass, this first slice is implementation progress only, not a claim of a complete v1 adaptive loop.
