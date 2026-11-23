# Decision: first product scope and reuse-first component choices (2026-10-29)

Status: proposed by engineering, for owner review. Commercial terms are out of scope here.

## Evidence this rests on

- Real-application evidence exists for one target only: OWASP Juice Shop 20.2.0 in a disposable, isolated
  container, one page, guest persona, no exploration (execution register entries 33–36).
  - Readiness and consistency: both catalog checks CONSISTENT, cross-checked against a read-only copy of the
    application database (operator-side, not read by WITNESS).
  - Controlled contradiction: the catalog response to the browser was altered (price 0.49) while the product
    API and database kept 1.99. At 5616e35 WITNESS returned INCONCLUSIVE (`browser_claim_negated`, a toolbar cart
    count "0" read as negation) and a guard-caused CONSOLE-001. At e061043 the same inputs give a confirmed
    BUSINESS-TRUTH-001 contradiction and no CONSOLE-001.
  - Safe mode: no write reached the target in any run (proxy log, `docker diff`, database copy unchanged).
- Everything else is verified by unit tests and self-authored fixtures only. Of 55 capabilities inventoried,
  4 had real-application evidence before this change; the contradiction path is the fifth.

## Chosen first product

**Claim-vs-state verification for a few critical user-facing claims.** The customer declares 3–10 claims their
application shows (a price, an order status, a balance, "payment successful") and the read-only state each must
agree with. WITNESS opens the application in a guarded browser, waits until the claims render, reads the declared
state, and returns per claim: confirmed contradiction, verified consistent, or a named reason it could not decide
(not shown, not ready, negated, state unavailable, blocked by safe mode). Output: an HTML report, SARIF, a
hash-chained evidence bundle that `witness verify` checks, and a customer-facing claim verification report
(`witness claims report`, Markdown) built only from the verified chains of the scan and its replays.

Inputs: a URL, a target authorization grant, a truth contract (`witness-business-truth.v1`), and a declared
read-only state source (same-origin API, or a declared backend adapter). Optional: `declaredReads` and
`--get-policy declared-only` for strict read scoping.

What it does not do yet: author claims automatically; follow state-changing workflows (checkout, submit);
compare claims across personas or sessions; read databases directly; prove data correctness when UI, API and
database share the same wrong value.

Why this one: it is the only end-to-end path with real-application evidence, it produces a binary,
checkable result a team can act on, and it needs neither exploration nor process models. It stays general
through contracts and adapters; nothing in the engine names a target.

## Alternatives not chosen as the first product

| Alternative | Why not first |
|---|---|
| Process mining from scan logs (`src/process-*.js`, ~7,000 lines) | Largest subsystem; its only real input is one run-derived log with one variant. Mature engines exist (PM4Py, Celonis); keep export (XES, OCEL 2.0) instead of competing on discovery. |
| Autonomous exploration / AI QA | Crowded market; exploration has no real-application evidence; findings without a declared oracle stay "observed". |
| Deep behaviour, time travel, counterfactuals | Fixture-only; the historical-replay modules are not reachable from the CLI. |
| Release governance (sentinel, gate, memory) | Valuable only on top of trustworthy findings; depends on the chosen core. |
| Multi-persona collision | Compares presentation profiles, not concurrent sessions; needs supplied sessions. |

These stay in the repository; they are frozen (bug fixes only) until the first product has customer evidence.

## Component decisions

Licences and release facts were checked against primary sources on 2026-10-29; see the reuse research record
kept with the assessment (outside the repository).

| Layer | Decision | Component | Reason |
|---|---|---|---|
| Browser driver, routing guard | REUSE | Playwright (Apache-2.0) | Already the runtime; pin an exact tested version instead of `^1.57.0`. |
| Claim reading | ADAPT (next) | Playwright aria snapshot / role locators | Reads claims per element; the line-break fix in e061043 is the minimal correction, element scoping is the structural one. |
| Text negation | KEEP custom | `src/ui-claims.js` | NLP libraries see the same flattened text; the defect was lost structure, not grammar. |
| Process discovery / conformance | KEEP core, REJECT bundling PM4Py | PM4Py is AGPL-3.0-or-later | Export XES/OCEL for customer-side tools; never bundle or call PM4Py from the product without counsel. |
| Trace correlation | REUSE (format), DEFER SDK | W3C Trace Context; OpenTelemetry | A `traceparent` header gives most of the value; the SDK is 0.x and large. Tempo is AGPL: query only, never bundle. |
| Input validation | REUSE | JSON Schema 2020-12 + Ajv (MIT) | Publish schemas for the customer-authored contracts; first runtime dependency, or tests-only as a fallback. |
| Evidence envelope | ADAPT | DSSE + in-toto Statement (Apache-2.0) | Standard verifiers; keep Ed25519 keys. Do not default customer evidence to public transparency logs (Rekor). |
| Canonical JSON | ADAPT | RFC 8785 rules (or a vetted library) | Local `canonicalize()` emits invalid JSON for `undefined` and maps NaN/Infinity to null. |
| SARIF | KEEP custom, validate in CI | `@microsoft/sarif-multitool` (MIT) | Output uses `http://` URIs, no `region`, version `0.4.0`; GitHub upload untested. |
| Accessibility (UX-001) | ADAPT | `@axe-core/playwright` (MPL-2.0, unmodified) | Replaces a single-label heuristic; MPL obligations apply only to modified axe files. |
| Disposable targets | REUSE | Docker Compose; Testcontainers (dev) | Replace hand-built `docker run` sequences in validation and CI. |
| State model, graph | KEEP | `src/state-model.js`, `src/graph.js` | XState solves a different problem; graph is 14 lines. |
| Contract/API testing | REJECT for the product | Pact, Schemathesis | Need both sides or send state-changing requests by design. |

## Known limitations after e061043

- Line-aware negation applies to business-truth claims only. `classifyUiClaim` / `classifyUiChange` (used by
  CONTRADICTION-001/002, TRUTH-*, contracts, invariants) still read flattened text.
- A negation split across two rendered lines no longer negates (for example `<p>Payment</p><p>not completed</p>`).
- Console attribution needs the logged object to name the exact URL WITNESS blocked; a bare
  `TypeError: Failed to fetch` is still reported as CONSOLE-001.
- `--get-policy declared-only` blocks XHR-loaded static files (translation JSON), which reduces page fidelity.
- `witness replay` re-runs a page-load business-truth finding under the guard from the bundle's verified chain;
  findings that depend on an action, and other finding codes, still get only a page-open script.
- Production licence trust roots are empty; real runs use development licences.
