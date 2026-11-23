# WITNESS Process Intelligence — Architecture Decision & Research Note

**Date:** 2026-10-22
**Status:** Proposed architecture direction; not yet approved by repository integration tests.
**Scope:** WITNESS Phase E checkpoint and the design direction for integrated Process Intelligence.
**Repository:** `ahmedfayedesmail-ui/witness-engine`

## 1. Executive decision

WITNESS should not copy Celonis' proprietary product or attempt to reproduce it by accumulating disconnected Process Mining features. It should integrate a proven, legally usable process-mining engine behind a WITNESS-owned adapter boundary, then connect that engine to WITNESS' distinctive runtime observations, behavior graph, evidence, causal diagnosis, multi-persona analysis, historical replay, and release governance.

**Primary engine candidate for a proof-of-fit:** Rust4PM (`process_mining` / `r4pm`), dual-licensed under MIT or Apache-2.0 according to its public project documentation. Its published capability surface includes XES and OCEL support, case- and object-centric process discovery, directly-follows graphs, variants, filters/transforms, and alignment-based conformance against Petri nets. The separate Propel studio demonstrates a reusable UI around this engine, but WITNESS should not transplant Propel's UI as a second product. The engine candidate still requires a controlled technical, dependency-license, capability, performance, and stability evaluation before adoption. [1][2][3]

**Secondary integration:** provide an optional Celonis connector for customers who already use Celonis and have authorized API access. Celonis' APIs expose data-ingestion and process-intelligence interfaces, subject to Celonis authentication, permissions, pagination, quotas, and rate limits. This is a connector to a customer's licensed Celonis environment—not a way to copy or embed Celonis itself. [4]

**Do not select PM4Py's AGPL open-source distribution for direct integration into WITNESS' closed-source commercial distribution without a dedicated license/legal review.** PM4Py's project states that its GitHub version is AGPL-3.0 and that a separate commercial license is offered for closed-source environments. [5]

This is a recommended direction, not a claim that an engine has already been integrated or accepted.

## 2. Why this is not a restart

The current MASTER HANDOFF checkpoint remains **Phase E: Multi-Run Process Baselines, especially CLI integration and focused integration tests**. The handoff explicitly says to inspect and preserve existing work, finish Phase E, run targeted tests, verify Git/diffs, and only then accept the phase. The original GitHub branch archive has now been inspected in an isolated workspace. The integration candidate is based on that branch snapshot, but the archive itself contains no `.git` metadata, so exact working-tree status must still be checked in a genuine Git checkout before Phase E can be accepted.

The strategy change is at the architecture/engine-selection level. Existing WITNESS behavior evidence, baseline/drift work, CLI conventions, security boundaries, and acceptance discipline are preserved. No phase is declared complete by this document.

## 3. What to learn from Celonis — capability map, not source-code copying

Celonis' public process-mining overview identifies several capability groups: data extraction/preparation and integration; cross-system visibility; object-centric process understanding; conformance checking; benchmarking; simulation; prescriptive automation; and integration with complementary tools. [6]

Translate these into WITNESS requirements:

| Capability area | Intended WITNESS behavior | Candidate implementation path | Acceptance evidence required |
|---|---|---|---|
| Data ingestion and preparation | Discover files/schemas, profile quality, suggest mappings, retain lineage, support read-only integrations | Native import adapters plus connector interface | Fixture corpus covering malformed, partial, multilingual, and large inputs |
| Classical event-log mining | Discover activities, directly-follows relations, variants, case and activity metrics | Rust4PM candidate behind `ProcessEngine` adapter | Golden XES/CSV datasets with expected metrics and deterministic outputs |
| Object-centric mining | Model events related to multiple business objects, their types, attributes, and relationships | OCEL 2.x canonical adapter plus object-centric engine functions | OCEL 2.0/2.1 conformance fixtures and cross-object edge cases |
| Performance analysis | Throughput/cycle time, waiting time, distributions, bottlenecks and segment comparisons | Engine metrics + WITNESS evidence-linked metrics | Independently calculated oracle values, missing-time tests, percentile tests |
| Conformance | Compare observed behavior to an explicit reference model; report fitness and concrete deviations | Engine conformance functions + WITNESS finding/evidence adapters | Positive and negative traces, allowed deviations, replayable violation evidence |
| Root-cause investigation | Rank candidate contributors to a deviation without mislabelling correlation as causation | WITNESS causal evidence bridge, stratification and controlled counterfactuals | Evidence-grade ladder, confounding tests, clear causal vs correlational labels |
| Baselines and variant drift | Compare a run with an immutable initial baseline and show history | Existing WITNESS Phase E baseline/drift work | Preservation tests, repeated-run tests, zero-denominator and incomplete-data cases |
| Simulation / counterfactual | Explore proposed changes without changing live systems | Extend WITNESS safe simulation around observed process models | Synthetic or isolated models; no live side effects; uncertainty reported |
| Cross-system integrations | Join process records across systems and optionally retrieve existing Celonis intelligence | Connector plug-ins with explicit credentials and permissions | Contract tests, pagination/rate-limit handling, redaction, source provenance |
| Guided user experience | A customer should not need to learn process-mining notation or PQL for common work | Auto-profiling, suggested case/object/activity/timestamp roles, guided approval only for ambiguity | Usability tests and measured mapping accuracy; no silent semantic guesses |
| Governance and release safety | Turn findings into traceable software-behavior evidence and guarded release decisions | WITNESS-native behavior graph, signatures, evidence bundle and release gate | Independently verified bundles and negative/security-path tests |

This is a scope map, not a claim that Celonis provides every feature identically or that a candidate engine already satisfies the requirements.

## 4. Target architecture

### Layer A — Source and connector adapters

1. **WITNESS-native observations:** settled browser journey transitions, re-entry probes, persona context, route/state changes, application findings and evidence references.
2. **Common event data:** CSV and database/query exports; then XES and OCEL 2.x/2.1 ingestion/export.
3. **Application/system connectors:** authorized REST/OpenAPI and read-only DB/ERP adapters, added by explicit source connector contracts rather than hard-coding one system.
4. **Optional Celonis connector:** use customer-authorized Celonis APIs for ingestion/query/export features actually made available by that account and API family. Do not silently assume every API is enabled.

Every connector must preserve source identity, acquisition time, source event time, mapping decisions, completeness status, and provenance. Any data collection against a live application or external system requires explicit authorization under WITNESS' current safety rules.

### Layer B — WITNESS canonical process model

Support **two related but non-identical representations**:

- **Case-centric event log:** event ID, case ID, activity, source event timestamp, ordering information, attributes, source-system reference, and quality/provenance metadata.
- **Object-centric event log:** events, typed objects, object attributes, event-to-object relations, object-to-object relations, relationship qualifiers, and their temporal changes as supported by the target OCEL version.

Do not flatten object-centric relationships into one arbitrary case ID and discard joins. A process can span orders, payments, invoices, users, sessions, tickets, or software entities simultaneously. OCEL 2.0's official description specifically represents events, objects, and typed relationships; its specification describes JSON, XML, and SQLite exchange formats, with the OCEL 2.1 revision adding CSV and bundled CSV/Parquet formats. [7][8]

**Critical timestamp rule:** WITNESS `observedAt` records when WITNESS observed a settled browser transition. It is observation provenance, not automatically the business-event timestamp of an order/payment/etc. Preserve the distinction in the schema and in the user interface. Never fabricate missing source timestamps. `observedSequence` can break ties inside a WITNESS observation stream, but it must not be presented as a source-system chronology beyond that stream.

### Layer C — Engine provider boundary

Create a stable WITNESS-owned interface—conceptually `ProcessEngine`—which isolates engine-specific structures from the rest of the product. The minimum contract should cover:

- validate/import/export;
- process discovery and directly-follows graphs;
- variant discovery and comparison;
- performance metrics;
- filters and transformations;
- model-based conformance;
- object-centric discovery when supported;
- structured diagnostics, limits, capability metadata and deterministic result envelopes.

A candidate provider is not considered production-ready until its functions are pinned/versioned and wrapped with input limits, timeouts/cancellation, structured errors, memory limits where possible, deterministic serialization, and a known licensing/attribution record. Keep the current native WITNESS analyzer as a fallback/verification path until oracle comparisons establish parity. Never make an engine swap silently change metric semantics.

### Layer D — WITNESS intelligence and behavioral truth

This layer is the differentiator and should not be delegated blindly to a generic mining engine:

- connect process-level paths to the behavior graph and actual WITNESS runtime evidence;
- identify reachable invalid states and cross-persona collisions;
- preserve the E0–E5 causal evidence ladder;
- support counterfactual analysis and historical replay only when the needed evidence is actually available;
- track behavioral archaeology and baseline/variant changes across releases;
- produce source-linked findings and signed governance evidence.

The engine may discover a statistical association or process deviation. WITNESS must not label that observation a proven cause without the required causal evidence.

### Layer E — One product experience

Users interact with WITNESS' CLI/API/dashboard and receive guided workflows, recommendations, explanations, and evidence. They should not have to operate a separate Propel or Celonis UI for normal WITNESS tasks, nor learn PQL. Engine components may run as an internal library or isolated local process; that implementation choice is separate from the user-facing product boundary.

## 5. Engine options and decision rationale

| Option | Advantages | Risks/constraints | Current disposition |
|---|---|---|---|
| Copy/embed Celonis itself | Would appear to shortcut feature development | Proprietary product/source/UI cannot simply be copied; platform access is commercial and API capabilities depend on customer access. It would also make WITNESS dependent on a separate platform rather than self-contained. | **Rejected** as an implementation strategy; keep an authorized optional API connector. |
| Rust4PM process-mining core | MIT OR Apache-2.0 dual license in its public repo; documented XES/OCEL support and broad case/object-centric analysis surface. | Smaller ecosystem than Celonis; its CLI documentation calls the CLI beta and warns that the API surface may change. Native/WASM integration, maturity, benchmarks, transitive licenses, and parity still need validation. [1][2][3][9] | **Preferred proof-of-fit candidate**, not yet adopted. Pin a version and hide it behind an adapter. |
| Propel studio/UI | Demonstrates a working studio atop Rust4PM with import, graphs, variants, conformance, filtering/transforms, Petri-net editing and pipeline composition. | A separate application/UI is not the WITNESS integration goal; component reuse and release/maturity must be checked individually. [2][3] | Research/reuse reference only; do not transplant the entire UI. |
| PM4Py | Broad, established process-mining library for Python; useful as a reference/oracle and a candidate backend if licensing is solved. | The public open-source repo is AGPL-3.0; the project points to a separate commercial license for closed-source use. WITNESS must not embed/distribute it casually. [5] | Use for evaluation/reference or only after a license decision; no direct dependency by default. |
| WITNESS-native algorithms only | Full control over semantics, integration and packaging. | Reimplementing all discovery/conformance/OCEL features from scratch increases time and correctness risk. | Keep as the WITNESS-specific analysis/evidence layer and as oracle/fallback where appropriate, not as the only mining engine forever. |

**Licensing guardrail:** MIT/Apache-2.0 is a more practical starting point for WITNESS' proprietary commercial model than AGPL, but it does not eliminate license compliance work. Before adding Rust4PM, inventory every distributed dependency, preserve required notices, check patents/NOTICE files, validate any feature-gated dependencies, and confirm the exact upstream license at the pinned commit. This note is technical planning, not legal advice.

## 6. Automation: how users avoid learning Process Mining

The target workflow is:

1. WITNESS discovers the available sources and profiles fields, timestamps, IDs, cardinality, nulls, and relationships.
2. It proposes likely case/object/activity/timestamp mappings with a confidence and evidence summary.
3. High-confidence, reversible mappings may be suggested as defaults. Ambiguous case identity, conflicting timestamps, many-to-many joins, or sensitive data require explicit confirmation or are marked unresolved.
4. It validates data quality and shows what was excluded and why. A common CSV path is available through `witness process auto`; optional `--summary-output <file.txt>` creates a localized, phone-friendly English/Spanish/Arabic text explanation while the JSON artifact keeps the structured evidence.
5. It runs discovery, performance and conformance analysis, then produces plain-language findings tied to paths, cases, records and source evidence.
6. It maintains the immutable baseline and comparison history, explaining new, changed, missing and incomplete variants.
7. It offers next actions as recommendations first; live changes/automation require separately authorized and policy-checked execution.

The promise should be **“no specialist process-mining knowledge required for common paths”**, not “every arbitrary app/database can always be understood automatically.” Unknown schemas and business semantics cannot be inferred with perfect correctness from structure alone. WITNESS should be explicit about confidence and stop claiming comparability when essential facts are missing.

## 7. Phase-gated implementation plan

### Gate 0 — Preserve the current checkpoint (immediate)

- Keep Phase E active.
- Use an isolated branch/worktree based on the exact target ref.
- Inspect actual current files and Git status before applying either Recovery v0.6.0 patch.
- Do not use destructive Git commands, replace tracked files, or overwrite source data.

### Gate 1 — Finish real Phase E integration

- Apply the observation metadata and CLI patches only after `git apply --check` succeeds in the isolated checkout.
- Verify actual `result.json` serialization, not only unit-test objects.
- Exercise `witness process baseline init|append|compare|timeline`, event-log analysis, drift, invalid/incomplete data and safe output paths.
- Run focused tests against the real WITNESS code. Record exact commands, commits, test totals and diffs. Do not rerun previously green CI without a need; this phase can use targeted local tests unless an authorized CI run is required.
- Publish an acceptance report; do not call Phase E accepted until all gates pass.

### Gate 2 — Engine proof-of-fit (after Gate 1)

- Pin a specific Rust4PM version/commit and build an isolated adapter prototype without replacing WITNESS' current engine.
- Test XES and OCEL fixtures, classical and object-centric discovery, variants, performance metrics and conformance.
- Compare outputs against reference fixtures and independently calculated small examples; benchmark memory/time on small, medium and large representative logs.
- Run an SBOM/dependency-license review and security review. Verify deterministic behavior, input limits, timeouts, cancellation, error classification and no unexpected network activity.
- Decide on Rust/native CLI/WASM integration based on measurements, not intuition.

### Gate 3 — Consolidate source adapters and automatic mapping

- Define the canonical case-centric and object-centric contracts.
- Add versioned CSV/XES/OCEL adapters and mapping suggestions, with clear data-quality/comparability states.
- Build a representative corpus of 8–12 apps/logs first, then expand to 20+ as the handoff requires. Keep fixtures lawful and sanitized.

### Gate 4 — Deliver the complete Process Intelligence workflow

- Discovery + variants + performance + baseline/drift + model conformance + root-cause candidate ranking + scenario analysis, all source-linked.
- Connect process paths to WITNESS runtime observations, behavioral causality, counterfactual evidence, reachable invalid states, archaeology, and multi-persona collisions.
- Add Celonis/ERP/database connectors only where justified by a use case, authorization model, supported API, and evidence-based test.

### Gate 5 — Consolidated acceptance and commercial proof

- Independent review of algorithm correctness, data provenance, license compliance, security/privacy, performance, UX, failure behavior and output stability.
- Validate on real authorized customer-like applications and process logs; do not claim commercial proof from synthetic tests alone.
- Keep Phase F/launch blocked until the relevant acceptance and commercial gates are satisfied.

## 8. Non-negotiable correctness and security invariants

- Preserve raw/source inputs; all transformations produce new outputs or explicit, reviewable versions.
- Never synthesize missing business timestamps or silently guess ambiguous case/object relationships.
- Distinguish observation time from source event time, and event chronology from inferred ordering.
- Incomplete/invalid input yields explicit `non-comparable`/blocked status rather than a reassuring metric.
- Preserve baseline immutability and append history; protect against duplicate run IDs, oversized logs and path traversal/overwrite hazards.
- Every finding must link back to evidence and state confidence/limitations.
- Correlation is not causation; causal labels require the agreed WITNESS evidence level.
- Explicit authorization before scanning or connector access; read-only by default; no live action without separate authorization.
- Do not weaken tests to obtain a green result. Do not commit, push, merge, deploy or modify production from this architecture note.

## 9. Current known status (2026-10-22)

- The target branch was checked read-only as `fix/generic-critical-workflow-observation-2026-10-11` at `ced8381f4a402f7041ff7c67262f616408993cf6`. The downloaded ZIP header also identifies that commit, but provides no Git metadata.
- An isolated integration candidate now contains the Process Intelligence adapters, analysis/readiness/insight/baseline/drift/conformance layers, OCEL/XES paths, provenance audit, runtime observation metadata, CLI wiring, and automatic CSV onboarding. The new guided command can create both a structured JSON report and an optional localized text summary.
- Focused local validation reports **277 passed, 0 failed**, including 6 guarded-auto acceptance tests; `npm run pack:check` passes with `safePublishSet: true`. A 3-case synthetic CSV correctly requires review; a 40-case/200-event synthetic fixture reaches exploratory readiness only. Neither result is evidence of production accuracy.
- The Rust4PM adapter remains unverified: the upstream runtime was not installed, pinned, or exercised in this workspace. No Celonis API connector or PM4Py runtime has been adopted.
- The ZIP-based worktree cannot provide the branch's native `git status` or prove whether any additions already exist as untracked local files elsewhere. Review the patch against a genuine checkout before applying or committing it.
- **Phase E remains NOT ACCEPTED.** The next acceptance tasks are real-checkout diff reconciliation, an actual WITNESS browser-run-to-event-log provenance audit, representative lawful process-log validation, and independent engine/license/performance proof-of-fit.

## 10. Research references

1. Rust4PM public repository and dual license (MIT OR Apache-2.0): https://github.com/aarkue/rust4pm
2. Propel architecture and published features: https://github.com/aarkue/propel
3. Rust4PM documentation / feature overview: https://rust4pm.aarkue.eu/docs/propel/
4. Celonis Developer Center and API surface: https://developer.celonis.com/ and https://developer.celonis.com/celonis-apis/get-started-with-celonis-apis
5. PM4Py repository and license notice: https://github.com/process-intelligence-solutions/pm4py
6. Celonis public process-mining capability overview: https://www.celonis.com/insights/topics/process-mining
7. OCEL 2.0 official overview: https://www.ocel-standard.org/
8. OCEL specification and supported exchange formats: https://ocel-standard.org/specification/overview/
9. Rust4PM CLI beta/API-stability notice: https://github.com/aarkue/rust4pm/blob/main/r4pm/README.md

---

**Decision summary:** Build one integrated WITNESS product, not a separate Process Mining tool. Reuse a permissively licensed engine where it fits; integrate Celonis through its supported APIs for customers who have access; own the adapters, automation, data-quality rules, behavioral evidence, causal proof and release governance. Complete and accept Phase E before turning the engine-selection direction into a production dependency.
