# WITNESS — Master Continuation Handoff
**Snapshot:** 2026-10-09, approximately 11:34 Cairo (UTC+3).  
**Repository:** https://github.com/ahmedfayedesmail-ui/witness-engine  
**Package:** @witness-engine/cli.

This is the continuity anchor for the next chat. Read it before changing anything. Do not restart from scratch, repeat successful runs, or recreate fixes that are already present.

## 0. First instruction to the next chat

At this snapshot, the newest authoritative PR #179 CI run is **Run #867 / 37904272855, SUCCESS, all 8 CI jobs passed**, on PR head **162c0959cb6d6ff50f221b43f707cf9e70d124c8**. The user cancelled outdated runs #864, #865 and #866. Do not rerun these cancelled attempts. Run #863 failed on an older commit; Run #862 passed on an older commit; Run #867 is the current successful evidence.

Current objective:
1. Keep self-hosted CI stable and preserve the verified green state.
2. Run the isolated Juice Shop proof against the **exact PR #179 scanner SHA**, not the older hard-coded WITNESS ref in the proof workflow.
3. Extend the one-step Critical Workflow and improve evidence-backed coverage and repeatability.
4. Separately finish Authority/schema, payment/provider, secrets/config, email, website, legal copy and production launch gates.
5. Do not claim commercial/customer value, live money, or launch readiness without direct evidence.

## 1. Non-negotiable working method

WITNESS is evidence-first. Never claim DONE, Browser Verified, security fixed, compatible, payment-ready, customer-ready, or commercially proven without direct evidence from the exact commit and target environment.

Evidence hierarchy: Source → DB → Contract/ACL → Negative Path → CI → Preview → Browser → Provider → Production.

Rules:
- Cancelled/skipped tests are not passes.
- An older SHA passing does not validate a newer SHA.
- Record exact commit, run, job, artifact and scope of every claim.
- Anything unproven remains explicitly unverified, blocked, environment-dependent or not enabled.
- Never weaken isolation/security to make CI green.
- Never explore an external target without explicit authorization; no destructive actions.
- Never fabricate authentication or credentials.
- Never commit secret values, private keys, API keys, webhook secrets, database URLs, tokens or cookie/header material.
- No unsupported production DB schema changes. Inspect migration lineage and real production drift first.
- No MutationObserver or DOM hacks.
- Do not interpret external DNS/egress failures as target vulnerabilities without proving the target behavior.
- A valid signature establishes integrity/authorship, not customer value.
- Prefer one evidence-driven change followed by verification; avoid blind reruns.
- The runner's PowerShell terminal may show old errors at the top. Current runner state is the bottom of the window.

## 2. Verified CI / PR state at the snapshot

### Main branch
- Main source HEAD immediately before this handoff-document commit: **a1226f9e459052fb06b6c608f285b7a47a0909f7**.
- Main WITNESS CI Run #861 / 37900781663: SUCCESS, 8/8 jobs, 8m47s.
- Run #860 / 37898377200 failed only at onboarding-preflight. Root cause: onboarding CLI smoke called example.com and failed with WITNESS ERROR: fetch failed on this runner; it was a network-dependent test design issue, not an onboarding unit-test regression.
- Commit a1226f9 replaced that external check with a bounded local fixture using fixtures/reentry-app/server.mjs. It waits for local readiness, invokes onboarding with --local, checks target reachability and preserves explicit authorization semantics (readyForAuthorization true, readyToScan false), then cleans up the fixture.
- Run #861 confirms that fix. Do not rerun #860 or #861 without a specific new reason.

### PR #179 — Cross-origin browser document navigation
- URL: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/179
- Title: security: block cross-origin browser document redirects
- State: OPEN, Draft, not merged.
- Branch: security/block-cross-origin-browser-navigation-2026-10-08
- Base: integration/release-candidate-2026-10-07
- Current PR head: **162c0959cb6d6ff50f221b43f707cf9e70d124c8**
- Latest authoritative CI: **Run #867 / 37904272855 — SUCCESS, all 8 CI jobs passed**, duration 12m56s.
- Eight successful jobs: test-and-package, billing-postgres-integration, commercial-e2e-gate, lease-orchestration-postgres-integration, compatibility-matrix, onboarding-preflight, authority-postgres-integration, browser-smoke. Vercel Preview Comments was also green but is separate from the eight CI jobs.
- Link: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37904272855
- Run #862 (SHA 53d803c4c7f61b2f4393bb7ff42d270340c7a02b) passed earlier. #863 failed on older SHA 4650efb37b98431dc1f391fd7c634c998df834ae. #864/#865/#866 were cancelled by the user. Do not rerun cancelled attempts.

### PR #179 — navigation-boundary implementation state
Current src/navigation-boundary.js and tests/navigation-boundary.test.js on PR head implement:
- Default document-navigation allowlist is the exact target origin.
- Navigation-origin allowlists and network-origin allowlists are separate.
- Direct disallowed document requests are aborted before attempting fallible evidence recording.
- Redirect responses are inspected at response stage using Chromium CDP. Disallowed destinations are failed with Fetch.failRequest before the evidence callback executes.
- Catch/error paths fail paused requests closed; they do not resume an unreviewed redirect.
- Callback errors are bounded and saved in callbackFailures; src/scanner.js surfaces them as blocked/degraded evidence.
- CDP interception failure is a fail-closed setup error.
- Boundary disposal removes only its own handlers.
- Tests include cross-origin redirect blocking before external document execution, same-origin redirect preservation, direct external document blocking, cross-origin follow-up redirect tests, and tests where the diagnostic onBlocked callback throws for direct navigation and redirect.
- The PR description reports a real two-server HTTP 302 test where the external destination receives 0 requests. Run #867 green CI validates current PR head, but a real Juice Shop run with the exact PR scanner SHA remains necessary before merge.
- Do not merge merely because CI is green. Keep it Draft while target evidence and final review are pending.

Historical false-positive risk:
- An earlier Juice Shop run with older WITNESS code reported NAV-001 High when an attempted external GitHub destination failed with net::ERR_NAME_NOT_RESOLVED. That is not proof of a Juice Shop vulnerability; it may be an out-of-scope external navigation/DNS/egress case.
- An earlier artifact reported UX-001 Low for an interactive button without a suitable accessible label. Recheck on a fresh artifact; do not assume it is resolved.

### PR #163 — isolated target execution
- URL: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/163
- State OPEN, Draft, not merged.
- Branch: security/isolate-real-world-target-execution-2026-10-07
- Head: 4363cda31ff7cf63d20724d102f8909a3e769c5c
- Base: integration/release-candidate-2026-10-07.
- The branch hardens the real-world proof trust boundary: target lifecycle/build commands do not run on the WITNESS host; the target runs from an official pinned Docker image inside an isolated disposable container, with an internal network, loopback-only port, no bind mounts, cap-drop=ALL, no-new-privileges, PID/memory/CPU caps, expected non-root user, credential-env checks and unconditional teardown.
- Some proof workflow fixes were made on main after that branch head. Do not assume main and this release-candidate PR are interchangeable; inspect/propagate changes intentionally.
- Do not merge before current proof/release evidence gates pass.

### Issue #111 — hosted Actions billing/capacity
- URL: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/111
- Open issue: infra: investigate GitHub-hosted Actions queue/billing capacity.
- Do not claim GitHub-hosted quota/billing/concurrency has been fixed. The owner-controlled self-hosted runner is the working fallback.
- Main and the current PR use runs-on labels [self-hosted, linux, x64].
- Runner: DESKTOP-J8LKF5J, agent ID 21, Runner version 2.337.0, WSL Ubuntu. Labels shown in GitHub: self-hosted, Linux, X64, ubuntu-24.04.
- Only one runner is available, so jobs queue/execute sequentially. A green self-hosted run proves that path works, not that GitHub-hosted capacity is healthy.
- The original Issue #111 body references historical Run #477; add new evidence as comments, do not confuse the old history with current state.

## 3. Current exact next actions — start here

### Priority A: real Juice Shop proof using PR #179 scanner SHA
The main proof workflow .github/workflows/real-world-corpus-juice-shop-proof.yml currently hard-codes TARGET_REF=4363cda31ff7cf63d20724d102f8909a3e769c5c (older PR #163 head). Running that workflow from main therefore does **not** automatically exercise PR #179 scanner code.

Before the next proof run, make the tested WITNESS source revision explicit and immutable. Prefer a controlled workflow_dispatch input for the authorized WITNESS commit, with validation that the requested commit exists in the repository; alternatively use an equivalent tightly controlled explicit ref. Do not permit unvalidated arbitrary/untrusted source execution. Keep the WITNESS code ref separate from the target application/image ref.
Then run exactly one controlled Juice Shop proof using WITNESS SHA 162c0959cb6d6ff50f221b43f707cf9e70d124c8. Verify the artifact, not just the green workflow.

Acceptance:
1. WITNESS scanner SHA is exactly the PR #179 head; target source/image remains independently pinned.
2. External cross-origin document/redirect is blocked before the destination receives any request.
3. The boundary event is recorded as blocked-navigation evidence.
4. NAV-001 is not emitted merely because an explicitly blocked out-of-scope navigation failed; genuine unblocked target failures still produce findings.
5. Signature, digest, evidence-chain verification, credential audit, artifact upload and teardown pass.
6. If evidence callback recording fails, the external request still remains blocked and the callback failure is surfaced as degraded/blocked evidence.
7. Customer value remains NOT_CLAIMED until independent, repeatable customer-level value is demonstrated.

### Priority B: expand the Critical Workflow
The critical workflow in Run #9 was just one step: Open home on route pattern /#/. That proves homepage reachability, not an end-to-end user workflow.
Inspect the pinned target's actual routes and stable selectors. Define a safe guest workflow such as:
- Open home.
- Open/search catalogue.
- Open a product detail.
- Return to catalogue/home.
No purchase, no real payment, no credentials, no destructive state mutation. Keep exploration bounded.
The proof must check every expected step and route against actual observed evidence. Then repeat the same workflow a second time and compare output/fingerprint for reproducibility.

### Priority C: finding classification and coverage
- Re-evaluate NAV-001 using the exact PR #179 scan.
- Re-evaluate UX-001 with evidence.
- Do not suppress detector behavior to make findings disappear. Only reclassify when evidence shows a navigation was explicitly blocked by policy rather than a target defect.
- Report severity, reproducibility, target commit, WITNESS commit and customer impact separately.
- Increase route/state/action coverage only after checking the source-derived candidates against routes actually available on the running pinned target.
- Customer value stays NOT_CLAIMED until there is a concrete repeatable customer-level investigation outcome.

### Priority D: branch/release decision
PR #179 and PR #163 are open Drafts, based on integration/release-candidate-2026-10-07. Do not merge automatically. After exact-head CI and real-world proof, review changed files, ancestry/conflict risk, negative-path security tests, current artifacts and release gate. Propagate main workflow changes to release-candidate only after review.

## 4. Juice Shop proof — what is actually proven

Pinned target:
- Image: bkimminich/juice-shop:v20.2.0@sha256:7f7539921b046863f2fc48b84061f957e50b3aa4652ae0a62014a2fc25654d0b
- OCI revision: 5658473cf8814459bf89000ce373b20ed0b4eb37
- This is OWASP Juice Shop v20.2.0, a controlled deliberately vulnerable training application, not a paying customer.

Run #9:
- URL: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37895821354
- Run ID 37895821354, workflow run number #9, SUCCESS, 8m24s.
- Artifact ID 11600124033; reported SHA-256 97ddd8ede72b0ce41cdac24d01213008059d2f72ec691b7e4dd244881a1dcb8b.
- Proof workflow config commit f2d66a1f30722d47239c34ba828cf57d45b8d8a2; main subsequently advanced to a1226f9...
- Critical Workflow observation PASS; step Open home, route /#/, status EXPECTED.
- Execution outcome MEASURED; customerValue NOT_CLAIMED.
- That artifact reported 5 pages visited, 10 routes discovered, 6 states observed, 82 actions inventoried, 3 safe actions executed, and 2 findings. Evidence validation reported valid/authenticated/chain-valid/digest-valid/publisher-signature-valid, 21 entries, 0 failures. These values apply only to this artifact.
- A previous route-candidate coverage reading was about 6.06% of 51 repository route candidates. Reconcile page/route/candidate metrics from the artifact before publishing metrics.
- The Critical Workflow still only checks homepage reachability; it is not yet a multi-step customer workflow.
- Older scanner code generated NAV-001 on an external destination and an earlier artifact also showed UX-001. Current PR #179 should be re-tested before final classification.
- No commercial/customer value claim is supported by Run #9.

Earlier proof corrections already in source; do not repeat:
- Bounded readiness, execution timeout and cleanup.
- Executor image default pinned.
- Git safe.directory /target configured only inside the ephemeral proof executor.
- Final record verification runs inside the executor where Node exists, not on the host runner.
- Critical Workflow route corrected from / to /#/.
- Final proof step refuses a green run if outcome remains UNKNOWN or a critical step is NOT_OBSERVED.
- Credential audit validates detection of a raw test secret, non-detection of redacted form and absence of raw credential-like material in artifacts.
- Cleanup runs even after failure.

Run history:
- Run #6 / 37891203795 failed because Git refused the copied target repo at /target as dubious ownership. The local safe.directory is fixed only inside the throwaway executor.
- Run #7 / 37892887480 failed at host-side node invocation (exit 127); fixed by moving final validation into executor.
- Run #8 / 37894347134 passed technically, but the Critical Workflow route was still wrong and the resulting evidence was insufficient.
- Run #9 fixed the SPA route and produced MEASURED signed evidence. It still does not validate PR #179's navigation code because it used the WITNESS ref hard-coded in the main proof workflow.

## 5. Runner / PowerShell / WSL / Docker state

- Authorized Windows host: DESKTOP-J8LKF5J; self-hosted Runner ID 21.
- If the runner is genuinely stopped, Windows PowerShell command:
~~~powershell
wsl.exe -d Ubuntu -- bash -lc "cd /home/ahmed/actions-runner && ./run.sh"
~~~
- Expected messages: Connected to GitHub and Listening for Jobs. If those are already visible, do not launch a second runner or press Ctrl+C.
- Desktop Commander is a separate remote control connector and is not needed by GitHub Actions to assign jobs.
- The latest PR #179 Run #867 proves the runner was receiving/completing jobs.
- One runner means sequential queueing; do not interpret a queue alone as a test failure.
- The laptop previously had near-zero free space on C: and Docker Desktop/containerd panicked with SIGBUS. Docker WSL image was moved in UI to D:\DockerData\DockerDesktopWSL. Last screenshot showed D: about 399.75 GB free and C: about 19.59 GB free. Docker Engine version 29.8.0 and Docker Desktop 4.91.0; WSL2 backend. docker run --rm hello-world and Alpine writable-layer test passed.
- A manual Node Dockerfile test failed because PowerShell/shell quoting broke the JS string; not a source-code regression. Do not waste time repeating one-line Docker quoting commands.
- Do not Reset to factory defaults, delete Docker volumes, or run docker system prune --volumes. Docker previously had many local volumes and the Authority PostgreSQL container may hold useful data.
- If Docker fails again, capture exact diagnostic and logs first; do not repeatedly restart or reinstall blindly.

## 6. Product scope and core WITNESS architecture

Mission: **WITNESS — The Behavioral Truth Layer for Software.**
Core pipeline:
Application ingestion → repository map → personas → state model → journey generation/safe exploration → evidence → contradictions/business-truth checks → behavioral causality → counterfactual analysis → reachable invalid/impossible states → behavioral archaeology/history replay → governance/release gate.

Existing product areas:
- Full Scan / Focus Scan / Change Scan, repository inspection, route discovery, personas, state model.
- Safe exploration, bounded action inventory/selection, journey analysis, re-entry navigation.
- Behavior Graph, business truth, cross-origin business truth, contradictions, multi-persona collisions.
- Evidence Bundle, evidence dashboard, SARIF, baselines, Behavior Memory, Sentinel, Release Gate.
- Deep Behavioral Causality and the E0–E5 evidence ladder; E5 requires strong evidence.
- Counterfactual Behavioral Analysis: intervention → expected/observed behavior comparisons under safety controls.
- Reachable Invalid/Impossible State detection.
- Behavioral Archaeology: Behavior Memory → Git history → Historical Replay Window.
- Signed licensing, license authority, lease orchestration, billing persistence/fulfillment, real-world corpus and proof workflow.

A CLI command existing does not by itself prove a capability is first-class. Verify real call path, tests, output contract and integrated workflow.

Longer-term external corpus target: 8–12 representative apps first, then 20+ across React/Vue/Next/Angular, Node/Nest/Django/Rails/ASP.NET/Spring, API-only apps, monorepos, distributed backends, cross-origin runtime, event-driven behavior, WebSocket, Service Worker, WebRTC, OIDC and SAML. Each target needs an Application Card and chosen Critical Workflow. No unauthorized or destructive exploration.

## 7. Pricing, customer value and launch truth

Pricing contract; never change without evidence/explicit product decision:
- Pro: $99/month per repository.
- Enterprise Shield: $499/month per repository (deferred, not on sale).
- Protection Engine: withdrawn as a standalone add-on; not offered for purchase (`witness protect` is part of Enterprise Shield).

Validation gate:
- Pro pricing needs one concrete repeatable customer-level investigation outcome.
- Enterprise pricing needs full causal proof, independent replay, deep archaeology, multi-persona collision and signed governance evidence.
- Target of 4–5 paying customers/month early on is a goal, not a current achievement.
- A signed technical artifact or one green workflow is not proof of willingness to pay, production compatibility or value savings.

Public website:
- Vercel sales project last documented as witness-engine-sales.
- Public proof build verifies Ed25519 signature before publishing proof; metrics should not be hardcoded into the landing page.
- An older public proof had business-truth check count zero; it must not be described as comprehensive business-truth validation.
- Previously observed live Terms content was stale with old pricing/Paddle wording. Directly compare deployed Terms, Privacy and Refund pages to canonical pricing/provider status before claiming the public site is aligned.
- Vercel preview success is not proof of production deployment. Verify live URL, actual deployed build, signed proof and legal pages.

## 8. Payments, billing, provider wiring, secrets and config

### Provider status
- Lemon Squeezy is the implemented candidate/Merchant of Record path.
- Paddle remains the fallback candidate under parallel evaluation.
- Stripe was treated as unavailable for this Egypt-based setup in prior decisions; only revisit with new evidence.
- **No real-money successful customer payment is proven.** Do not claim live checkout/webhook/fulfillment/license delivery readiness just because the adapter/endpoint exists.
- Last-known Lemon Squeezy status from the prior handoff was KYC/live activation incomplete and store/test-mode status not resolved. Recheck the real provider account before any live claim.
- Private checkout is disabled. PR #205 remains OPEN/Draft, not merged:
  - https://github.com/ahmedfayedesmail-ui/witness-engine/pull/205
  - head 913bb6f9e321286c173d01a5540bd9c1a03d7b83
  - base security/private-checkout-state-binding-2026-10-08.
  Do not enable customers before GitHub App E2E and actual provider evidence.
- PR #146 “feat: harden public commercial checkout lifecycle” is merged into integration/release-candidate-2026-10-07.
- PR #38 “Switch live billing to Lemon Squeezy” is merged to main. These merges show code integration, not live-money proof.
- PR #114 architecture evidence is merged into main, PR #112 pricing docs are merged into main, and PR #12 signed license contract/local verification is merged into main.

### Canonical production environment variable names
Source of truth: .env.production.example, docs/live-billing-activation.md and docs/operational-launch-gates.md. These are variable names only; this file contains no secret values.

Billing:
- WITNESS_BILLING_MODE
- WITNESS_LIVE_ACTIVATION_CONFIRM
- WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET
- WITNESS_LEMONSQUEEZY_API_KEY
- WITNESS_LEMONSQUEEZY_STORE_ID
- WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID
- WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID
- WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID

Email/license delivery:
- WITNESS_EMAIL_PROVIDER (documented expected provider: resend)
- WITNESS_RESEND_API_KEY
- WITNESS_LICENSE_EMAIL_FROM

Authority:
- WITNESS_AUTHORITY_DATABASE_URL
- WITNESS_AUTHORITY_KEY_FILE (local path .witness-vault/authority-private.pem)
- WITNESS_AUTHORITY_KEY_ID

Signed public proof / Critical Workflow:
- WITNESS_PUBLIC_PROOF_URL
- WITNESS_PUBLIC_PROOF_FILE
- WITNESS_PUBLIC_PROOF_PUBLIC_KEY_FILE
- WITNESS_PUBLIC_PROOF_PUBLIC_KEY
- WITNESS_CRITICAL_WORKFLOW_JSON
- WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY_FILE
- WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY

Post-launch endpoint checks:
- WITNESS_PUBLIC_SITE_URL
- WITNESS_BILLING_HEALTH_URL
- WITNESS_LEMONSQUEEZY_WEBHOOK_HEALTH_URL

The documented live confirmation value is ENABLE_LIVE_BILLING. Never set it just to make a test pass. Set/enable live billing only after all provider, security, DB, webhook, fulfillment, cancellation/refund, license/email and production gates pass.

### Payment trust chain
Endpoint: POST /api/webhooks/lemonsqueezy.

Required order:
Raw body → verify X-Signature HMAC before parsing → JSON parse → exact X-Event-Name validation → schema/resource validation → store/plan/customer/repository binding → authenticated subscription API enrichment → idempotency → fulfillment/Authority transition → lease orchestration → signed license → audit.

Documented accepted events:
- subscription_created: authenticated observation only; no entitlement activation before confirmed payment.
- subscription_payment_success: billing_reason=initial maps to payment-succeeded; billing_reason=renewal maps to renew.
- subscription_cancelled: Authority cancel/grace semantics.

Rules:
- Reject test-mode objects at live boundary and deny unsupported events.
- Exact replay is duplicate-safe; same idempotency identity with different authenticated content is a conflict and must be rejected.
- Concurrent identical deliveries should create one lease generation.
- Crash-after-Authority-commit recovery must reuse the same operation key.
- Cancellation must not issue a new lease.
- Lemon's invoice object does not provide subscription renews_at; use authenticated subscription API enrichment before issuing license.
- A health check proves reachability only, not provider-delivered event evidence. Preflight does not charge money; it is not live checkout proof.

Preflight/docs:
- node scripts/prepare-production-vault.mjs
- witness ops:post-launch-preflight
- node scripts/post-launch-preflight.mjs --strict

Production provider keys belong in the protected deployment secret store. Populated .env.production and .witness-vault/ are ignored; do not commit them. Never dump environment values or post keys in issues, PRs or chat.

### Payment/security PRs that remain open
- PR #174, “security: bind Lemon Squeezy API credentials to provider origin”, OPEN/Draft, head 341f3bde67d9de707ab61b5f2fa1411d91e39046, base release-candidate. Prior snapshot had local 28/28 test pass, but refresh current-head CI before calling it validated.
- PR #176, “security: bind Resend API credentials to provider origin”, OPEN/Draft, head de717009dce2d312b8f476dbcd5c25acb20fffce, base release-candidate. Prior snapshot had local 28/28 test pass; refresh CI before claiming pass.
- PR #175, “security: redact sensitive runtime URL evidence”, OPEN/Draft, head 2b7158a681cc7b27e27fa7b8c64a99c29f31a530, base release-candidate.
- PR #158, “audit: unify Authority schema lineage and fail closed on drift”, OPEN, not merged; head ac03911386e99bb9116e0f9f3b2435ba3af4110c; base release-candidate. Prior production audit identified missing witness_billing_idempotency and witness_license_fulfillment tables (AUD-F-011), and RLS disabled/broad privileges on witness_license_authority_records, witness_license_authority_audit and witness_license_lease_orchestration. Do not blindly enable RLS. Review policies/grants, verify migration history and current live DB state, then remediate deliberately.
- Keep local test role grants separate from production permissions.

## 9. Licenses, Authority, database and secrets

- License Contract V1 uses Ed25519 signatures and exact normalized repository binding. CLI has no private signing key. Verification checks signature, active status, validity window, exact repository binding and feature/plan contract. License failure exit code 13 is expected behavior.
- Authority/lease state transitions must fail closed on invalid signature, expiry, revoked/invalid status, plan/repo mismatch, missing configuration and invalid state.
- Local integration testing uses real Docker-backed PostgreSQL.
- Re-verify AUD-F-011 in the actual deployed Authority DB before and after migrations; an older audit is a lead, not a substitute for current production evidence.
- Secret values must never be committed. Keep private signing keys, provider keys, webhook secrets, database URLs, OAuth/GitHub tokens, cookies, bearer headers and raw payment events out of artifacts.
- Ephemeral proof authorization grants and signing keys should remain inside the disposable executor and not leak into artifacts.

## 10. Other security work
- PR #175 sensitive runtime URL redaction is open/Draft.
- PR #174 Lemon Squeezy provider-origin credential binding is open/Draft.
- PR #176 Resend provider-origin credential binding is open/Draft.
- PR #179 cross-origin navigation is open/Draft and latest CI green.
- Other previous tasks included API Origin boundaries, OpenAPI server semantics, IPv4-mapped IPv6 SSRF classification, replay/runtime determinism, navigation lifecycle recovery, payment delivery retry, webhook/fulfillment idempotency and secret redaction. Re-check current PR/run state before reviving any old task; do not apply old patches blindly.
- Preserve boundaries around DNS/private IP, target authorization, navigation vs network origins, redirects, popup/page contexts, Service Workers, WebSocket/WebRTC, cookies, API calls and safe state transitions.
- All findings and artifacts need provenance, redaction and exact scope.

## 11. Useful docs and config files
Review these canonical docs as each relevant task comes up:
- .env.production.example
- docs/live-billing-activation.md
- docs/operational-launch-gates.md
- docs/quick-start-guide.md
- docs/public-release.md
- docs/license-authority.md
- docs/lease-orchestration.md
- docs/billing-contract.md
- docs/billing-fulfillment-contract.md
- docs/resend-license-delivery.md
- docs/paddle-domain-review.md
- docs/real-world-proof-program.md
- docs/real-world-corpus-evidence.md
- docs/real-world-repeatability-envelope.v1.md
- docs/commercial-value-gate.md
- docs/critical-workflow-proof-execution.md
Do not assume these live under site/; the source-of-truth documentation paths are under docs/.

## 12. Fast-start procedure for the next chat
1. Read this handoff first.
2. Fetch current main HEAD, PR #179 head, PR #163 and #205 status, Issue #111 and the latest CI/proof runs. Confirm if any newer run exists beyond #867.
3. Keep #867 as the latest successful PR #179 evidence. Do not rerun #864–#866.
4. Re-check src/navigation-boundary.js, tests/navigation-boundary.test.js and src/scanner.js at PR head 162c095...; confirm fail-closed paths and callback-failure tests.
5. Adjust the proof workflow so the scanner SHA is explicit and can be 162c095...; independently preserve the pinned Juice Shop image/source. Do not accidentally validate old head 4363cda.
6. Run one controlled proof against this exact SHA; inspect signed artifact, external destination request count, blocked-event evidence, findings, credential audit and cleanup.
7. Expand the Critical Workflow to stable safe multi-step catalogue/detail/back journey after observing actual routes/selectors.
8. Repeat the exact workflow once and compare artifacts/fingerprints for repeatability.
9. Separately revisit Authority schema PR #158, provider-origin PRs #174/#176, URL redaction PR #175, private checkout #205, live provider/KYC/webhook proof, secrets/config and deployed legal pages.
10. Never merge/enable live checkout until all relevant CI, security, schema, evidence, provider and production gates have been directly verified.

## 13. Quick links
- Repository: https://github.com/ahmedfayedesmail-ui/witness-engine
- Main CI #861 PASS: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37900781663
- PR #179 latest CI #867 PASS 8/8: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37904272855
- PR #179: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/179
- PR #163: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/163
- PR #205 private checkout: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/205
- PR #158 Authority schema: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/158
- PR #174 Lemon API origin: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/174
- PR #175 runtime URL redaction: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/175
- PR #176 Resend API origin: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/176
- Juice Shop proof #9: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37895821354
- Issue #111: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/111

## 14. Exact completion truth at handoff

**Verified green:** Main CI #861 8/8; latest PR #179 CI #867 8/8; Juice Shop controlled proof #9 completed with signed evidence and the homepage Critical Workflow step observed.

**Not done/not claimed:** PR #179 not merged; PR #163 not merged; private checkout PR #205 not merged; Authority schema PR #158 not merged; live payment/KYC/webhook not proven; customer value not claimed; multi-step critical journey and repeatability not established; exploration coverage requires expansion; current deployed legal text/production secret configuration require direct verification.

**Continue from Priority A in section 3. Do not restart.**