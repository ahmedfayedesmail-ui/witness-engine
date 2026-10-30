# WITNESS Engine — v0.9.1

> **Application Truth Engine** — give it an application URL and, optionally, the source repository. WITNESS builds a behavioral map, explores safe user paths, compares visible behavior with machine behavior, and preserves evidence that can be replayed and verified.

## What this is trying to become

The goal is simple enough to explain to a non-engineer:

**“Give WITNESS your website or app. Let it experience the product like real users, find what is wrong or inconsistent, show you exactly what happened, and remember what changed next time.”**

The system is intentionally built around proof rather than AI theater. A result is separated into:

- **Observed** — something directly recorded by the browser/runtime.
- **Confirmed** — a problem reproduced during the run with evidence.
- **Review required** — suspicious behavior that needs policy or human judgment.
- **Blocked** — an action WITNESS intentionally refused for safety or missing authorization.

AI can become a planning layer later, but the evidence layer remains deterministic.

## v0.4: from scanning pages to testing user journeys

### 1. Auto persona planning

Use `--personas auto` and WITNESS reads the repository's role signals to choose relevant profiles. Built-ins include Guest, Customer, Seller, Admin, Owner, Unauthorized, Mobile, RTL and Desktop.

Authentication is never fabricated. If a role has no real Playwright session profile, WITNESS records that fact and still tests what can legitimately be observed.

### 2. Behavior truth model

Each explored action now produces a compact contract observation connecting:

`persona → page → action → before state → network → after state → transition`

The scanner records route changes, visible state changes, no-visible-change outcomes and degraded transitions caused by failed requests.

### 3. Contradiction + invariant engine

WITNESS does more than count HTTP errors. It looks for contradictions such as:

- visible success after a failed operation;
- error UI after otherwise successful responses;
- a safe action that produces no observable browser/network change;
- a navigation action that lands on a not-found state.

These are designed to be evidence-backed observations, not guesses produced by a model.

### 4. Replay artifacts

When a browser finding is confirmed, WITNESS can write a standalone Playwright replay script next to the screenshot and structured evidence. The intent is that a developer can reproduce the same issue instead of reading a vague bug report.

### 4a. Deep Behavioral Intelligence

The four Deep Behavioral capabilities are now exposed as one evidence-first analysis surface:

- **Counterfactual Behavioral Analysis** — bounded, deterministic intervention planning and fixture-only execution artifacts for safe reorder, retry, timing, concurrency and replay scenarios.
- **Reachable Invalid State** — records the initial state, transition path, violating transition, invariant, state digest and evidence references; path minimization is explicitly bounded and does not claim global optimality.
- **Behavioral Causality / Time-Travel Diagnosis** — distinguishes hypothesis, observation, repetition, intervention support, replay-proven evidence and full causal proof. The verifier only permits causal wording at the replay-proven/full-proof levels.
- **Behavioral Archaeology** — correlates behavior memory with Git history, bounded historical replay and known-good/known-bad windows without treating historical correlation as commit causality.

The primary composition surface is:

`witness deep case --historical-window <window.json> --counterfactual-execution <execution.json> [--replay-evidence <replay.json>] [--invalid-state-evidence <invalid-state.json>] [--invariant <invariant.json>] [--initial-state <state.json>] [--output <case.json>]`

The case artifact is `witness-deep-behavior-case.v1`. It records input digests, nested evidence/proof artifacts, the causal claim level, safety boundary, evidence references and a deterministic fingerprint.

Deep analysis is intentionally **fail-closed**. The normal scanner may generate a `witness-counterfactual-plan.v1` but does not execute interventions in an unknown environment. Historical replay runs in an isolated local Git worktree. The unified case workflow performs analysis only; it does not perform browser exploration, Git replay, production mutation, authentication or billing.

For the complete artifact map, evidence rules, negative-path behavior, CLI boundaries, repeated/adversarial validation and the final integrated fixture demonstration, see **[docs/deep-behavioral.md](docs/deep-behavioral.md)**.

### 5. Source + runtime together

Repository inspection now records more than file names: candidate routes, backend/network surfaces, role vocabulary, state vocabulary and UI action signals. Runtime findings can therefore be read alongside the source map.

### 6. Behavior memory

Baseline comparison remains part of the core. A second run can show what changed from the previous proof:

`old behavior → new behavior → new findings → resolved findings`

This is the beginning of making WITNESS useful in CI, not just useful once.

### 6a. Regression Memory release control

Persistent `--memory` history now compares route/action state across runs. A previously observed `forbidden` or `auth-required` boundary becoming accessible for the same persona is emitted as a high-severity authorization regression and causes the release gate to fail.

A reviewed critical-workflow policy can additionally make one sensitive boundary explicit, for example a refund or wallet route. The proof is deterministic and signed; it does not execute destructive actions.

See **[docs/regression-memory-critical-workflow.md](docs/regression-memory-critical-workflow.md)**.

### 7. Stateful journey + re-entry testing

With `--explore`, WITNESS now keeps the same browser session while it follows a bounded chain of safe interactions. Safe navigation actions are also probed for re-entry: WITNESS returns to the original page and tries the same navigation again. This targets a class of bugs that one-shot crawlers often miss, including stale UI state, broken back-navigation, missing targets and dashboard re-entry failures.

### 8. Coverage and CI output

Every scan now emits `coverage.json` with repository-route coverage and per-persona execution counts, plus `results.sarif` for CI systems that understand SARIF. `policy.json` records the safety contract used for the run.

## Modes

**Full Scan** — broad discovery and safe exploration.

**Focus Scan** — concentrate on a named feature, route or area.

**Change Scan** — start from the repository diff and use it to guide investigation.

## Process Mining

The `witness process` command provides a local, evidence-first process-analysis workflow alongside application scanning. The native engine supports case-centric event-log validation, process variants and performance summaries, multi-run baselines, variant drift/similarity, reference-model conformance, deterministic plain-language insights in English/Spanish/Arabic, and JSON OCEL 2.0 import with object-relationship/lifecycle summaries. For the common CSV path, `witness process auto` runs guarded mapping, analysis, readiness checks and plain-language insights in one command; uncertain mappings stop for review instead of being guessed. Add `--summary-output ./process-summary.txt` to create a phone-friendly, localized text explanation without raw event rows.

A typical CSV path is:

```bash
# Inspect likely columns first; ambiguous mappings are routed to review.
witness process auto --input ./orders.csv --output ./process-report.json --summary-output ./process-summary.txt --locale en

# Use the detailed, multi-step path when you need to inspect each artifact:
witness process suggest-csv-mapping --input ./orders.csv --output ./mapping.json

# Revalidate the same SHA-256-bound source and create a canonical event log.
witness process import-csv-auto --input ./orders.csv --mapping ./mapping.json --output ./orders-events.json

# Analyze the event log.
witness process analyze --input ./orders-events.json --output ./orders-analysis.json

# Compare observed paths with an explicit reference model.
witness process conformance --input ./orders-events.json --model ./reference-model.json --output ./conformance.json

# Produce evidence-linked, non-causal language for business readers.
witness process insights --analysis ./orders-analysis.json --conformance ./conformance.json --output ./insights.json --locale en
```

XES and object-centric data are supported through `witness process import-xes`, `import-ocel`, `analyze-ocel`, and `insights-ocel`. WITNESS browser runs can be converted through `analyze-run`; `audit-run-log` checks that the event log exactly matches the recorded observation source. Repeated analyses can be managed with `witness process baseline init|append|compare|timeline`. Run `witness process --help` for the command contract.

**Scope and evidence limits:** the readiness command is an exploratory data-quality gate, never a production-readiness certification. Conformance currently checks declared activities, start/end activities and adjacent transitions; it is not Petri-net alignment. OCEL insights preserve object-centric semantics and do not guess a case type, but do not claim object-centric Petri-net discovery. A WITNESS exploration trace is not automatically a business-process event log: use explicit case correlation and authentic event timestamps for operational conclusions. Observed browser timestamps describe when WITNESS recorded a state, not when a business event occurred. The optional Rust4PM adapter is not treated as verified until its installed version and runtime behavior are explicitly checked. Representative authorized customer data and end-to-end validation are still required before production claims.

## CLI

### Launch quick start

The supported 0.9.1 CLI contract is captured in **[docs/quick-start-guide.md](docs/quick-start-guide.md)**, including remote authorization, local/private development with `--local`, license lifecycle behavior, Enterprise Shield feature messaging, and operator support.

### Published-package path

After the public npm package is published, the CLI can be invoked without checking out the repository:

```bash
npx --yes @witness-engine/cli doctor
npx --yes @witness-engine/cli setup
npx --yes @witness-engine/cli --help
```

The repository remains the source-of-truth development path.

### Protection Engine Add-on

Enterprise Shield can be extended with the **Protection Engine Add-on ($999 one-time per repository)**. It adds a signed protection surface that combines publisher-authenticated evidence, the strict release gate, and critical-workflow proof into a deterministic `ALLOW_RELEASE` / `BLOCK_RELEASE` decision. The implementation is documented in [docs/protection-engine-addon.md](docs/protection-engine-addon.md). Live provider checkout remains gated until provider SKU/variant and entitlement fulfillment are verified.

### Fastest setup

From a checked-out WITNESS repository:

```bash
npm install
```

`npm install` automatically attempts to provision the Playwright Chromium browser. It is safe to skip the download with `WITNESS_SKIP_BROWSER_SETUP=1`. If Playwright Chromium is unavailable but a system Chromium exists, WITNESS uses its native CDP fallback.

Check the runtime:

```bash
npx witness doctor
```

Or explicitly repair/provision the browser layer:

```bash
npx witness setup
```

For a fresh checkout where you want install + browser setup in one command:

```bash
bash ./scripts/install.sh
```

Then a scan is a single command:

```bash
npx witness scan \
  --url https://your-staging-app.example \
  --repo /path/to/repo \
  --mode full \
  --personas auto \
  --explore \
  --output ./witness-run
```

Verify the resulting evidence bundle with:

```bash
npx witness verify --bundle ./witness-run
```

Manual interactive authentication still requires Playwright because the user must complete the sign-in flow in a visible browser.

Authenticated sessions can be supplied without printing their contents:

```bash
node ./bin/witness.js scan \
  --url https://your-staging-app.example \
  --profiles ./profiles.example.json \
  --personas customer,seller,admin,owner \
  --explore
```

No default telemetry or source upload exists in the core.

## Commercial Layer — License Contract v1

WITNESS now has a local, cryptographically verifiable license contract. The verifier checks an Ed25519 signature, exact normalized GitHub repository binding, validity window, active license status and optional feature/plan requirements without contacting a hosted service.

Verify a license in CI or locally:

~~~bash
witness license verify \
  --license ./witness-license.json \
  --repo . \
  --public-key ./witness-license-public.pem
~~~

The public key may also be supplied through `WITNESS_LICENSE_PUBLIC_KEY` or a kid-keyed `WITNESS_LICENSE_PUBLIC_KEYS` JSON object. Billing, issuance, revocation, short-lived lease refresh and pricing configuration remain outside the engine in this first commercial-layer step.


## Unreleased: Business Truth Contract Draft Generation

WITNESS can now generate a deterministic, non-authoritative draft pack from existing repository understanding and optional runtime evidence.

The draft layer deliberately does **not** invent business semantics. Candidate API paths, correlated routes, runtime requests, state vocabulary, and source files are recorded as provenance. Business-state assertions and UI success claims remain unapproved until a human reviewer fills and approves a `witness-business-truth.v1` contract.

Generate drafts:

```bash
witness truth-drafts init \
  --repo . \
  --result ./witness-run/result.json \
  --contracts ./witness-contracts.json \
  --output ./witness-business-truth-drafts.json
```

Review the JSON and explicitly populate `reviewer.status=approved`, reviewer identity/time, and `reviewer.approvedContract`. Only then can the deterministic contract be promoted:

```bash
witness truth-drafts promote \
  --input ./witness-business-truth-drafts.json \
  --output ./witness-business-truth.json
```

Promotion re-validates the resulting contract through the existing Business Truth loader. The draft artifact is advisory; the promoted `witness-business-truth.v1` file is the enforceable contract input.

## v0.8: Business Truth Evidence

WITNESS can now join a safe browser observation to a configured, read-only, same-origin API/state observation. A business-truth check declares the browser claim, the API endpoint, and the state assertions that must agree.

Example contract:

`browser success claim` → `GET /api/order/42` → `payment_status=paid` + `status=paid`

The engine records a tamper-evident observation. If the browser claims success while the read-only API/state assertions disagree, WITNESS emits `BUSINESS-TRUTH-001` as a confirmed contradiction. It does so only for checks scoped with `when.pathPattern` and only from a usable API read; redirects, authentication failures, unavailable responses, unreadable bodies and ambiguous claims are recorded as `INCONCLUSIVE` with a reason (see `docs/v0.8-business-truth.md`). API reads are limited to GET/HEAD, same-origin, credential-free URLs, and use the current browser session; destructive methods are rejected.

Run with:

```bash
witness scan --url <authorized-target> --grant grant.json --personas customer --explore --truth ./examples/business-truth.example.json
```

The v0.8 core does not treat the API read as permission: the surrounding WITNESS authorization grant is still mandatory.

The operator workflow for a claim check (setup, a walkthrough on the bundled demo, exit codes for CI, limits and recovery) is in [docs/claim-check.md](docs/claim-check.md).

## Safety contract

WITNESS is designed for local or staging use first. Destructive actions remain blocked by default: payment, purchase, delete, refund, publish, approve/reject, account removal, transfer, charge and similar actions are not automatically executed.

The engine never invents authentication. Real session state may be supplied through a Playwright `storageState` file, but its contents are not written into evidence.

## Current architecture

```text
Application URL ────────┐
                        ├─ Discovery ──> Behavior Map
Repository ─────────────┘                     │
                                             ▼
                                  Persona Exploration Plan
                                             │
                                             ▼
                                      Real Browser Run
                                             │
                          ┌──────────────────┼──────────────────┐
                          ▼                  ▼                  ▼
                         DOM              Network            Runtime
                          │                  │                  │
                          └──────────────────┼──────────────────┘
                                             ▼
                                     Truth / Invariant Layer
                                             │
                           ┌─────────────────┴─────────────────┐
                           ▼                                   ▼
                     Confirmed Finding                 Evidence Timeline
                           │                                   │
                           └───────────────┬───────────────────┘
                                           ▼
                                     Replay + Report
```

The long-term graph is:

`source → route → persona → state → action → request → result → side effect → evidence → replay`

## Product philosophy

The product should be useful before AI, safer than an uncontrolled browser agent, and increasingly valuable as its behavior memory grows. The core asset is the application behavior/evidence graph, not a specific model provider.

The commercial direction is intentionally secondary to proof of user value. A future paid layer can add team history, CI orchestration, parallel browsers, enterprise policy, private runners, audit exports and optional hosted intelligence while the local engine stays usable.

## v0.7 Application Sentinel + Truth Contracts

A URL is not permission. Deep scans now require an explicit WITNESS authorization grant.


### v0.6: from behavior logging to application memory + governance

WITNESS now emits a durable **State Model** that records observed states and transitions by persona. A compatible baseline can be compared to detect added/removed states, new divergences, and resolved divergences.

A **Change Impact** layer translates the Git diff into affected product surfaces (auth, commerce, inventory, role surfaces, localization, notifications, etc.) and recommended personas/routes to investigate.

A **Persona Simulation Plan** generates safe, deterministic investigation objectives. This is deliberately provider-neutral: an AI model may expand the plan later, but model output never bypasses authorization or safety policy.

An **Application Sentinel** combines behavior memory, change impact, persona simulation, evidence and release policy into `sentinel.json`. The release gate fails on confirmed high-severity issues and confirmed truth/authorization/journey contradictions, blocks on safety/authorization conditions, and can optionally enforce stricter medium-severity or coverage thresholds.

New artifacts include:
- `state-model.json`
- `state-diff` data inside `result.json` / `behavior.json`
- `persona-simulation.json`
- `change-impact.json`
- `sentinel.json`

The key principle is **evidence first, intelligence second**.

### v0.7: Truth Contracts

A team can generate contract candidates from its repository and review them into a `witness-contracts.v1` file. Supported types include role-route protection, document locale consistency, no-success-after-network-error, and visible-text assertions. Contracts run against observed evidence and cannot bypass safety or authorization.

```bash
witness contracts init --repo . --output ./witness-contracts.json
witness scan --url https://staging.example --grant ./grant.json --repo . --contracts ./witness-contracts.json --explore
```

Business-specific database invariants are not guessed. A later adapter layer can prove approved invariants through read-only evidence sources.

### Explicit CI/release gate

Use an explicit gate when you want WITNESS to participate in release governance:

```bash
witness gate --result ./witness-run/result.json
witness gate --result ./witness-run/result.json --fail-on-medium --min-route-coverage 0.80
```

Or evaluate the gate at the end of a scan:

```bash
witness scan --url https://staging.example --grant ./grant.json --repo . --explore --gate
```

Without `--strict` the gate only reports. `witness gate` exits 0 whatever the gate status, and `scan --gate` exits 0 unless the scan was blocked (12); a scan without `--gate` exits 10 when it has any confirmed or observed finding. Failing a pipeline on the gate status is Strict mode, an Enterprise Shield feature (below). In reporting mode `witness gate --result` reads the `result.json` it is given without verifying the evidence bundle; `witness gate --bundle ./witness-run --evidence-public-key <pem>` reads it only from a signed bundle whose manifest names its digest, and exits 2 on anything else.

To fail a CI step on the claims a scan checked, use the claims report, which reads the verified hash chain:

```bash
witness claims report --bundle ./witness-run --fail-on contradiction
```

It exits 10 when a claim is CONTRADICTION. With `--fail-on not-decided` it also exits 21 when a claim is NOT DECIDED, a declared claim was not checked, or no claim was checked. `examples/github-actions-witness.yml` runs it against an application started inside the CI job.

### Phase 2: Signed Release Decision + Fail-Closed Recovery

Enterprise Strict mode can now emit a signed `witness-release-decision.v1` audit artifact. The artifact binds the decision to the exact WITNESS `runId`, `repositoryHead`, the evidence bundle it was made over (its `evidenceSha256` and `resultSha256`), release-gate policy digest, gate status/metrics, and observed authorization/critical-workflow/behavior-drift regressions.

Generate an authenticated decision artifact during a strict gate:

```bash
witness gate \
  --bundle ./witness-run \
  --evidence-public-key ./witness-evidence-publisher-public.pem \
  --strict \
  --license ./witness-license.json \
  --license-public-key ./witness-license-public.pem \
  --decision-proof ./witness-release-decision.json \
  --decision-signing-key ./decision-publisher-private.pem \
  --decision-signing-key-id decision-key-2026
```

Verify the artifact independently:

```bash
witness proof decision-verify \
  --input ./witness-release-decision.json \
  --decision-public-key ./decision-publisher-public.pem
```

`decision-verify` checks the decision's signature. To check that the decision was made over a bundle you hold, add `--bundle ./witness-run --evidence-public-key ./evidence-publisher-public.pem`: the bundle must verify, and its digests and run id must be the ones the decision names (exit 11 otherwise). The same command verifies a `witness protect` decision.

Strict enforcement is fail-closed: `PASS` remains allowed; every non-`PASS` gate state produces a signed `BLOCK` decision when a decision artifact is requested. The existing PostgreSQL Lease Orchestrator is covered by concurrent replay and crash-window simulations proving that the durable operation key returns the original lease without creating a second lease generation.

### Unreleased: Regression Timeline + Enterprise Strict Release Gate

Regression Memory now exposes a derived `witness-regression-timeline.v1` artifact. It links consecutive WITNESS runs by run ID and repository head, preserving observed authorization regressions, critical-workflow regressions, behavioral drift, new findings, and resolved findings without creating a second persistence layer.

The explicit release gate is **reporting-only by default**. A failed gate is reported but does not return a blocking exit code:

```bash
witness gate --result ./witness-run/result.json
```

Enterprise Shield can opt into pipeline enforcement with `--strict`. Strict mode requires a signed Enterprise license carrying the `strict-release-gate` feature and returns a non-zero exit when the existing deterministic release gate fails:

```bash
witness gate \
  --bundle ./witness-run \
  --evidence-public-key ./witness-evidence-publisher-public.pem \
  --strict \
  --license ./witness-license.json \
  --license-public-key ./witness-license-public.pem
```

In Strict mode `witness gate` reads `result.json` only from a publisher-authenticated bundle whose signed manifest names its digest, so the scan must be signed (`--evidence-signing-key` and `--evidence-signing-key-id`, or the variables in `docs/evidence-signing.md`) and the gate given the publisher's public key (`--evidence-public-key`). An edited, re-pointed or unsigned result, and a bundle written before scans recorded the digest, are refused (exit 2) and no decision is signed.

The same `--strict` flag can be used with `witness scan`; it evaluates the completed scan through the same enforcement plane rather than introducing a second detection engine. Existing Enterprise licenses must be intentionally reissued under the updated exact entitlement contract before they can use Strict mode.

### Human flow

1. Generate a one-time challenge with `witness target challenge --url <URL>`.
2. Publish the challenge as an HTTPS file or DNS TXT record.
3. Verify it and save a grant with `witness target verify ... --output grant.json`.
4. For authenticated personas, run `witness auth --url <URL> --persona customer --grant grant.json --output profiles/customer.storage.json` and log in manually in the opened browser.
5. Run the scan with `witness scan --url <URL> --grant grant.json --profiles profiles.json --explore`.

For local/private development, use `witness target authorize-local --url <URL> --repo <git-repository>`.

### Control Plane UI

Run `npm start` and open the printed local URL. The control plane can generate challenges and launch authorized scans without requiring a cloud account.

The same local server also exposes a read-only Evidence Dashboard at `/evidence`. It lists persisted WITNESS runs, shows findings, business-truth observations, persona-collision candidates, Sentinel/coverage data, the tamper-evident evidence timeline, and the result of independently verifying each run's evidence chain. It reads the existing `~/.witness/runs` artifacts and adds no separate database or telemetry path.

See `docs/evidence-dashboard.md` for the evidence boundaries and local API surface.

### Public Proof Feed

A finalized publisher-authenticated run can be reduced to a safe, signed public metric snapshot for a landing page or status surface:

```bash
witness proof publish --bundle ./witness-run --output ./public/witness-public-proof.json
witness proof verify --input ./public/witness-public-proof.json --evidence-public-key ./evidence-publisher-public.pem
```

See `docs/public-proof-feed.md` for the public schema, trust boundary and landing-page consumption contract.
### Live Billing Activation

Production billing has an explicit fail-closed activation gate. Provider credentials are runtime-only deployment secrets; they are never stored in the repository.

```bash
witness billing live-preflight --confirm-live
```

The preflight validates the live Lemon Squeezy configuration shape and the production Authority boundary without creating a charge. See `docs/live-billing-activation.md` for the production secret contract and provider webhook gates.

### Operational Launch Preparation

Production secret-file preparation, the Vercel signed-public-proof build, and the post-launch operational preflight are documented in `docs/operational-launch-gates.md`.

```bash
node ./scripts/prepare-production-vault.mjs
node ./scripts/build-vercel-public-proof.mjs
node ./scripts/post-launch-preflight.mjs
```

The Vercel build verifies the signed public proof before deployment and the landing page reads the resulting JSON instead of embedding proof metrics in source.

### Safety boundary

- No deep scan or browser exploration on an arbitrary URL without authorization.
- `witness target probe` is the only pre-authorization network action and is read-only.
- Public discovery is explicitly separated and read-only.
- Private network addresses are blocked unless local authorization/explicit flags are used.
- Browser passwords are never requested or uploaded.
- Destructive/commercial actions remain denied by default.


## Public release

The public-release contract is documented in `docs/public-release.md`. A release must pass unit tests, package-safety validation, runtime doctor, and the repository CI workflow before publication.


## Measured compatibility and commercial value

WITNESS maintains a measured compatibility envelope rather than claiming compatibility with every website or system in existence. The matrix records supported, boundary-only and unmeasured categories with explicit evidence in [docs/compatibility-envelope.md](docs/compatibility-envelope.md) and [docs/compatibility-matrix.v1.json](docs/compatibility-matrix.v1.json). Run the deterministic local matrix with `npm run test:compatibility`.

Commercial readiness follows the same evidence rule: a paid capability is sale-ready only when capability, safety boundary, customer outcome and reproducibility are all demonstrated. See [docs/commercial-value-gate.md](docs/commercial-value-gate.md).

## Customer Proof of Value

WITNESS is sold on measured customer outcomes, not a feature-count promise. Before a recurring purchase, a proof engagement should answer: **What did WITNESS prove for us that we could not prove as reliably or as quickly ourselves?**

The local CLI can turn a WITNESS result plus explicit customer outcome inputs into a `witness-value-proof.v1` artifact:

    witness value proof --bundle ./witness-run --outcome ./docs/value-proof-input.example.json --plan pro --output ./witness-value-proof.json

The artifact separates WITNESS observations from customer-supplied economic inputs and derives the economics without inventing savings. See [docs/customer-proof-of-value.md](docs/customer-proof-of-value.md).

If a proof run produces no clear customer value, the correct commercial outcome is to keep improving the product rather than pressure the customer to buy.