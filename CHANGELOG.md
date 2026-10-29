## Unreleased

- **Adapter contract, capability profile and outcome classes (additive).** See `docs/decision-adaptive-investigation-core.md` and `docs/adding-a-backend-adapter.md`.
  - **Adapters:** `src/operation-safety.js` exposes `ADAPTERS` (`postgrest-rpc` v1) with `capabilities`, per-claim `assurance` (`protocol-documented` read-only enforcement; backend identity and operation semantics `owner-declared-unverified`) and the operations the core calls. `readOnlyRewrite`, `authorizeBackendRead` and `backendRpcUrl` keep their signatures and now dispatch to the adapter. Refusals name the argument (`argument`). A visible `Server: postgrest/…` header is recorded as self-reported identity evidence; nothing is sent to obtain it. `tests/adapter-conformance.test.js` runs seeded property and metamorphic checks against every adapter.
  - **Capability profile:** `result.capabilities` and `capabilities.json` (`witness-capabilities.v1`): sources, per-check readiness (`ready`, `conditional`, `unsupported` with reason, argument and what would make it checkable), strategy (`state-verified` or `ui-and-network-only`), reachable conclusions and blind spots. `witness capabilities` prints it for a configuration without a browser or network.
  - **Outcome classes:** every finding and business-truth observation gets `outcome: {class, reason, needs, explanation}` (`confirmed-contradiction`, `confirmed-defect`, `reproduced-defect`, `verified-consistent`, `observed-anomaly`, `inconclusive`, `unsupported`, `execution-failure`). `confidence`, `verdict`, the release gate and the CLI exit code are unchanged. A missing header variable or a lost page while reading is now `observer_precondition_failed` / `observer_context_lost` (not retried) instead of `api_observation_failed`. A business-truth contradiction WITNESS caused keeps its verdict and gets an `inconclusive` outcome. `result.investigation.unverifiedClaims` lists success claims no independent observation confirmed or contradicted; `result.investigation.outcomes` tallies classes. The HTML report shows each finding's explanation and a "What this scan could verify" section.
  - **Coverage messages:** nine refusal reasons that fell back to the generic text (`method-override`, `body-too-large`, `read-only-backend-not-rpc`, …) now say what would make them observable.
  - **Evaluation:** held-out scenarios H1–H6 (`tests/support/held-out-scenarios.mjs`, verdicts fixed before the first run) and an oracle scorer (`tests/support/oracle-score.mjs`) that compares verdicts with ground truth from each fixture's own state; S6, S7 and S10–S13 now state their ground truth too.

- **Business truth: authorized backend observations; exact RPC arguments (behavior change).** See `docs/investigation-engine.md`.
  - **Backend reads:** a check can read a declared read-only backend with an absolute `api.path` or `api.rpc: {backend, function, args}`, given both `observation.mode: "cross-origin"` with that origin in `allowedOrigins` and the origin in `readOnlyBackends`. `readOnlyBackends` entries gain `tables` (GET reads only; a POST to a table stays blocked). On a declared backend only a declared function or table is read; anything else is not sent and the observation is `INCONCLUSIVE` (`backend_operation_not_authorized`, `backend_method_not_read_only`, `backend_argument_not_representable`) with `api.sent: false`. WITNESS's own reads are recorded in the intervention ledger (kind `observation`).
  - **405 is not evidence:** a business-truth read answered 405 is now `INCONCLUSIVE` (`api_read_refused`); with `expectStatus` set it was a confirmed contradiction. A failed read is `INCONCLUSIVE` with `api_observation_failed`.
  - **Exact arguments:** re-issued RPC calls forward numbers as the page's own text (exponent forms and unsafe integers without source text are refused), refuse the text `null`/`NULL` (scalar or array element), duplicated JSON keys, and argument names PostgREST reads as modifiers (`select`, `order`, `limit`, `offset`, `on_conflict`, `columns`, `and`, `or`). Each is a new coverage-limit reason.
  - **Null arguments are not supported.** PostgREST documents no query-string form for SQL NULL, omitting the argument applies the function default, and the POST alternative is not read-only. A call or check with a null argument is not sent (`ADAPTER_CAPABILITIES['postgrest-rpc'].nullArguments: "unsupported"`).
  - **Evaluation:** cross-app scenarios S10–S13 (declared table read, null argument, misdeclared read function, undeclared and state-changing operations) and `tests/backend-observation.test.js`.

- **Investigation engine: operation safety, intervention attribution, bounded exploration (behavior change).** See `docs/investigation-engine.md`.
  - **Declared read-only backends:** a write-allowlist file may list `readOnlyBackends` (`adapter: "postgrest-rpc"`, origin, functions, reason). A POST to a declared function is never sent; it is re-issued as GET, which PostgREST runs in a read-only transaction, so a function that writes fails (405) instead of writing. Undeclared functions, other paths, null/object arguments, `Prefer: tx=/params=` and method overrides stay blocked. The native CDP runtime fails closed. Files without the field behave as before; `parseWriteAllowlist` ignores it.
  - **Intervention ledger:** what WITNESS blocks, rewrites or causes is recorded and read by detectors. Guard-caused page errors are counted in `pages[].interventionPageErrors` instead of becoming `RUNTIME-001`; a 405 from a declared read-only backend is not `NETWORK-001`. An outcome finding (`TRUTH-`, `CONTRADICTION-`, `BUSINESS-TRUTH-`, `BEHAVIOR-`, `CONTRACT-`) that depends on an operation WITNESS blocked is now `confidence: "inconclusive"` with `adjudication.reason: "witness-intervention"` (it was `confirmed`); a finding backed by a genuine target failure is unchanged. New `result.investigation` (`witness-investigation.v1`): ledger summary, `coverageLimitations` with what would make each observable, and `unresolved` claims (`outcome-not-observed`). New `summary.inconclusiveFindings` and `summary.unresolvedInvestigations`; `observedFindings` still counts every non-confirmed finding, and the CLI exit code is unchanged.
  - **Exploration memory and scope:** an action that produced no effect, led back to a known state or failed is not retried from the same route; `journey.stalled` is recorded when nothing untried is left. `--exploration-scope workflow` clicks only the controls the critical workflow names.
  - **Evaluation:** `tests/support/cross-app-scenarios.mjs` (9 local applications of different shapes, verdicts fixed in the file) runs against any source tree via `tests/support/cross-app-measure.mjs`.

- **No CONSOLE-001 from the write guard's own aborts (false finding).** A request the guard aborts makes Chromium log `net::ERR_BLOCKED_BY_CLIENT`; that message was reported as a confirmed `CONSOLE-001` about the application. Seen in a bounded Velora scan, where blocked read-style Supabase RPC POSTs produced it in one of two identical runs. These messages are now counted in `pages[].guardBlockedConsoleErrors` instead; the application's own console errors are still reported.

- **Write guard: WebRTC and WebTransport refused (HD-08).** `RTCPeerConnection` (and `webkitRTCPeerConnection`) throws `NotSupportedError` and `WebTransport` rejects with `NetworkError` in page and worker realms before page scripts run, in both runtimes. Like the WebSocket refusal this is JavaScript-level, not network-level. Refusals are reported on channel `realtime` and counted in `writeGuard.blockedRealtime`; coverage gains `webRtc` and `webTransport`. Apps that need calls, live media or data channels are scanned with reduced fidelity. GET side effects are still not blocked; Reporting/NEL uploads were not tested.
- **Chromium sandbox (HD-11).** On Windows, both runtimes now launch Chromium with its sandbox (the native runtime no longer passes `--no-sandbox`; Playwright gets `chromiumSandbox: true`). Linux and macOS keep the previous behaviour unless `WITNESS_CHROMIUM_SANDBOX=1`; `WITNESS_CHROMIUM_SANDBOX=0` turns it off everywhere. The result records `browserSandbox`.

- **Success and error are read from what an action changed (behavior change).** `CONTRADICTION-001`, `CONTRADICTION-002`, `TRUTH-001` and the `no-success-on-network-error` contract now classify only the words the action added or changed (a word-level diff of the before and after text; a word next to a removed negation counts as changed). Static text such as a footer "Report an error" link or a "Saved items" menu no longer decides a verdict. Without before text, or for a diff over the size limit, the whole page is read and `evidence.uiClaim.scope` is `"page"`.
  - **Informational wording:** a cue after "if", "when", "unless", "report", "learn", "how" and similar (within four words), or a cue followed by "are", "can", "may", "should", "must" or "get" ("Declined payments are retried", "Error codes are listed"), is recorded with `informational` and is neither success nor error. "Card declined" and "Upload failed and can be retried" still are. "confirmed" is now a success cue and "unconfirmed" a negated one.
  - **`CONTRADICTION-002`:** reported only when the change is neutral, with confidence `observed` (it was `confirmed`). A success claim is `CONTRADICTION-001` only; it is no longer reported twice. It no longer fails the release gate by itself.
  - **Counted once:** a `no-success-on-network-error` contract finding for the same transition as `CONTRADICTION-001` is recorded on it as `evidence.alsoViolates` (code, contract id, severity), and `CONTRADICTION-001` takes the higher severity. Other contract types stay separate findings. Baseline diffs and regression memory count folded codes (`alsoMatched`, `alsoViolates`) as present, so a run from before the merge does not show them as resolved; snapshots gain an optional `aliases` list.
  - **Related requests:** a failed read counts when the browser's `Sec-Fetch-Site` (recorded as `fetchSite` in the Playwright runtime) is `same-origin`, `same-site` or `none`. Without it, only the page host and its subdomains count (`www.` ignored). The previous rule compared the last two hostname labels, so it related any two `github.io` or `co.uk` sites, but it also related `api.example.com` to `shop.example.com`; that sibling case now needs `Sec-Fetch-Site`, which the native runtime does not record. Writes always count.
  - **`summary.confirmedFindings`** now counts only `confirmed` and `reproduced` findings, the same rule as the release gate; the rest are `summary.observedFindings`. The CLI still exits 10 when either is non-zero. Results written earlier keep their old count.
  - **Measurement:** `tests/support/ui-claims-measure.mjs` runs the detectors on a hand-labelled corpus (`tests/support/ui-claims-corpus.mjs`, 30 dev and 24 holdout pages with static header and footer text).

- **One reading of success and error across detectors (behavior change).** The negation-aware classifier now also drives the built-in `no-success-on-network-error` contract (with "paid" as an extra success word), `semanticStatus` (so `TRUTH-001`, `TRUTH-002`, the state model and regression memory), and the page label returned by `snapshotPage` (`refinedPageState`; access and not-found labels are kept, and a page longer than the 5000-character text cap keeps its in-page label when no cue is visible). "Card declined" and "timed out" are now error cues. Business-truth claims matched by `successPattern` or `mustContain` that are negated ("unsuccessful", "not saved", "unpaid") return `INCONCLUSIVE` with `inconclusiveReason: browser_claim_negated` and `browser.claimNegatedBy`.
  - **Unrelated failures:** contradictions, `TRUTH-001`, `TRUTH-003` and the payment contract count only failed requests that can bear on the action: writes, and same-site reads that are not static assets. A failed third-party analytics read or a broken image no longer confirms a contradiction or explains away a visible error.
  - **Counted once:** when `CONTRADICTION-001` and `TRUTH-001` describe the same transition, only `CONTRADICTION-001` is reported, with `evidence.alsoMatched: ["TRUTH-001"]`.
  - **`BEHAVIOR-001`:** an action whose request was started (including one the write guard blocked) is no longer reported as producing no observable change.
  - **Identity:** baseline diffs keep different checks or controls on one page apart (keys gain `|selector|destination|reentry|checkId` only when one of those is present, so other keys are unchanged). Regression-memory findings gain an `identity`; snapshots saved without it are compared by code, page and persona as before.
  - **Migration:** state ids in the state model change for pages whose label changes (for example "No errors found" is now neutral), so a comparison against an older baseline can show those states as changed once.

- **Contradiction and TRUTH-003 wording (fewer false findings).** Visible text is now read by a deterministic classifier (`src/ui-claims.js`): whole-word success/error cues, a negation trigger up to three words before a cue in the same clause, and words such as "unsuccessful" or "incomplete" that negate success on their own. `CONTRADICTION-001` is confirmed only for an unambiguous success claim, so "Payment unsuccessful", "Not saved. Please retry." and "Upload was not completed" no longer count as success; "Payment successful. No errors found." now does. `CONTRADICTION-002` is not reported when the changed page shows a clear error such as "Payment failed". `TRUTH-003` re-reads the keyword page label, so "No errors found" or "Invalidate cache" no longer report an error, while "Payment unsuccessful" labeled as success now does. Findings carry the classifier's cues as `evidence.uiClaim`. English wording only.

- **Business truth: one finding per contradiction (count change).** The scanner saved each post-action `BUSINESS-TRUTH-001` twice (once without `evidence.action`), so `businessTruthContradictions` and `confirmedFindings` were inflated and each contradiction wrote two `finding.confirmed` evidence entries and two screenshots. It is now saved once, with the other transition findings. Findings from different business-truth checks on the same control are no longer merged: the dedupe key now includes `evidence.checkId`. Replay scripts are now named per occurrence (`replay/<code>-<persona>-<12-hex hash of the dedupe key>.mjs`) instead of `replay/<code>-<persona>.mjs`, so distinct findings no longer overwrite each other's script and each finding's `replayScript` replays its own control. The script also starts with a `finding` constant holding the code, persona, check id, selector, action and reproduction steps.

- **Business truth: fewer false contradictions (behavior change).** A `BUSINESS-TRUTH-001` contradiction is now confirmed only from usable API evidence. These cases return `INCONCLUSIVE` with an `inconclusiveReason` on the observation and on each polling attempt: status 0 / opaque redirect, 3xx, 401/403/407, 408/425/429, 5xx, a non-JSON or truncated body that assertions need, `mustNotContain` text shown next to the claim, and checks without `when.pathPattern`. Without `expectStatus`, only 2xx counts as a usable status; previously anything below 400 did, so status 0 with no assertions passed as `CONSISTENT`. A mismatch against an explicit `expectStatus` with another status (for example 404) is still a contradiction. Schemas are unchanged: `witness-business-truth.v1` contracts load as before, `inconclusiveReason` is an added optional field on `witness-business-truth-observation.v1`, and `INCONCLUSIVE` was already a documented verdict. **Migration:** add `when.pathPattern` to contracts that should be able to confirm contradictions. The scope must be under `when`. Draft scaffolds now also emit it as `candidate.when.pathPattern`, matching where a contract carries it. The existing `witness-business-truth-drafts.v1` fields `candidate.browser.pathPattern` and `candidate.browser.additionalPathPatterns` are kept unchanged for existing consumers and are deprecated; the runtime never read them. Drafts written before this change, without `candidate.when`, still promote. A check that makes a browser claim without `when.pathPattern` now produces a `BUSINESS-TRUTH-SCOPE-UNBOUNDED` warning: printed on stderr by `scan` and `truth-drafts promote`, recorded in `result.businessTruthWarnings` and `promotion.warnings`, and shown in the HTML report.

- **Network write guard (HD-08), partial protection.** It does not make a scan write-free; `result.writeGuard.coverage.limitations` and the report say what it misses.
  - **HTTP:** while a scan drives the browser, HTTP requests other than GET, HEAD and OPTIONS are aborted (`blockedbyclient`): page-load scripts, clicks, XHR, `sendBeacon`, forms, workers, cross-site iframes and popups, in both the Playwright and the native CDP runtime. Service workers are blocked. GraphQL mutations sent with GET are blocked too. Other GET, HEAD and OPTIONS requests are never blocked, so an endpoint that changes state on GET is still reachable.
  - **Allowlist:** `--write-allowlist <file>` (`witness-write-allowlist.v1`) can allow read-style POSTs on the authorized origin only: path-scoped POST entries with a required reason. PUT, PATCH and DELETE can never be allowlisted. An allowlisted POST is refused when it carries a method override (`X-HTTP-Method-Override`, `_method`), has an ambiguous path (`;`, `//`, encoded separators), a body that cannot be inspected or one over 1 MiB. A 307/308 answer to it is not followed. With `graphql: "query-only"`, only bodies whose every operation is a visible query pass; mutations, subscriptions, persisted queries, duplicate keys, unknown fields and unterminated strings are refused. The guard trusts that allowlisted endpoints are read-only.
  - **WebSockets:** `WebSocket` and `WebSocketStream` connections are refused in page and worker realms before page scripts run. This is a JavaScript-level control, not network-level: Chrome's DevTools URL blocking does not cover WebSockets. In the Playwright runtime no dedicated or shared worker is started (refused with a SecurityError), because Playwright cannot run the guard inside a worker before the worker's own script; apps that depend on workers are scanned with reduced fidelity there. The native runtime starts workers and guards them.
  - **Not covered:** WebRTC, WebTransport and browser-initiated uploads such as Reporting/NEL were not intercepted or tested.
  - **Evidence:** blocked writes, refused sockets and refused workers are recorded in `network.writes-blocked` (counted per channel) and `result.writeGuard`, and are not reported as network failures. A runtime that cannot intercept requests or refuse WebSockets stops the scan (`WRITE_GUARD_UNAVAILABLE`).
- **Safe-action classifier (HD-08).** A control is blocked when its aria-label, its visible text or its link target shows destructive intent, instead of judging the aria-label alone. Blocking now covers common destructive terms in Spanish, French, German, Portuguese, Italian, Dutch, Russian, Arabic, Chinese, Japanese and Korean, link targets such as `/account/delete` or `?action=signOut`, and the policy `blockedTerms` (including operator additions). `javascript:` links are left for review. Bare "Accept", "Allow", "Agree" or "OK" buttons are no longer auto-clicked; cookie or privacy banners that say so ("Accept all cookies", "Got it", "Dismiss") still are. Matching errs toward blocking, so some benign labels (for example words starting with "salva") are skipped.

- **Trust roots (SEC-01, HD-03).** See `docs/trust-roots.md`.
  - **Licenses** are trusted only through production Authority public keys built into the CLI. That set is empty until the authentic keys are added. Keys passed with `--license-public-key` or `WITNESS_LICENSE_PUBLIC_KEY(S)` are accepted only in development mode (`WITNESS_UNLICENSED_DEV=1`).
  - **Development mode** stamps results `UNLICENSED-DEV` in the scan result, evidence, `license verify` output and report. `witness license dev-create` mints development licenses that production verification always rejects. Live billing and the Authority runtime refuse to start in development mode.
  - **Target grants** are now `witness-authorization.v2`. Local grants are signed by a per-install key, are operator-attested, cover local/private targets only and make no ownership claim. Public-site grants validate only when signed by the WITNESS Authority. `witness target verify` and the dashboard no longer issue them.
  - **Grant checks** cover issuer, target type, origin, issue and expiry times (168 h maximum) and scopes. Self-signed v1 grants are rejected.
  - **Not deployed:** an Authority-side grant issuer (`services/target-grant-authority`) is included, with authentication, SSRF guard, single-use challenges, rate limits and audit.
  - **Breaking:** existing v1 grants must be recreated. Locally minted licenses need development mode.

- Restricted-address checks now also cover 100.64.0.0/10 (carrier-grade NAT, including the 100.100.100.200 metadata address), 255.255.255.255, multicast, 240.0.0.0/4, 198.18.0.0/15 and 192.0.0.0/24. IPv6 literals are parsed fully, so IPv4-mapped (`::ffff:a9fe:a9fe`), IPv4-compatible and NAT64 (`64:ff9b::/96`) forms inherit the embedded IPv4 classification, and link-local, unique-local and multicast ranges are matched by prefix. Bracketed IPv6 hosts such as `[::1]` are treated as IP literals instead of being sent to DNS. Local-repository authorization no longer accepts public IP literals such as `http://8.8.8.8/`.
- Plan and add-on names such as `constructor`, `__proto__` or `toString` are now unsupported (`LICENSE_PLAN_UNSUPPORTED` / `LICENSE_ADDON_UNSUPPORTED`) instead of resolving to inherited object properties and throwing a raw `TypeError`.
- The evidence dashboard compares real paths before serving an artifact, so a symlinked artifact or a run directory that is a link or junction cannot expose files outside the runs directory.
- The public site (`vercel.json`) now sends `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` and a restrictive `Permissions-Policy`. This takes effect on the next deploy.

- Manual-override licenses issued without the `perpetual-license` scope are now capped at 366 days from the Authority clock (`MANUAL_OVERRIDE_TERM_TOO_LONG`). Previously an explicit `expiresAt` such as `9999-12-31` produced an effectively perpetual Enterprise license from a grant that lacked that scope. Overflowing relative expiries such as `+99999999d` now fail with `MANUAL_OVERRIDE_EXPIRY_INVALID` instead of a raw `RangeError`.
- License Authority records now carry the add-on ids they were created with (`addOnIds`, from the paid activation or the owner-authorized override). Every issuance path (`createAndIssueLicense`, `issueLicense`, `issueLicenseForLease`) refuses `extensions.commercial.addOns` entries that are not bound to the record (`LICENSE_ADDON_NOT_BOUND`), not eligible for its plan, or not an exact match for the catalog features and billing type. Previously any caller could sign the Protection Engine add-on into a license through extensions. **Migration:** Authority records created before this change have no `addOnIds`, so issuing an add-on license for them now fails closed until the record is re-created or backfilled from its fulfillment record.

- Scan evidence no longer stores secret-bearing URL parts. Values of sensitive query, fragment and `;` parameters (`token`, `access_token`, `code`, `sig`, `session_id`, `X-Amz-Signature`, `api_key`, `otp` and similar) and passwords in URL userinfo are replaced with `REDACTED`. This covers `evidence.jsonl` and `manifest.json`, every JSON artifact the scan writes (including `result.json`, `results.sarif`, state model and behavior memory), the returned scan result that the HTML report is built from, and generated replay scripts. Redaction runs before hashing, so the evidence chain still verifies. URLs inside free text such as error messages and selectors are covered too. Not covered: secrets embedded in URL paths, URL-encoded nested URLs, and screenshots. Replay scripts for links that need a one-time token will no longer carry it.

- The scan report (`report.html`) now links evidence only when the path is relative or an `http(s)` URL. `javascript:`, `data:`, `vbscript:`, protocol-relative, backslash and whitespace-obfuscated values are dropped; previously `javascript:` passed the link check. The report declares a script-free Content-Security-Policy, and the control plane sends the same policy as a header on `/report/<id>`.
- `--base` for change scans is refused (`Invalid change base revision`) when it starts with `-`, contains whitespace or control characters, is empty, or is longer than 256 characters. Previously a value such as `--output=<path>` was read by `git diff` as an option, created that file, and the swallowed error made the change scan look clean.

- Hardened the local control plane (`witness serve`). Requests with a Host other than the bound loopback address and port are rejected (421), which blocks DNS rebinding. Cross-site requests, and POSTs that are not `application/json`, are rejected (403/415), which blocks drive-by "simple" POSTs that could write grant files or start scans. Job and report ids must match the generated format, which closes `../` traversal out of the jobs directory. The 1 MB body limit is now enforced while reading, and job ids come from `crypto.randomBytes`.
- Scans no longer follow the browser off the authorized origin. Safe-action exploration skips links to other http(s) origins and records only the skipped origins. A click or redirect that lands elsewhere is recorded as `off-origin-blocked`, with only the foreign origin, and does not run business-truth reads, contracts or findings. A first page load that redirects off-origin gets no business-truth reads and no safe actions. Previously, business-truth reads used the current page's origin, so env-sourced headers could be sent to a third-party site the scan had clicked through to.

- Pro (basic-depth) `witness deep case` no longer overstates evidence. It now blocks failed or invalid counterfactual executions, missing timelines, digests that do not match the supplied timelines, and initial states that already violate the invariant, as the Enterprise path does. It reports `intervention-supported` only when the intervention changed the outcome, and `observed` otherwise. Previously all of these returned `evidence-aligned` with `intervention-supported`.

- Added `witness process report`: a self-contained, script-free HTML report for people built from existing analysis, readiness, insights, model and drift JSON. It keeps the data-completeness status separate from finding severity and confidence, escapes all input values, refuses insights or models built from a different analysis, and exits 10 with an `INCOMPLETE` report for non-comparable data. See `docs/PROCESS-REPORT.md`.

- `witness process variant-similarity` now returns `NON_COMPARABLE` (exit 10) when the two analyses used different or undeclared activity label policies, matching variant drift; previously relabeled activities were scored as edit distance.

- Phase G interchange fixes (see `docs/PROCESS-INTERCHANGE-FORMATS.md`): XES import now counts unsupported content (`extraction.ignoredElements`) instead of dropping it silently, keeps case/activity/event identifiers as exact source text (numeric `<int>` case ids no longer block analysis), and captures log-level attributes. OCEL 2.0 import accepts one object linked under several qualifiers (`qualifiers` per relationship) and reports duplicate object-to-object links. Added `witness process export-xes`, a deterministic export of the flat XES subset that `import-xes` reads back, carrying the run id and activity label policy.

- Added `witness process discover-model` (Phase F): reports the directly-follows structure of a comparable analysis — branch and merge points, self-loops, cycles, activities unreachable from a start or without a path to an end, complexity — with explicit case filters that list rare transitions instead of dropping them, and an optional unreviewed `witness-process-reference-model.v1` candidate usable by `conformance`. Non-comparable analyses exit 10 with a diagnostic and no model. See `docs/PROCESS-MODEL-DISCOVERY.md`.

- Run-derived process event logs now record `source.activityLabelPolicy`, analyses carry it as `activityLabelPolicy`, and drift/baseline comparisons return `NON_COMPARABLE` (exit 10) when the two sides used different or undeclared label policies, instead of reporting relabeled activities as new/absent variants. Event logs saved by earlier versions no longer pass `audit-run-log` exactly (missing field); re-derive them with `analyze-run`.
- `witness scan` now honors `--repo-url` for license binding and `--gate/--strict` enforcement.

- Closed the Deep Behavioral product integration surface across bounded counterfactual analysis, reachable invalid-state evidence, verifier-backed causal proof, and behavioral archaeology.
- Added serialized minimized-replay evidence binding so the unified deep case can reach E5 from persisted evidence without an in-process minimizer; foreign minimized events fail closed.
- Added repeated fixture-backed end-to-end closure validation plus deterministic CLI repeatability checks.
- Documented Deep Behavioral artifacts, CLI entry points, safety/evidence boundaries, claim levels, historical-correlation limits, and public product wording.


- Added the production live-billing activation boundary and Authority runtime configuration. Historical Stripe/Paymob adapter prototypes are retained only for regression/reference; Lemon Squeezy is the current sole live provider.
- Added `witness billing live-preflight --confirm-live` with secret-safe output.
- Added provider-neutral runtime wiring that consumes deployment secrets without committing or printing credentials.


- Added deterministic Business Truth contract draft generation from existing repository understanding and optional runtime evidence.
- Added a human-review gate that promotes only reviewed drafts into validated `witness-business-truth.v1` contracts.
- Added `witness truth-drafts init` and `witness truth-drafts promote`; AI remains advisory and cannot promote or mutate approved semantics.


## 0.9.1 — Focused Scan Reliability

- Preserved the exact start URL during focused route seeding so focus filters cannot remove the application entry point before exploration begins.
- Added a regression test covering focused route seeding with seller/admin-style focus values.

- Added bounded page-state settling after safe browser actions to reduce timing-related false positives without fixed-sleep decisions or MutationObserver.
- Added bounded read-only Business Truth polling with per-attempt status/body-hash/verdict evidence for transient eventual-consistency states.

## 0.9.0 — Public Release Foundation

- Converted the CLI package to public-release configuration with an explicit npm files allowlist.
- Added `publishConfig.access=public` and package metadata for repository, homepage, issues, and discoverability.
- Added `npm run pack:check` to prove that the publish tarball excludes fixtures, tests, run artifacts, environment files, and private-key formats.
- Added `npm run release:check` for the complete local release preflight.
- Added GitHub CI for unit tests, package safety, runtime doctor, and an authorized browser re-entry smoke.
- Added the public-release procedure and published-package consumer quickstart.
- Replaced the permissive Apache-2.0 license with the WITNESS Proprietary Source-Available License 1.0; commercial resale, redistribution, and hosted commercialization require written permission.

## 0.8.1 — Easy Install & Browser Runtime

- Added `witness setup` for deterministic browser provisioning and runtime selection.
- Added best-effort Chromium provisioning during `npm install`, with `WITNESS_SKIP_BROWSER_SETUP=1` opt-out.
- Added native system-Chromium/CDP fallback when Playwright Chromium is unavailable.
- Added browser setup status to `witness doctor`.
- Scan startup now attempts to provision Playwright Chromium automatically when needed, then falls back to native Chromium.
- Added one-command `bash ./scripts/install.sh` bootstrap path.
- Added browser setup regression tests.

# v0.8.0 — Business Truth Evidence

- Added read-only Browser → API/State business-truth contracts.
- Added same-origin and GET/HEAD-only API state reads using the active browser session.
- Added `BUSINESS-TRUTH-001` contradiction proof when visible success conflicts with observed API/state.
- Added per-check evidence, state assertions, API body hashes, and replay/screenshots through the existing evidence chain.
- Added `--truth <file>` scan support and a reference business-truth contract.

# Changelog

## v0.7.0 — Truth Contracts

- Added repository-derived contract candidate generation.
- Added reviewed business-truth contract files and deterministic evaluation.
- Added document language/direction capture to browser evidence.
- Added `witness contracts init` and `scan --contracts`.

## v0.6.0 — Application Sentinel

- Added durable state model for observed application states and transitions.
- Added state diffing for behavior changes and new divergences.
- Added change-impact analysis from Git changes to application surfaces and personas.
- Added deterministic persona simulation objectives with an optional AI expansion hook.
- Added Application Sentinel with risk, unknowns, behavior memory and release gate synthesis.
- Added explicit `witness gate` command and `scan --gate` mode.
- Added optional persistent behavior memory via `--memory`.
- Added a GitHub Actions reference workflow for authorized staging/CI runs.
- Preserved target ownership authorization and destructive-action blocking as hard safety boundaries.

## v0.5.0

- Added explicit target control plane and origin-scoped authorization grants.
- Added manual authentication profiles without password collection.
- Added local control-plane dashboard and job tracking.
- Added bounded re-entry exploration and CI/SARIF output.
