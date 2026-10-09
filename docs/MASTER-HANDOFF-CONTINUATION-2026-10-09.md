# WITNESS — MASTER CONTINUATION HANDOFF (AUTHORITATIVE SNAPSHOT)

**Snapshot date:** 2026-10-09, latest API refresh around 21:30 Cairo time (UTC+3)  
**Repository:** https://github.com/ahmedfayedesmail-ui/witness-engine  
**Package:** @witness-engine/cli, version 0.9.1  
**Prior handoff:** https://github.com/ahmedfayedesmail-ui/witness-engine/blob/main/docs/MASTER-HANDOFF-2026-10-09.md  
**This continuation file:** https://github.com/ahmedfayedesmail-ui/witness-engine/blob/docs/master-handoff-continuation-2026-10-09/docs/MASTER-HANDOFF-CONTINUATION-2026-10-09.md

This document supersedes the operational snapshot and immediate-next-step instructions in the prior handoff. The prior handoff remains valuable background for the product, payment trust chain, and release requirements. Read this continuation first, then consult the prior handoff for supplemental detail. Do not restart from scratch, re-run successful runs, recreate already-landed changes, or treat this documentation branch as a code/release branch.

## EXECUTION ADDENDUM — 2026-10-09, latest API refresh ~21:49 Cairo time (UTC+3)

This addendum is newer than the snapshot below; preserve the older history as context.

### Work completed in this continuation (PR #177 branch only; pending exact-head CI)
- Commit `6a3b47d5dfadbaf3abdafd227387d37cb8c5f31e` — `test: isolate Authority RLS data API role setup`. In `tests/postgres-authority-rls.integration.mjs`, added role-existence setup, independently provisioned `anon`/`authenticated` in their guard tests, tracked only roles created by each test for cleanup, stopped dropping pre-existing Data API roles, and added a fail-closed collision check for private runtime/service test roles. This is a source change, not a pass claim.
- Commit `33c02997566fa7f704b7015d59304ffa759d8877` — `test: persist sanitized Web Runtime failure diagnostics`. In `scripts/run-web-runtime-cert.mjs`, failures now write `runs/web-runtime-cert/failure.json` and a sanitized `result.json`, logging bounded diagnostic fields (finding code/severity/title, page path only, evidence-key names, checks and numeric summary). The `noConfirmedFindings` gate remains unchanged. The actual runtime finding is still unknown until a current-head run emits this report.
- Current PR #177 head: `33c02997566fa7f704b7015d59304ffa759d8877`. PR #177 remains OPEN/Draft/unmerged.

### Latest CI truth
- Run #911 (ID `37972877432`) remains pinned to older head `d576aa8713340fdd5bcb8415045a48146301a340`. Its `authority-rls-integration` job failed because standalone guard tests attempted global function EXECUTE grants to `anon` and `authenticated` after test 1 had removed those roles. `test-and-package` remained IN_PROGRESS at the latest job-level refresh. Preserve #911; do not cancel it or use it to validate the new commits.
- Run #912 (ID `37975485983`) is QUEUED for commit `6a3b47d5dfadbaf3abdafd227387d37cb8c5f31e`; all nine jobs were queued at the latest read.
- Run #913 (ID `37975774519`) is QUEUED for current commit `33c02997566fa7f704b7015d59304ffa759d8877`; all nine jobs were queued at the latest read.
- Vercel status on the latest commit is FAILURE due to the documented free-tier deployment rate limit. Treat it as a hosting/deployment-capacity status, not a source test result. No deployment retry was made.
- Runs #912/#913 were created by necessary source-commit push events; no manual replacement workflow was dispatched. A live device refresh at ~21:50 Cairo found the self-hosted runner host DESKTOP-J8LKF5J still OFFLINE (last seen 15h ago); GitHub top-level #911/#912/#913 still says QUEUED, while #911's job API says test-and-package IN_PROGRESS and the RLS job FAILED. This is runner/queue blockage for newer runs, separate from the confirmed test failures.

### Stack integrity — read-only comparison; do not reconcile yet
- PR #186 remains OPEN/Draft at `39912252075e3efc2848315f320145cf7ecfe797`, based on `security/authority-rls-rollout-gate-2026-10-08`, mergeable=false. Comparing current #177 head `33c0299…` to #186 head `3991225…` is DIVERGED: #186 is 46 commits ahead and 18 behind #177.
- PR #190 remains OPEN/Draft at `a4aad98c3c9cc4e7c404819bd8c9913645191620`, based on `security/authority-db-role-posture-2026-10-08`. Comparing #186 to #190 is DIVERGED: #190 is 10 commits ahead and 32 behind #186.
- Do not synchronize/rebase #186 or #190 until the exact-head RLS and Web Runtime work in #177 is validated. Then reconcile the overlapping `services/license-authority/migrations/005_authority_api_lockdown.sql` and `tests/postgres-authority-rls.integration.mjs` changes by inspecting both sides; never blindly take one side. Require green CI on each exact final stack head before any merge decision.

### Next actions
1. Refresh per-job states for #911 and then #912/#913. Preserve #911; do not dispatch a manual replacement or cancel queued work.
2. Read the current exact-head results from #912/#913. For #913, inspect the sanitized Web Runtime diagnostics and fix the actual source/fixture issue; never lower the zero-confirmed-findings assertion.
3. Only after #177 passes at its exact current head, reconcile #186 to #177 and then #190 onto the validated #186 head. Review full diffs and run exact-head CI before considering merge.
4. Continue read-only Authority ACL/SECURITY DEFINER review, provider/payment, Secrets/Config, Resend, live legal/site alignment, Vercel entitlement and final release gates only after the security stack is coherent.

No PR was merged, no production database was changed, no real billing was activated, and successful Juice Shop Run #17 was not rerun in this continuation.

## READ THIS FIRST — LATEST CHECKPOINT (2026-10-09, latest API refresh ~21:35 Cairo)

This is the exact continuation point. Continue from here; do not restart from scratch.

### Owner cancellations — current truth
- The backlog was successfully reduced. Latest GitHub API snapshot: **1 top-level workflow queued, 0 top-level in-progress**, but GitHub's top-level run status is inconsistent with per-job activity. Treat per-job state and SHA as authoritative.
- **Run #910** is now **completed FAILURE**, not a cancellable active run. It executed several jobs before the cancellation could stop it. Do not ask the owner to cancel #910 again.
  URL: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37963232185
  SHA `8be60f94614d587be35d5254de22fa2726fa2bcd`, stale parent-PR #177 SHA.
  Its jobs: SUCCESS — authority-postgres-integration, browser-smoke, compatibility-matrix, commercial-e2e-gate, billing-postgres-integration, lease-orchestration-postgres-integration, onboarding-preflight; FAILURE — authority-rls-integration and test-and-package. The unit suite on this older source reported 493 passing / 1 failing, with the remaining failure being Web Runtime certification `noConfirmedFindings=false`.
- Confirmed cancelled stale runs include #902, #896, #895, #904, #903, #901, #899, #898, #897, #909, #908, #907 and #906. Do not repeat cancellations on these.
- **Run #911** is the only top-level run still shown as queued and MUST BE PRESERVED; it targets the corrected current PR #177 head SHA `d576aa8713340fdd5bcb8415045a48146301a340`:
  https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37972877432
  The job-level API proves the runner has already executed jobs even though the top-level state remains queued. At the latest snapshot: SUCCESS — onboarding-preflight, browser-smoke, commercial-e2e-gate, authority-postgres-integration; FAILURE — authority-rls-integration; IN_PROGRESS — test-and-package / Unit tests; QUEUED — compatibility-matrix, billing-postgres-integration, lease-orchestration-postgres-integration. Refresh jobs before continuing because these can change independently.
- Do not cancel Run #911. Do not dispatch a replacement merely because top-level status is stale.

### Root cause of corrected-head Run #911 RLS integration failure
- The migration parsing defect is fixed in PR #177. The first PL/pgSQL block now terminates correctly with `$$;` (not a single-dollar `$;`); corrected commit is `d576aa8713340fdd5bcb8415045a48146301a340`, migration blob `085dc5deb48922839dd51eb603370f5b88bd2768`.
- On Run #911, the SQL parsing defect no longer appears. The integration suite has one successful main RLS scenario but two standalone guard tests fail because the fresh `postgres:16-alpine` test database does not define Supabase's `anon` and `authenticated` roles:
  - `Authority lockdown refuses unsafe global table/sequence/function defaults` → `role "anon" does not exist`.
  - `Authority lockdown fails closed on global function EXECUTE grants to Data API roles` → `role "authenticated" does not exist`.
- Root cause is test setup/cleanup isolation: the first integration test creates those roles and then drops them; the following independent tests assume they still exist, and do not provision them. Fix the two tests to create `anon`/`authenticated` only when absent, track which ones the test created, revoke temporary default grants, then clean up only those newly created roles. Keep the suite runnable on a fresh vanilla PostgreSQL container and on a Supabase-like environment. Do not change the migration to assume these roles always exist; its role-existence checks are intentional and should remain.
- PR #177 remains OPEN/Draft/unmerged. The current CI for the fix is not green; only a later successful exact-head run can prove the correction.

### Other red test in the stacked CI
- Run #905 (PR #190 old head `a4aad98c3c9cc4e7c404819bd8c9913645191620`) is terminal FAILURE, 7/9 jobs SUCCESS. Its RLS error came from the stale stack copy with the malformed DO-block terminator. Do not rerun or treat its RLS failure as a result for the corrected PR #177 head.
- Run #905 test-and-package reported 508 total, 506 passed, 2 failed: (1) Authority DB posture test for absent global function EXECUTE default had a false rejection predicate in that job's checkout/log context; (2) Web Runtime certification failed on `noConfirmedFindings=false`. Run #910 on an older PR #177 SHA later reported one unit-suite failure, the same Web Runtime certification check (493/494). Web finding detail is not currently exposed in logs or persisted because the certification script throws before writing `result.json`.
- Do not weaken `noConfirmedFindings`. Add bounded sanitized diagnostics to `scripts/run-web-runtime-cert.mjs` and persist a failure-only report (finding code/severity/title, sanitized page path without query/hash, evidence-key names only). Never print raw payloads, evidence bodies, secret values or authorization tokens. Identify and fix the actual finding/fixture issue.
- The PR #186 test source currently shows the intended `.some(item => item.includes('GLOBAL_FUNCTION_DEFAULT_NOT_OVERRIDDEN'))` predicate. Don't assume the test itself is wrong from old CI output. Inspect the exact checkout/merge SHA and the actual `invalidDefaultPrivileges` diagnostic once the PR stack is synchronized; preserve fail-closed runtime logic.
- One RLS log included temporary Docker Hub DNS/HTTPS failures pulling the pinned PostgreSQL image; it later reached the SQL/test phase. Record as environment noise, distinct from the source/test failures.

### Exact PR heads and stack order
| PR | Current head | State | Required action |
|---|---|---|---|
| #177 | `d576aa8713340fdd5bcb8415045a48146301a340` | OPEN, Draft, unmerged | Fix standalone RLS test role setup; monitor Run #911, then validate latest exact head |
| #186 | `39912252075e3efc2848315f320145cf7ecfe797` | OPEN, Draft, dirty/unmergeable | Rebase/synchronize against current #177 after explicit conflict resolution; inspect overlapping migration, CI and RLS test edits |
| #190 | `a4aad98c3c9cc4e7c404819bd8c9913645191620` | OPEN, Draft, stale against intended parent | Synchronize only after #186 is reconciled and validated |

The PR stack is #177 → #186 → #190. The last direct comparison showed #186 15 commits behind #177 and dirty; #190 32 commits behind #186. The new #177 commit changes this ancestry again, so recompute the comparisons after the parent test fix. Never blindly update branch bases or discard either side's security logic. Review the complete resulting diffs and require successful CI on each final exact head before merging. No PR has been merged.

### Continue in this exact order
1. Refresh Run #911 job-level state/logs. Preserve it; no extra cancel is needed for #910 because #910 is already terminal FAILURE.
2. Fix the two standalone RLS integration tests so they provision temporary roles safely, with cleanup, then let the next current-head CI validate it.
3. Complete diagnosis of Web Runtime's actual confirmed finding using safe failure diagnostics; do not relax the assertion.
4. Synchronize/reconcile PR #186 to the then-current #177 head; inspect the full diff and fix any exact-head CI failures.
5. Synchronize/reconcile PR #190 onto the validated #186 head; rerun full exact-head CI only after the stack has been made coherent.
6. Recheck existing callable-function ACLs / SECURITY DEFINER routines and review the cross-schema scope of the global function-default override before rollout.
7. Only after the security, DB migration, CI and release gates close: continue website Terms/Privacy/Refund deployment alignment, Vercel commercial-plan entitlement, provider KYC/live readiness, Resend delivery and support mailbox verification, secrets/config cross-check, post-launch live URL checks and final release gate.

### Payments, secrets, config and commercial truth — non-negotiable
- Lemon Squeezy remains the intended Merchant of Record path; KYC/live activation was last documented as incomplete / Test Mode. No end-to-end real customer lifecycle (payment → authenticated webhook → Authority transition → signed license → actual customer email) has been proved. Recheck the provider directly before claiming changed status.
- Paddle remains backup only; Stripe availability in Egypt must be evidenced afresh.
- Keep webhook order: raw-body size bound → HMAC authentication before JSON parsing or Authority DB access → event allowlist → schema/resource validation → store/product/variant/currency/amount/plan/customer/repository binding → provider API enrichment where required → idempotency/conflict handling → durable billing/Authority state → lease orchestration → signed license → retry-safe email → audit. Health checks and test events are not real payment evidence.
- Do not enable `WITNESS_LIVE_ACTIVATION_CONFIRM` for testing and do not activate real billing before database and provider launch gates pass.
- Never place actual keys, webhook secrets, private signing keys, DB URLs, grants, session cookies, bearer tokens or raw sensitive provider payloads in handoff/chat/PR evidence. Only names/statuses belong in docs; real values remain in protected deployment/local secret stores.
- Configuration names and intended locations are already recorded in Section 9 below, including `WITNESS_BILLING_MODE`, `WITNESS_LIVE_ACTIVATION_CONFIRM`, Lemon Squeezy secrets/IDs, `WITNESS_AUTHORITY_DATABASE_URL`, Authority key path/ID, Resend credentials/sender, public-proof/critical-workflow keys and post-launch URLs. Preserve `.env.production` and `.witness-vault/` ignore rules; never dump environments wholesale.
- Resend sender verification and real delivery remain unproven; verify support mailbox ownership/routing. Live Terms / Privacy / Refund pages must match canonical provider terms and pricing. Vercel preview Ready does not prove production domain commit or commercial hosting entitlement.
- Pricing truth remains Pro $499/month/repository; Enterprise Shield $1,499/month/repository; Protection Engine $999 one-time Enterprise-only add-on. Customer ROI/value remains `NOT_CLAIMED`.
- Production Authority DB remains unsafe based on read-only audit: RLS disabled/broad Data API grants and migration-history drift were recorded. Do not apply migration 005 or make production schema/RLS/ACL changes.
- Do not rerun successful Juice Shop Run #17 (Run ID 37951243619); it is limited bounded technical evidence (3/51 source routes ≈ 6.06%, zero Business Truth checks), not broad coverage or ROI proof. Full marketplace coverage/customer-value program is deferred until security/launch gates close.

**No PR merged, no production DB writes, no live billing activation and no Juice Shop rerun occurred in this continuation.** The existing payment, signing, email, legal, pricing, secret/config, runner and release details remain in the historical sections below; use them rather than reconstructing from memory.


## 0. EXACT FIRST INSTRUCTION FOR THE NEXT CHAT

**Run #17 has completed SUCCESS. Do not dispatch a replacement run.**

Run #17 — WITNESS Real-World Corpus — Juice Shop Proof  
URL: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37951243619  
Run ID 37951243619; run #17; SUCCESS.  
Proof-workflow commit: ae4cbf0cc8723604c9773f7375360b7a4d424aa0.  
Verified WITNESS source SHA: b93751eabf0c3002ec25bf0dadc36816900e1a60 (exact PR #179 head).  
Pinned target: OWASP Juice Shop v20.2.0, target commit 5658473cf8814459bf89000ce373b20ed0b4eb37, image digest sha256:7f7539921b046863f2fc48b84061f957e50b3aa4652ae0a62014a2fc25654d0b.  
Artifact ID 11626267600, name witness-real-world-juice-shop. Direct artifact link: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37951243619/artifacts/11626267600. ZIP SHA-256 a8dcc8e0cb00e8c2f756f58d6355a96270f27a6cd0586ad6e95c10957dc6e9f8.

Artifact inspection is complete: 20 evidence entries; complete manifest; verification reports valid=true, chainValid=true, evidenceDigestValid=true and Ed25519 publisher signature valid=true. Critical Workflow status PASS with both ordered steps EXPECTED and destinations /#/. The cross-origin GitHub document redirect was blocked and recorded. Credential audit and teardown/ephemeral material cleanup passed. UX-001 did not occur in this artifact.

Scope is deliberately limited: 5 pages visited, 12 routes discovered, 3 explored URLs, 7 states observed, 89 actions inventoried, 2 safe actions executed, 2 contracts observed, 1 guest persona, 0 Business Truth checks, 0 confirmed findings, source-derived route coverage 3/51 = 6.06%. This is bounded technical proof, not customer-value/ROI or broad security certification.

Next chat actions:
1. Verify latest GitHub state and preserve Run #17; do not rerun it.
2. The Run #17 evidence record is already appended to docs/real-world-corpus-evidence.md on this documentation-only branch; Issue #91 has the corresponding evidence comment. Neither change is merged to main. Keep Issue #91 open until its independent same-SHA repeatability gate is satisfied.
3. Continue the remaining security, Authority/database, payment/provider, secret/config, email, website/legal and commercial launch audit.
4. Keep PR #179 and PR #206 Draft/unmerged until full release/dependency review is complete. Never activate real billing or claim customer value without separate direct evidence.

The run-header SHA ae4cbf… is the workflow revision, not the WITNESS source revision. Final provenance independently confirms WITNESS source b93751e… and the pinned target SHA/image listed above. The user already performed the manual Run workflow click; do not make them repeat it.

## 1. WORKING PHILOSOPHY — NON-NEGOTIABLE

WITNESS is an evidence-first engineering project. No “DONE”, “fixed”, “secure”, “compatible”, “browser verified”, “payment ready”, “customer ready”, “production ready”, or “commercially proven” statement without evidence from the exact commit, test, target and environment in question.

Evidence hierarchy:
Source → DB → Contract/ACL → Negative Path → CI → Preview → Browser → Provider → Production.

Rules:
- A passing older SHA does not validate a newer SHA.
- Cancelled, skipped, queued and in-progress jobs are not passes.
- A signed artifact establishes integrity/authenticity according to the key/trust model, not customer value or commercial readiness.
- Separate proof workflow commit SHA from WITNESS source SHA and pinned target/source SHA.
- Record exact commit, run ID, job, artifact ID, digests, test scope, observed facts, and limitations.
- Do not suppress a detector to make a demo green. Fix the observation/classification path and keep tests proving real visible defects remain detectable.
- Never weaken target isolation or security boundaries to make tests pass.
- No unauthorized external scan, destructive action, real payment, fabricated credential or fabricated auth state.
- Never commit actual secret values, API keys, webhook keys, private keys, database URLs, authorization grants, session cookies, bearer values, or raw payment/provider payloads containing sensitive data.
- No blind retries or recreating successful proof runs. A deliberate new proof is appropriate only when validating a new exact SHA or correcting a known proof design flaw.
- Do not execute arbitrary source based on an unvalidated workflow input. Resolve and validate source SHA against the intended PR/repository head before checkout/build.
- Do not use MutationObserver or DOM hacks.
- Do not change production database schema or RLS blindly. Inspect migration lineage, actual DB state and required policies/grants first.
- Do not confuse target DNS/egress/network failure with a WITNESS vulnerability unless the relevant target behavior is proven.
- Use bounded, read-only readiness checks before a scan; they must not click the target controls.
- Keep messages and current work short when practical; the user is under considerable time pressure and prior chats have hit conversation limits. Preserve state in GitHub artifacts/docs so context loss does not cost work.

## 2. LIVE REPOSITORY / PR / CI STATE

### Main
- Current main HEAD at snapshot: 4f433ee2a12b75245484e6fa41aa5c1c8ab58de4.
- That main commit added the original docs/MASTER-HANDOFF-2026-10-09.md; it is now an older snapshot with the earlier Run #867 state.
- This continuation document is on a separate docs-only branch: docs/master-handoff-continuation-2026-10-09. Do not merge it or treat it as release/code evidence. It was branched from current main to avoid touching main or triggering another main CI workflow solely for the handoff.

### PR #179 — cross-origin browser document redirects / current WITNESS source under test
- URL: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/179
- Title: security: block cross-origin browser document redirects
- State: OPEN, Draft, not merged.
- Branch: security/block-cross-origin-browser-navigation-2026-10-08
- Current head SHA: b93751eabf0c3002ec25bf0dadc36816900e1a60.
- Base: integration/release-candidate-2026-10-07.
- Latest confirmed CI for this exact SHA: Run #886 / 37941583880, SUCCESS 8/8:
  https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37941583880
- The PR implements separation of navigation origins from network origins, explicit allowed-origin controls, blocks cross-origin browser document redirects before external destination document execution, records blocked navigation, and blocks Service Workers in the active scan context.
- Four new regression tests in tests/detectors.test.js cover:
  1. Ignore an unnamed control explicitly marked not rendered.
  2. Continue detecting a rendered unnamed button and preserve evidence index.
  3. Ignore a hidden unnamed control while detecting a separate visible unnamed control.
  4. Preserve conservative handling of older finding records without visibility metadata.
- Scanner changes now take button evidence from the existing rendered-aware action inventory and preserve visible/accessibility-label data. UX-001 detector ignores explicitly hidden controls while remaining sensitive to visible ones.
- Run #886 validates this detector change and its broader 8-job CI matrix. Run #17 now proves the controlled Juice Shop Critical Workflow on this exact source SHA; it does not prove broad route coverage, Business Truth, customer value, or production readiness.
- Do not merge #179 just because Run #886 is green. Require the new exact-SHA controlled proof, artifact inspection, correct PR diff/ancestry/release review, and other gates.

### PR #206 — controlled proof workflow
- URL: https://github.com/ahmedfayedesmail-ui/witness-engine/pull/206
- Title: proof: bind Juice Shop proof to PR #179 and verify guest journey
- State: OPEN, Draft, not merged.
- Branch: proof/explicit-witness-sha-pr179-2026-10-09
- Current workflow branch HEAD at snapshot: ae4cbf0cc8723604c9773f7375360b7a4d424aa0.
- Base: main.
- Latest confirmed workflow CI: Run #889 / 37948479614, SUCCESS 8/8:
  https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37948479614
- Run #889 validates the latest readiness workflow: wait for the target application's backend entity initialization and “Server listening on port 3000” logs, then perform bounded read-only Chromium preflight that requires both target guest controls to be visibly rendered before WITNESS scan starts. The preflight does not click or mutate the target.
- The dispatch default is the exact PR #179 source SHA b93751eabf0c3002ec25bf0dadc36816900e1a60. Run #17 final provenance verified this exact source SHA.
- Keep PR #206 Draft/unmerged while any exact-SHA proof or artifact gate is incomplete.

### CI history relevant to the current handoff
- WITNESS PR #179 Run #886: 8/8 SUCCESS on source head b93751eabf0c3002ec25bf0dadc36816900e1a60.
- Proof workflow Run #887: SUCCESS 8/8 on workflow branch intermediate commit 3bd55bc4308f02cb774bf60aeffefc8f948c9ff3.
- Proof workflow Run #888: SUCCESS 8/8 on workflow branch readiness-preflight commit 8d0d10d870928076c665ecb9275e0bd14f68fe65.
- Proof workflow Run #889: SUCCESS 8/8 on workflow branch head ae4cbf0cc8723604c9773f7375360b7a4d424aa0.
- Latest exact-SHA controlled proof is Run #17 / 37951243619, SUCCESS, with signed artifact #11626267600; inspected metrics and limitations are recorded below.
- Do not rerun #886–#889 or the older proof attempts. Only consider a new run after diagnosis shows it is necessary and the exact workflow/source inputs have been verified.

## 3. JUICE SHOP CONTROLLED PROOF: RUN HISTORY, FAILURE DIAGNOSIS, ACCEPTANCE

### Pinned target — keep it unchanged
- Target: OWASP Juice Shop v20.2.0, intentionally vulnerable training application, not a paying customer.
- Image: bkimminich/juice-shop:v20.2.0@sha256:7f7539921b046863f2fc48b84061f957e50b3aa4652ae0a62014a2fc25654d0b.
- Target git commit: 5658473cf8814459bf89000ce373b20ed0b4eb37.
- Executor image is also digest-pinned in the workflow (Node 24.21.0 Bookworm).
- Keep target and WITNESS executor isolated: internal Docker network, no target published ports, no bind mounts into target, no privileged mode, cap-drop=ALL, no-new-privileges, resource/PID bounds, non-root target UID as configured, no GitHub/Actions credential env vars in target, always tear down executor/target/network and remove ephemeral proof material.
- Never weaken any of these isolation settings to force a green run.

### Run #15 — successful historic proof, preserved
- URL: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37938936755
- Run ID 37938936755, workflow run number #15, SUCCESS, duration 4m49s.
- Workflow commit: e29e7330d88c98ecb1b5b4b0a749967f9374de96.
- WITNESS source SHA used: f6bf2a1f14ac9fe43d835396e5601ad9f33252bb (older than current b93751…).
- Artifact ID: 11621325717; artifact name witness-real-world-juice-shop.
- Evidence: manifest complete (20 entries); evidence chain/digest/publisher signature verified; two ordered guest workflow steps PASS (“Dismiss welcome banner” and “Exercise cookie-consent control”); cross-origin GitHub document redirect blocked/recorded; credential audit passed; cleanup passed.
- UX-001 was incorrectly associated with a button whose recorded evidence said visible=false, empty text and no aria label. This was a detector/evidence mismatch, not verified customer-facing impact. That finding motivated the current rendered-aware fix.
- Preserve #15 as evidence for its exact older SHA, but never use it as proof of current b93751… behavior. Do not rerun it.

### Run #16 — failed correctly; preserve as diagnostic evidence
- URL: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37943407145
- Run ID 37943407145, workflow run #16, FAILURE, duration 22m09s; Artifact ID 11623446405.
- Run-header SHA e29e7330d88c98ecb1b5b4b0a749967f9374de96 is the workflow branch revision, not the scanner code SHA.
- Job logs explicitly show WITNESS_REF b93751eabf0c3002ec25bf0dadc36816900e1a60; it DID run the intended source commit. Do not repeat the mistake of saying it tested the old WITNESS SHA.
- The readiness HTTP endpoint eventually responded at attempt 34/45, but that was not sufficient: the backend logged initialization of its entity models and “Server listening on port 3000” only after WITNESS started. WITNESS saw partial home UI text (“Items per page: 15 0 of 0”), neither required guest control was present, zero safe actions executed, and both critical workflow steps were recorded DEVIATION / workflow status REVIEW.
- Evidence bundle itself was signed/digest-valid, but the final provenance guard correctly failed at “Critical workflow proof must PASS with both configured guest journey steps.” This is intentional fail-closed behavior: do not relax the acceptance test.
- Raw credential audit, artifact upload and teardown succeeded. Failure is not a reason to cancel/delete the artifact.
- Workflow readiness correction was made to wait for target backend initialization logs, then run a bounded read-only browser preflight for both visibly rendered guest controls before scanning. Commits 8d0d10d… then ae4cbf0…; CI #888 and #889 passed.
- Preserve Run #16 and artifact #11623446405; do not rerun it.

### Run #17 — exact-PR controlled proof PASS; preserve it

- URL: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37951243619
- Run ID 37951243619, run number #17, SUCCESS.
- Workflow commit: ae4cbf0cc8723604c9773f7375360b7a4d424aa0.
- WITNESS source SHA: b93751eabf0c3002ec25bf0dadc36816900e1a60; exact current PR #179 head. Provenance confirms validated current PR head and commit object before checkout.
- Pinned target: OWASP Juice Shop v20.2.0, git commit 5658473cf8814459bf89000ce373b20ed0b4eb37, image digest sha256:7f7539921b046863f2fc48b84061f957e50b3aa4652ae0a62014a2fc25654d0b.
- Artifact: ID 11626267600, witness-real-world-juice-shop, 87,522 bytes, ZIP SHA-256 a8dcc8e0cb00e8c2f756f58d6355a96270f27a6cd0586ad6e95c10957dc6e9f8.
- Provenance: outcome MEASURED; record SHA-256 19a2c312446015b2b037ec7c285efeb6eafa4a4e3b3e0868afa890d7809c7574; evidence SHA-256 3250c05f07fbe052bce3c91664ba25014fe8b9472423c2f2589297237c48339f; head hash 56a98df1042ea39d5eb803cae44bc3db180885dac67b72bb6e9697679f5bb5a8; 20 entries; bundle verification passed; critical-workflow observation PASS; scan blocking count 0; required GitHub redirect block observed.
- Evidence verification output explicitly reports valid=true, chainValid=true, evidenceDigestValid=true, publisherSignature.valid=true. Manifest and Critical Workflow proof include Ed25519 signatures.
- Guest Critical Workflow:
  1. “Dismiss welcome banner” — observed safe action “visibility_off dismiss”, destination /#/, status EXPECTED.
  2. “Exercise cookie-consent control” — observed safe action “me want it!”, destination /#/, status EXPECTED.
  Both steps are ordered, record neutral → success states, and destinations match. safeActionsExecuted=2.
- Readiness gates: HTTP readiness alone was insufficient, as Run #16 demonstrated. In Run #17, target initialization was confirmed (21/21 entity models plus application listener), then read-only rendered guest UI readiness found both controls on preflight attempt 2/60. The preflight does not click controls.
- Navigation security: one cross-origin GitHub document redirect was blocked and recorded at evidence sequence 13 with reason navigation-redirect-origin-not-allowed, resourceType document.
- Credential artifact audit PASS. Disposable target/executor/network teardown PASS. Ephemeral proof material cleanup PASS.
- Finding outcome: 0 confirmed findings and 0 UX-001 occurrences in this artifact; no visible unnamed control was found on the pages observed. Do not turn this into a universal accessibility guarantee.
- Coverage/limits: 5 pages visited, 12 routes discovered, 3 unique URLs explored, 7 states observed, 89 actions inventoried, 2 safe actions executed, 2 contracts observed, 1 guest persona. Repository source-derived candidates=51; route coverage 3/51 = 6.06%. Business Truth checks=0, contradictions=0, confirmed findings=0. Customer value=NOT_CLAIMED. This is a bounded technical pass, not broad app certification or willingness-to-pay evidence.
- PR #179 and PR #206 have been updated with Run #17 and the evidence limits. The Run #17 evidence record is appended to docs/real-world-corpus-evidence.md on documentation branch docs/master-handoff-continuation-2026-10-09 at commit 8d11ea9bda21a1faf79d561934abfc0eb5ee7997. Issue #91 has a detailed artifact comment and remains open until the repeatability gate is met.
- Preserve Run #17. Do not rerun Run #17, #16 or #15. A deliberate independent repeatability run with the same source/workflow SHAs can be planned later, after evidence registration and only if explicitly needed for the repeatability gate.

## 4. REAL-WORLD PROOF / VALUE GATE

Purpose: determine whether WITNESS provides repeatable customer-level investigation outcomes and time/risk reduction, not merely whether it runs.

Corpus plan:
- Start with 8–12 representative applications, then expand toward 20+.
- Diverse stacks/domains: React, Vue, Next.js, Angular; Node/NestJS, Django, Rails, ASP.NET Core, Spring Boot; API-only; monorepos; distributed backends; cross-origin runtime; event-driven behavior; WebSocket; Service Worker; WebRTC; OIDC; SAML.
- Every target requires an Application Card, authorization/ownership evidence, pinned source/deployment target, explicitly chosen Critical Workflow, scope/risk constraints, and evidence retention/redaction plan.
- No public-target scans without explicit permission; do not perform destructive behavior, purchases, user creation, payment or irreversible actions.

Current Juice Shop proves: safe isolated execution, some observed browser behavior, signed evidence/provenance and redirect boundary under the exact run where all acceptance tests pass. It is deliberately vulnerable training software, not a customer and not willingness-to-pay evidence.

Value acceptance:
- Pro $499/month/repository: at least one concrete, repeatable customer-level investigation outcome.
- Enterprise Shield $1,499/month/repository: full causal proof, independent replay, deep archaeology, multi-persona collision and signed governance evidence.
- Early target of 4–5 paying customers/month is a business goal, not current achievement.
- Until a repeatable customer-level outcome is actually demonstrated, set customerValue = NOT_CLAIMED. Never claim ROI, money saved, customer readiness or security guarantees from a green synthetic proof.

After Run #17 is adjudicated:
1. Register the exact source SHA, workflow SHA, target version/commit/image digest, run ID, artifact ID/digest, test scope, findings and limits in real-world evidence/docs.
2. Recheck UX-001 and earlier NAV-001 findings without suppressing real findings.
3. Only after the current run is understood, expand route/state/action coverage from observed target routes and stable selectors.
4. Repeat a critical workflow only when the repeatability plan asks for an independent second measured run; do not spam dispatch. Compare output/fingerprints and document environmental variance.
5. Select the next legally authorized, representative target only when the Juice Shop proof is stable.

## 5. PROJECT MISSION AND PRODUCT CAPABILITIES

Product: WITNESS — “The Behavioral Truth Layer for Software.” Private repo ahmedfayedesmail-ui/witness-engine; package @witness-engine/cli v0.9.1.

Intended pipeline:
Application ingestion → repository map → personas → state model → journey generation and safe exploration → behavior/evidence graph → contradictions/business truth → causal diagnosis → counterfactual behavioral analysis → reachable invalid/impossible states → behavioral archaeology/history replay → release governance.

Existing areas to audit end-to-end:
- Full Scan, Focus Scan, Change Scan; repository inspection; route discovery; personas/state model.
- Bounded safe exploration, action inventory/selection, journey analysis, navigation recovery.
- Behavior Graph; contradictions; Business Truth and cross-origin Business Truth; multi-persona collisions.
- Evidence bundle/dashboard; evidence signatures and manifests; baseline comparison; Behavior Memory; Sentinel; Release Gate; SARIF.
- Deep behavioral causality/time-travel diagnosis with E0–E5 evidence ladder (E5 demands strong causal evidence).
- Counterfactual analysis: intervention versus expected/observed behavior, with explicit safety controls.
- Reachable Invalid State / Impossible State discovery.
- Behavioral Archaeology: Behavior Memory → Git history → Historical Replay Window.
- Signed licensing, Authority records, lease orchestration, billing idempotency and fulfillment, real-world corpus/proof pipeline.

A CLI command existing does not prove a feature is first-class. Verify real call path, input/authorization contract, safe/negative paths, output contract, signatures/provenance, regression tests, docs and integrated end-to-end workflow. Do not silently downgrade these four flagship capabilities to “future ideas”; ensure they remain tested and exposed as first-class CLI surfaces.

Completed/merged feature work from the established handoff:
- Business Truth (PR #7).
- Cross-Origin Business Truth.
- Multi-Persona Collision (PR #10).
- Evidence Dashboard (PR #11).
- Deep behavioral PR chain #62 Historical Replay Window, #63 Causal Evidence Bridge, #64 Verified Causal Proof Handoff, #65 Adversarial Causal Proof Hardening.
Verify current git state before relying on these historical notes, but do not recreate these features from scratch.

## 6. RUNNER / WINDOWS / WSL / DOCKER

Owner-controlled self-hosted runner:
- GitHub runner name DESKTOP-J8LKF5J; WSL Ubuntu; Runner version 2.337.0; labels self-hosted, Linux, X64, ubuntu-24.04.
- There is one runner, so eight CI jobs may queue/run sequentially. A queue is not itself a failure and hosted-vs-self-hosted capacity are different issues.
- Issue #111 remains open: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/111
- Do not claim GitHub-hosted Actions quota/billing/capacity is fixed. The self-hosted fallback is proven functional by CI runs.

If runner is confirmed stopped and owner needs to start it, the known Windows PowerShell command is:
~~~powershell
wsl.exe -d Ubuntu -- bash -lc "cd /home/ahmed/actions-runner && ./run.sh"
~~~
Expected: “Connected to GitHub” and “Listening for Jobs.” Do not start a second listener if those messages already exist. “-lc” is two lowercase letters, dash, then l then c, and is inside the bash arguments, not a new command. Prefer checking GitHub Runner status before asking the user to open a terminal.

Known host/engine constraints:
- Laptop previously had near-zero free space on C: and Docker Desktop/containerd SIGBUS; Docker WSL image data moved via UI to D:\DockerData\DockerDesktopWSL.
- Last known UI snapshot had D: ~399.75 GB free and C: ~19.59 GB free.
- Docker Engine version 29.8.0 and Docker Desktop 4.91.0; WSL2 backend. docker run --rm hello-world and an Alpine writable-layer check passed in earlier diagnostics.
- Do not run docker system prune --volumes, delete volumes, reset Docker Desktop, or reinstall blindly. The Authority PostgreSQL container and local data may be useful.
- Some earlier terminal errors were from PowerShell versus bash quoting and incorrect paths, not source defects. If a manual command is necessary, give one exact full command and wait for the screenshot/result. Prefer GitHub APIs/connected repo tools over asking the user to use the terminal.
- A prior brief internet outage caused runner GitHub API transport/socket retries and DNS errors; it does not establish a WITNESS defect. Observe current logs before deciding.

## 7. SECURITY QUEUE / OPEN PR MAP

All statuses below were observed as open at the 2026-10-09 snapshot. Before claiming any of them green/merged, refresh latest head, merge base, checks, test artifacts and ancestry. Do not merge them just because their descriptions look complete.

Core release candidate / target-boundary PRs:
- #179 Cross-origin browser document redirects, current head b93751eabf0c3002ec25bf0dadc36816900e1a60, Draft; CI #886 PASS 8/8; exact-head Run #17 SUCCESS with artifact #11626267600.
- #163 Isolate real-world target execution, head 4363cda31ff7cf63d20724d102f8909a3e769c5c, Draft. Pins disposable target container/image and internal network; no bind mounts or privileged flags; cap-drop=ALL, no-new-privileges, resource limits, expected non-root UID, credential environment audit, unconditional teardown. Do not assume it includes later proof workflow fixes.
- #162 Pin CI actions and service/runtime inputs, head f01565fb6a31847df6aee5f710b9390589caad8f, Draft.
- #161 API target origin boundaries, head 5d429d59c61e02cf480022e727a28e8281141c61, open non-Draft.
- #160 IPv4-mapped IPv6 SSRF classification, head 57fe931983b97f7ff104196836c8337a7dbdc903, open non-Draft.
- #159 bind local authorization to repository scope, head 733db9360639e7b980d7c1c5ce0d20c1d0ed4aed, open non-Draft.
- #184 Chromium DNS resolver pinning, head e3f4f76d9fab97fdf702f24e6b29a59020022eca, Draft.
- #183 DNS policy at connection time, head 389c9d9861bd5b61598e2db1eb6560d0b2af78a4, Draft; Issue #182 DNS rebinding/connection-time TOCTOU remains open.
- #172 deployment preflight network boundaries, Draft.
- #171 authenticated profile fail-closed, Draft.
- #170 bind remote authorization to verified ownership, Draft.
- #169/#168 native browser actionability hardening; #166 require Chromium sandbox for untrusted target scans; #167 safe-exploration navigation boundaries; refresh branch dependencies before review.
- #165 OpenAPI Server semantics/path resolution; #164 replay determinism/evidence reporting; #157 public site/package metadata truth; #156 public proof exact release binding; #155 secret-ignore paths; #154 deterministic CI install/client-IP identity; #152 safe exploration origin boundaries. All were open at snapshot; refresh exact current checks before acting.

Behavior/runtime lifecycle:
- #198 Service Worker observation/navigation race hardening, Draft.
- #196 navigation-aware Web Runtime settlement, Draft.
- #188 Web Runtime navigation lifecycle recovery, Draft.
- #187 lifecycle false positive issue remains open.
- #178 transient browser navigation recovery, Draft.
- Never revive the same bug with a blind duplicate patch; inspect changed files and current test state first.

Authority/database/fulfillment/security chain:
- #158 unify Authority schema lineage and fail closed on schema drift, open; head ac03911386e99bb9116e0f9f3b2435ba3af4110c, base integration/release-candidate-2026-10-07.
- #177 fail-closed Authority RLS rollout gate, Draft.
- #186 Authority DB role/RLS posture proof before billing, Draft.
- #190 post-launch preflight must verify Authority DB security posture, Draft.
- #192 authenticate Lemon webhook before opening billing runtime, Draft.
- #195 block refund revocation during license delivery, Draft.
- #181 terminal entitlement out-of-order regression, Draft.
- #180 payment delivery retry without duplicate fulfillment, Draft.
- #200 bound Lemon webhook raw body, Draft.
- #202 idempotent checkout initiation across provider creation, Draft.
- #204 bind private checkout OAuth transaction to signed state, Draft.
- #205 private checkout runtime integration, Draft, head 913bb6f9e321286c173d01a5540bd9c1a03d7b83, base security/private-checkout-state-binding-2026-10-08. Private checkout is NOT enabled.

Provider-origin / artifact privacy:
- #174 bind Lemon Squeezy API credentials to provider origin, Draft, head 341f3bde67d9de707ab61b5f2fa1411d91e39046. Earlier local 28/28 tests were mentioned, but refresh current head/CI before claiming verified.
- #176 bind Resend API credentials to provider origin, Draft, head de717009dce2d312b8f476dbcd5c25acb20fffce. Earlier local 28/28 tests were mentioned, but refresh current head/CI.
- #175 redact sensitive runtime URLs in evidence, Draft, head 2b7158a681cc7b27e27fa7b8c64a99c29f31a530.
- Review response redirects, URL normalization, provider origin, DNS/connection time, proxy use, IPv6/private ranges, credential forwarding, log redaction and failure behavior together.

Commercial chain:
- #139 checkout initiation connected to billing fulfillment, open.
- #145 authenticated private-repository checkout verification, issue open.
- #144 secure paid checkout initiation after repository verification, issue open.
- #143 customer license download UX, issue open.
- #142 controlled real Lemon live checkout-to-license evidence, issue open.
- #141 Resend sender and real license email receipt, issue open.
- #138 checkout connected to durable activation, issue open.
- #136 support mailbox routing, issue open.
- #120 explicit refund entitlement policy, issue open; PR #132 formalized refund policy but verify current merge/readiness.
- #149 verify Vercel commercial hosting plan before live sales, open.
- #147 production-grade distributed rate limiting instead of process-local limits, open.
- #153 full-system engineering/commercial readiness audit, open.
- #98 target candidate registry, #97 diverse corpus candidates, #91 controlled Juice Shop evidence registration, #77 real-world proof-of-value program remain open.
- Do not confuse open implementation PR/issue descriptions with production validation.

## 8. AUTHORITY / DATABASE / LICENSES / RLS

Known prior audit findings (must re-verify current production DB before remediation):
- Production Authority DB had schema drift: runtime expected witness_billing_idempotency and witness_license_fulfillment tables, but they were absent. Recorded as AUD-F-011.
- RLS was disabled and broad privileges were present on witness_license_authority_records, witness_license_authority_audit and witness_license_lease_orchestration.
- PR #158 establishes unified schema lineage and migrations 003 billing idempotency and 004 fulfillment, with fail-closed runtime behavior. It remains open/not merged in this snapshot.
- Do not blindly enable RLS in production. Inspect existing schema/migrations/grants, identify all service and customer roles, formulate explicit least-privilege policies, test deny paths and service role access, take evidence of the live schema and then apply a reviewed migration through the approved release process.
- Local integration uses real Docker-backed PostgreSQL; a local test role's grants do not prove production roles are correct.
- Verify idempotency table, fulfillment table, Authority records/audit, lease orchestration, grant policy and migration state on the actual deployment before live billing.
- License Contract V1 is Ed25519-signed with exact normalized repository binding. CLI holds no private signing key. Runtime must validate signature, expiry/window, status, repository binding, plan/features and fail closed on missing or invalid config, revoked license, mismatch and invalid state. License failure exit code 13 is expected fail-closed behavior, not a bug to suppress.

## 9. PAYMENTS / LEMON SQUEEZY / PADDLE / CHECKOUT

### Truth status
- Lemon Squeezy is the implemented Merchant-of-Record path; PR #38 integrated the provider adapter into main historically.
- Paddle is a backup candidate; PR #114 architectural evidence was merged historically.
- Stripe was previously treated as unavailable for this Egypt-based account; revisit only with current evidence.
- Lemon Squeezy account/store KYC and live activation were last documented as incomplete / Test Mode. MUST re-check directly in provider before asserting this changed.
- No real successful customer payment → webhook → Authority activation → signed license → customer email has been proven. Do not enable live sales or set WITNESS_LIVE_ACTIVATION_CONFIRM just to test.
- PR #146 “hardening public commercial checkout lifecycle” is historically merged into integration/release-candidate branch, not proof of live money.

### Expected secure payment lifecycle
Checkout authentication / repository authorization → idempotent checkout intent bound to customer/repository/plan → provider checkout creation → authenticated webhook raw bytes → HMAC validation before JSON parse → event-name allowlist → schema/resource validation → store/product/variant/currency/amount/plan/customer/repository binding → authenticated provider API enrichment when required → idempotency/conflict check → durable Authority and billing event transition → lease orchestration → signed license issuance → email delivery → audit trail and retry-safe fulfillment.

Hard rules:
- Endpoint POST /api/webhooks/lemonsqueezy.
- Verify X-Signature HMAC against the exact raw request body before parsing JSON or opening expensive DB/runtime.
- Strictly validate X-Event-Name and supported events.
- subscription_created: authenticated observation only; no entitlement activation until payment confirmed.
- subscription_payment_success: billing_reason=initial maps to payment-succeeded; billing_reason=renewal maps to renew.
- subscription_cancelled: preserve configured cancellation/grace-period semantics; must not mint a new lease.
- Invoice object does not provide subscription renews_at; obtain authenticated subscription API enrichment before license issuance.
- Reject test-mode objects at the live boundary; deny unknown/unsupported events.
- Exact replay is duplicate-safe. Same idempotency identity with different authenticated content is conflict and must be rejected.
- Concurrent duplicates must create one lease generation. Crash-after-Authority-commit recovery must reuse the same operation key.
- Do not revoke access mid-flight while license delivery is in progress unless explicit terminal event/policy says so; preserve refund/cancellation lifecycle invariants.
- Bound webhook raw body before HMAC; authenticate webhook before opening Authority DB runtime.
- Health check only proves reachability, not provider-delivered event or money.
- Never log or upload raw secrets, customer tokens, session cookies or unredacted payloads.

### Live configuration names — names only; no values belong in handoff
Canonical docs to compare: .env.production.example, docs/live-billing-activation.md, docs/operational-launch-gates.md.

Billing/provider:
- WITNESS_BILLING_MODE
- WITNESS_LIVE_ACTIVATION_CONFIRM
- WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET
- WITNESS_LEMONSQUEEZY_API_KEY
- WITNESS_LEMONSQUEEZY_STORE_ID
- WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID
- WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID
- WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID

License delivery:
- WITNESS_EMAIL_PROVIDER (documented provider value: resend)
- WITNESS_RESEND_API_KEY
- WITNESS_LICENSE_EMAIL_FROM

Authority:
- WITNESS_AUTHORITY_DATABASE_URL
- WITNESS_AUTHORITY_KEY_FILE (expected local vault path .witness-vault/authority-private.pem)
- WITNESS_AUTHORITY_KEY_ID

Signed proof / workflow:
- WITNESS_PUBLIC_PROOF_URL
- WITNESS_PUBLIC_PROOF_FILE
- WITNESS_PUBLIC_PROOF_PUBLIC_KEY_FILE
- WITNESS_PUBLIC_PROOF_PUBLIC_KEY
- WITNESS_CRITICAL_WORKFLOW_JSON
- WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY_FILE
- WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY

Deployment post-launch verification:
- WITNESS_PUBLIC_SITE_URL
- WITNESS_BILLING_HEALTH_URL
- WITNESS_LEMONSQUEEZY_WEBHOOK_HEALTH_URL

Secret-hygiene:
- Real values belong only in protected local/deployment secret stores.
- Actual .env.production and .witness-vault/ should remain ignored.
- PR #155 previously fixed secret ignore paths; refresh its state before relying on it.
- Never print environment variables wholesale. Only report whether required variables are present, missing, malformed or set to test/live mode, and redact values.
- Do not paste tokens, secrets, keys, database URLs or screenshots containing sensitive provider values into chat/PR comments.
- Ephemeral proof license, authorization grant and generated signing private key must remain inside the disposable executor and must not be uploaded.

## 10. EMAIL, WEBSITE, LEGAL CONTENT, SALES AND DEPLOYMENT

- Resend is the intended license delivery provider, but real provider sender verification and actual delivery/receipt need direct evidence; issue #141 remains open.
- Verify support mailbox routing/ownership before launch; issue #136 remains open.
- Public domain witness-engine.com purchased historically.
- Vercel project last documented as witness-engine-sales. Preview “Ready” is not proof production domain is serving the intended commit or has commercial hosting entitlement.
- Issue #149 asks to verify Vercel commercial hosting plan/entitlement before live sales. Do not assume paid plan entitlement based solely on preview deployment.
- Earlier live Terms page was stale with older prices/Paddle wording. Compare deployed Terms, Privacy, Refund pages against canonical pricing/provider contract, build commit and live domain. Correct with reviewed changes before launch.
- Pricing truth is fixed unless supported by a product decision/evidence:
  - Pro — $499 per month per repository.
  - Enterprise Shield — $1,499 per month per repository.
  - Protection Engine — $999 one-time, Enterprise-only add-on.
- Public proof must verify Ed25519 signature before publishing. Do not hardcode changing metrics; don't claim “comprehensive business truth” if actual artifact has zero business-truth checks.
- Verify real live URLs from browser evidence: redirect/domain, deployed build SHA, security headers, HTTPS, legal pages, proof signature, checkout state, webhook health, DB posture and email path.
- Preview, local, test-mode or synthetic provider events do not count as production billing proof.

## 11. RELEASE / MERGE GATES AND DEPENDENCY DISCIPLINE

Release candidate branch: integration/release-candidate-2026-10-07. Earlier planned commercial/live-runtime-hardening branch: commercial/live-runtime-hardening-2026-10-07. Verify live refs before any integration.

Do not automatically merge open security PRs. They may stack on distinct base branches:
- Authority/RLS lineage chain: #158 → #177 → #186 → #190 and related #192/#195/#200/#204/#205.
- Checkout initiation/idempotency is a parallel commercial dependency chain: #139 and #202 plus OAuth/private checkout #204/#205.
- Provider-origin and redaction work #174/#176/#175 need ancestry and release inclusion checks.
- Runtime navigation fixes #178/#188/#196/#198 have lifecycle interactions.
- Network/DNS/origin fixes #152/#159/#160/#161/#163/#166/#167/#169/#170/#171/#172/#173/#179/#183/#184 intersect and must be reviewed as a combined security boundary.
- Always inspect base branch, merge base, changed files, commit ancestry, checks from exact PR head, release candidate composition and conflict risks. A passing PR against one base does not prove the release candidate has absorbed it.
- PR #179/PR #206 are both Draft and must remain unmerged until their required gates complete. This handoff docs branch is also deliberately unmerged.
- No live payments, no sales-ready claim, no final release-gate claim until DB, provider, config/secrets, email, legal site, deployment and customer proof gates all pass.

## 12. ISSUE REGISTER — OPEN WORK THAT MUST NOT BE FORGOTTEN

The following relevant issues were open in the repository's live GitHub listing at the snapshot; refresh current status before acting:
- #203 private checkout OAuth transaction single-use state and activation: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/203
- #201 checkout initiation idempotency across provider creation: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/201
- #199 bound Lemon webhook raw body before HMAC: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/199
- #194 block refund revocation while license delivery is in flight: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/194
- #191 authenticate Lemon webhook before opening Authority DB runtime: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/191
- #189 post-launch preflight verifies Authority DB posture: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/189
- #187 Web Runtime NAV-001 lifecycle false positive: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/187
- #185 prove Authority DB role/privilege posture before activation: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/185
- #182 DNS rebinding/connection-time TOCTOU: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/182
- #153 full-system engineering and commercial readiness audit: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/153
- #149 Vercel commercial hosting plan entitlement: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/149
- #147 distributed production checkout rate limits: https://github.com/ahmedfayedesmail-ui/witness-engine/issues/147
- #145 authenticated private repository checkout verification.
- #144 secure paid checkout after repository verification.
- #143 secure customer license download UX.
- #142 controlled Lemon live checkout-to-license evidence.
- #141 Resend sender and real license email receipt.
- #138 durable checkout-to-Authority activation.
- #136 support mailbox routing.
- #120 explicit refund entitlement policy.
- #118 align public domain with verified release.
- #111 hosted Actions capacity/billing investigation.
- #98 explicit real-world target candidate registry.
- #97 diverse real-world corpus candidates.
- #91 register/execute controlled Juice Shop proof evidence.
- #77 execute real-world proof-of-value program.

Issue title is not evidence of completion. Update each issue with tested result, exact SHA and run/artifact or leave open/blocking.

## 13. CANONICAL DOCS / FILES TO REVIEW WHEN RELEVANT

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
- docs/MASTER-HANDOFF-2026-10-09.md (older foundational handoff; current status superseded by this file)
- docs/MASTER-HANDOFF-CONTINUATION-2026-10-09.md (this updated operational checkpoint on documentation branch)

Do not assume the source-of-truth docs live under site/; most canonical docs are under docs/.

## 14. RECOMMENDED ORDER OF WORK AFTER RUN #17 — THE PROOF PASSED

### Priority A — preserve and register the successful exact-SHA proof
1. Run #17 is complete; do not dispatch or cancel it. URL: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37951243619.
2. Preserve artifact #11626267600, ZIP SHA-256 a8dcc8e0cb00e8c2f756f58d6355a96270f27a6cd0586ad6e95c10957dc6e9f8. Provenance and evidence confirm exact source SHA b93751eabf0c3002ec25bf0dadc36816900e1a60 and pinned target commit/image digest.
3. PR #179 and PR #206 comments record Run #17 and its limits. docs/real-world-corpus-evidence.md now includes the full exact-SHA record on this documentation branch, and Issue #91 has a detailed comment. Issue #91 remains open until the repeatability gate is met.
4. Any repeatability run must intentionally reuse the exact WITNESS SHA and workflow revision, have an independent run ID, and compare evidence/fingerprint/observations. Do this only after the artifact is recorded and the formal repeatability gate is selected; no blind retry.

### Priority B — technical truth after the proof
- Both guest steps passed in order; the cross-origin GitHub document redirect was blocked and recorded.
- UX-001 was absent in the artifact; the visible-aware correction behaved as intended within this observed scope. Keep regression tests proving visible unnamed controls remain detectable.
- Run #16 remains a preserved fail-closed diagnostic because UI initialization had not completed; it is not a test to rerun.
- Report coverage as 5 pages, 12 routes discovered, 3 explored URLs, 7 states, 89 actions inventoried, 2 safe actions, 2 contracts, one guest persona and 3/51 (6.06%) candidate route coverage. Business Truth checks were 0. No broad Business Truth/customer value was proved.
- Continue target coverage only from observed routes/stable selectors with safe authorized actions.

### Priority C — security/release integration review
- Audit current PR queue and merge-base graph, exact CI state, ancestry and duplicate/dependent patch risk.
- Work remaining boundary vulnerabilities: DNS/connection-time TOCTOU, IPv4-mapped IPv6 classification, API origins/OpenAPI semantics, cross-origin browser navigation, popup/page context, Service Workers and browser actionability. All must fail closed and preserve evidence.
- Review secret redaction and CI-pinned dependencies.
- Propagate proof-workflow changes into the release-candidate branch only after review. Main, the workflow branch and release-candidate source are not interchangeable.

### Priority D — payment and commercial truth
- Inspect Authority live schema/privileges/RLS and migration lineage; review #158/#177/#186/#190 together.
- Finish webhook body bounds, authentication before DB, provider-origin binding, idempotency/conflict behavior, refund/delivery races, signed OAuth state, checkout/fulfillment/license recovery and terminal entitlement tests.
- Verify provider store/KYC/live state in the owner's account; keep test mode until explicitly authorized.
- Verify sender/email receipt, support routing and license delivery.
- Audit live Vercel plan, deployed SHA/domain and legal pages.
- Keep live activation disabled until all gates pass.
- Continue diverse real-world corpus/customer validation and the formal commercial-value gate.

### Priority E — final deep repository audit
- Source/API/CLI: all promised capabilities exposed through primary CLI, stable schemas, correct exit status and diagnostics.
- Data/auth/DB: migration lineage, RLS, least privilege, tenant/customer/repository binding, state machine, revocation, idempotency and audit.
- Runtime/browser/network: SSRF, DNS rebinding/connection-time verification, navigation/network origin separation, redirects, WebSocket/WebRTC, Service Workers, cookies, external links, browser sandbox and navigation lifecycle.
- Evidence: chain, signature, digests, source/target provenance, redaction, reproducibility and artifact integrity.
- Packaging/supply chain: pinned actions/images/runtime, lockfiles, install determinism and dependency checks as appropriate.
- Website/commercial: exact pricing, legal text, real deployment, checkout disabled unless proven.
- Tests/CI: negative paths, concurrency, retry/race/crash recovery, multi-persona collisions, and no public-network dependency when a local fixture is appropriate.
- Close issue #153 only with comprehensive direct evidence.

## 15. PRICING / CLAIMS — FIXED TRUTH

- Pro: $499/month per repository.
- Enterprise Shield: $1,499/month per repository.
- Protection Engine: $999 one-time, Enterprise-only add-on.
Do not change these prices without explicit product decision and evidence. The early target of 4–5 new paying customers/month is a target, not achieved revenue. No price/ROI copy may claim proven outcomes without repeatable customer-level evidence.

## 16. NEW CHAT COPY-PASTE START MESSAGE

Use this as the first message in the next chat, along with this continuation URL:

“كمّل مشروع WITNESS من ملف Master Handoff المحدث، واقرأه أولًا:
https://github.com/ahmedfayedesmail-ui/witness-engine/blob/docs/master-handoff-continuation-2026-10-09/docs/MASTER-HANDOFF-CONTINUATION-2026-10-09.md

الخلفية الأصلية موجودة هنا:
https://github.com/ahmedfayedesmail-ui/witness-engine/blob/main/docs/MASTER-HANDOFF-2026-10-09.md

Run #17 انتهى SUCCESS على Juice Shop، والتحقق من الـartifact أكد أنه اختبر بالضبط WITNESS SHA b93751eabf0c3002ec25bf0dadc36816900e1a60 وهو head الخاص بـPR #179. الرابط:
https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37951243619
Artifact #11626267600، ZIP SHA-256 a8dcc8e0cb00e8c2f756f58d6355a96270f27a6cd0586ad6e95c10957dc6e9f8. الـmanifest مكتمل، 20 evidence entries، valid/chainValid/evidenceDigestValid/publisherSignature.valid كلها true، والـCritical Workflow PASS بخطوتين EXPECTED. حظر التحويل إلى GitHub اتسجل، وفحص credential/cleanup نجح، وUX-001 لم يظهر في الـartifact.

الحدود مهمة: 5 صفحات، 12 routes مكتشفة، 3 URLs مستكشفة، 7 states، 89 actions، 2 safe actions، 2 contracts، Business Truth checks=0، وتغطية المرشحين 3/51 = 6.06%. لا ندعي قيمة تجارية أو ROI. PR #179 head b93751… وCI #886 SUCCESS 8/8. PR #206 على workflow commit ae4cbf0… وCI #889 SUCCESS 8/8. كلاهما Draft وغير مدموج.

لا تبدأ من الصفر ولا تعيد Run #15 أو #16 أو #17. دليل Run #17 اتسجل بالفعل في docs/real-world-corpus-evidence.md على فرع التوثيق المنفصل، وIssue #91 عليها تعليق بالأدلة وتظل مفتوحة حتى بوابة repeatability. بعد كده واصل الأوديت العميق: security boundaries، Authority/schema/RLS، payment/webhook/idempotency، secret/config، Resend/email، Vercel/domain/legal pages، release dependency graph، وقدرات WITNESS العميقة. راجع أحدث حالة كل PR/Issue قبل تعديلها. لا تعمل Merge ولا تفعّل الدفع الحقيقي من غير أدلة كاملة، ولا تدعي customer value قبل repeatable customer-level outcome. لا تطلب مني تدخل يدوي إلا لو فعل owner-only ضروري؛ اشتغل بخطوات موثقة من غير تكرار ما نجح.”



## 17. COMPLETE / INCOMPLETE TRUTH AT THIS SNAPSHOT

**Verified green / completed:**
- PR #179 exact source head b93751eabf0c3002ec25bf0dadc36816900e1a60 has CI #886 SUCCESS 8/8.
- Proof workflow branch head ae4cbf0cc8723604c9773f7375360b7a4d424aa0 has CI #889 SUCCESS 8/8.
- Run #17 / 37951243619 SUCCESS on exact WITNESS source b93751e…. Provenance binds the workflow SHA, WITNESS SHA and pinned target SHA/image.
- Artifact #11626267600 is complete and signed; output verification reports valid=true, chainValid=true, evidenceDigestValid=true and publisherSignature.valid=true.
- Both ordered guest steps PASS/EXPECTED with observed actions and /#/ destinations.
- One required cross-origin GitHub document redirect was blocked and recorded. Credential audit and cleanup passed.
- UX-001 did not occur in the artifact; no visible unlabeled button was found in the pages observed.
- PR #179 and PR #206 remain Draft/unmerged. Preserve Runs #15/#16/#17; do not rerun them.

**Not done/not claimed:**
- Broad coverage/security certification: coverage is only 3/51 candidate routes (6.06%).
- Business Truth proof: zero Business Truth checks in Run #17.
- Customer value/ROI/willingness-to-pay: NOT_CLAIMED.
- Independent same-SHA repeatability: Run #17 has no repeat parent; plan a second independent run only after evidence is registered and the repeatability gate is explicitly selected.
- Actual deployed Authority DB schema/RLS/roles after reviewed migrations.
- Live Lemon Squeezy activation/KYC, actual charge, authenticated webhook, durable fulfillment, signed license issue and actual customer email.
- Vercel commercial hosting entitlement, production domain/deployed SHA, public legal pages and production configuration.
- Full release-candidate integration/merge gate, all queued security/payment PRs/issues, representative corpus, and full issue #153 audit.

**Continue from evidence registration and deep audit. No restart. No blind rerun. No merge. No live payment activation.**



## 18. CONTINUATION UPDATE — AUTHORITY ACL POSTURE HARDENING (2026-10-09)

This section supersedes earlier queued/snapshot details only for the Authority posture work described here. It does not close the full-system audit or authorize deployment.

### Fresh read-only production Authority evidence
Direct Supabase metadata inspection was run against project `witness-authority` (`quonsrtwwsgoemzwihko`, PostgreSQL 17.11, `ACTIVE_HEALTHY`):
- `witness_license_authority_records`, `witness_license_authority_audit` and `witness_license_lease_orchestration` all have RLS disabled and no policies.
- Security Advisor reports critical RLS-disabled findings on these three public-schema tables.
- Metadata grants show broad table privileges for `anon` and `authenticated`. The audit identity sequence `witness_license_authority_audit_audit_id_seq` also has SELECT/UPDATE/USAGE grants to these roles.
- Applied Supabase migration history lists only `001_authority` and `002_lease_orchestration`.
- `witness_billing_idempotency` and `witness_license_fulfillment` are absent. Migrations 003/004 have not been applied in this live project.
- No production schema, grant, role or RLS change was made during this audit.

### Authority posture PR #186 — work added, not yet verified
PR #186 remains OPEN, Draft and unmerged. It is based on the Authority RLS rollout PR stack.
Current head: `7694ccec4ab514e6a2c000851451b4bbf672e45b`:
- `489e4c346b141874615e154ad40f9e7af2a88a4d`: migration 005 now revokes PUBLIC/anon/authenticated privileges from the identity/serial sequences owned by Authority/Billing tables as well as locking table access.
- `9afe2f24bd2c1f28f70a09bbb69a170241a501b8`: live DB posture inspector now checks table TRUNCATE/REFERENCES/TRIGGER rights, PostgreSQL 17 MAINTAIN rights (version-gated for PostgreSQL 16), and sequence SELECT/UPDATE/USAGE privileges.
- `092127f3c584f2fa3644eb6c03b877ecef41074b`: unit regressions for TRUNCATE, sequence grants and PostgreSQL 16/17 behavior.
- `7694ccec4ab514e6a2c000851451b4bbf672e45b`: PostgreSQL integration tests for the table-privilege deny matrix, audit identity-sequence ACL, and PUBLIC revocation when anon/authenticated roles are absent.

CI for the final head is Run #892 / 37958424346: QUEUED at last check. Intermediate Runs #890 / 37958296108 and #891 / 37958349289 were triggered by earlier commits. On Run #890, the Authority PostgreSQL adapter integration job completed SUCCESS, the billing PostgreSQL integration job was IN_PROGRESS, and remaining jobs were QUEUED. Run #891 and #892 jobs were QUEUED. These are not final-head CI passes. Do not claim the new posture or integration regressions are verified until a current-head run completes successfully.

### Required next action
1. Inspect exact-head CI Run #892 and its job logs/results. Treat cancelled/intermediate runs as non-final.
2. Fix any syntax, unit-test, SQL or PostgreSQL integration failures on the same PR branch, then wait for a fresh current-head CI run.
3. Review the full PR stack ancestry and the complete DB migration/role contract before merge.
4. Keep live billing, live activation and live sales blocked. Do not apply migration 005 until migrations 001–004, execution role, runtime grants, deny paths, sequence access and service/owner behavior are proven for the actual deployment.
5. Keep the database unchanged until reviewed, controlled rollout approval. Never apply the generic Supabase “enable RLS” remediation without the matching privilege policies and service-path verification.

The existing Run #17 Juice Shop proof remains valid for its exact source SHA and is not to be rerun. PR #179/#206 remain Draft/unmerged. Customer value/ROI remains NOT_CLAIMED.


## 19. CONTINUATION UPDATE — CI PIN AND QUEUE INVESTIGATION (2026-10-09)

### Root cause found in the failed CI setup
Run #890's authority-rls-integration and test-and-package jobs failed before test execution at action preparation. The runner log said it could not resolve actions/setup-node@249970729cb0ef3589644e289664e5dc5ba9c38. This was a malformed 39-character commit pin: the required 5 after ...289664 was missing. It was not an RLS test failure.

The full 40-character upstream setup-node v6.5.0 commit is 249970729cb0ef3589644e2896645e5dc5ba9c38; PR #162's branch already contained that complete reference. The upstream commit metadata marks it verified. Do not change PR #162's correct pin.

### Branch fixes and current validation IDs
- PR #177 (security/authority-rls-rollout-gate-2026-10-08): restored the complete setup-node pin; broadened its PostgreSQL integration test to seed then revoke all table privileges, check the privilege matrix including PostgreSQL 17 MAINTAIN, test identity-sequence access, and clean up temporary roles with REASSIGN/DROP OWNED. Current head: 6b6e096402cf34c1a741f44efc0bd0247be3a0bb. Run #897 / 37959818479: QUEUED.
- PR #186 (security/authority-db-role-posture-2026-10-08): restored the complete setup-node pin; added table TRUNCATE/REFERENCES/TRIGGER and PG17 MAINTAIN posture checks, sequence ACL posture checks, regression tests, and seeded broad privileges before its lockdown integration tests. Current head: b26562d8b91ef8140851c4b233d2f0082bc90ca0. Run #895 / 37959578205: QUEUED.
- Earlier runs #892, #893, #894 and #896 correspond to intermediate commits and are not final-head evidence. Do not claim them as passing validation.
- Exact upstream reference evidence: official actions/setup-node release/tag/commit metadata for v6.5.0; its commit verification reports verified=true. This corrects a single-character truncation present only in the Authority branches.

### Runner/queue status
The connected Desktop Commander device DESKTOP-J8LKF5J reports OFFLINE (last seen approximately 12 hours ago). Latest checks show every job in Runs #895 and #897 remains QUEUED; no new-head test result exists yet. The CI failure root cause has been fixed in source, but the fix is NOT validated until current-head CI starts and finishes.

Do not dispatch additional full workflows, rerun the Juice Shop proof, merge PRs, or touch production while the runner is unavailable. When the owner-controlled device is back online, check the existing runner process first (avoid starting a duplicate listener), then observe the current-head Runs #895 and #897 and capture failing job logs if any. Prefer letting existing current-head runs consume the queue before requesting more work.

Production Authority remains unchanged and unsafe for live billing: the three Authority tables still have RLS disabled and broad Data API grants; migrations 003/004 are absent from production. No DB migration, privilege change, RLS change, billing activation, sales enablement, or PR merge has been performed. Run #17 remains preserved and must not be rerun; customer value remains NOT_CLAIMED.


## 20. CONTINUATION UPDATE — DEFAULT ACL AND FUTURE FUNCTION HARDENING (2026-10-09)

### New production finding (read-only Supabase metadata; no mutations)
The owner-specific `pg_default_acl` entries for role `postgres` in schema `public` currently grant:
- TABLES: `SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER` and PostgreSQL 17 `MAINTAIN` to `anon` and `authenticated`.
- SEQUENCES: `SELECT, UPDATE, USAGE` to `anon` and `authenticated`.
- FUNCTIONS: `EXECUTE` to `anon`, `authenticated` and `service_role`; there was no global function default ACL override for `postgres`, so PostgreSQL's built-in global `PUBLIC EXECUTE` default still applies to future functions.
A separate read-only inventory query found zero existing functions in `public` (including zero SECURITY DEFINER functions), so no current public function exposure was discovered. The future function default remains a real hardening concern.

Authoritative behavior reviewed: PostgreSQL documents that per-schema default privileges are additive and cannot revoke a privilege that comes from a global default. Consequently, removing the built-in default EXECUTE grant requires a global default ACL change for the object-creating role. References:
- https://www.postgresql.org/docs/current/sql-alterdefaultprivileges.html
- https://supabase.com/docs/guides/api/securing-your-api

### Migration 005 hardening now present on both PR branches
The migration changes are now aligned on:
- PR #177 branch head family and PR #186 branch head family.
- A strict rollout guard requires all five tables from migrations 001–004 to exist, share the verified Authority owner, and be migrated by that exact owner role. It fails before changing ACLs if schema/owner checks fail.
- Enable RLS on the five private Authority/Billing tables; revoke PUBLIC and Data API role table grants independently.
- Revoke default TABLE and SEQUENCE privileges to PUBLIC, anon and authenticated for the verified owner role in public; preserve service_role defaults.
- Revoke per-schema public FUNCTION EXECUTE defaults from anon/authenticated and revoke the global built-in PUBLIC EXECUTE default for future functions created by the Authority owner role. The global function-default step intentionally affects future functions created by that owner in any schema; existing functions are unchanged. This wider effect must be explicitly reviewed before production application.
- Integration tests seed the broad default ACLs observed on production before migrations, apply migration 005, then create a *new* table, identity sequence and function to verify future objects do not regain PUBLIC/anon/authenticated access.
- Runtime posture inspection now checks table/sequence object ACLs, public-schema table/sequence defaults, public-schema function EXECUTE defaults, and the existence/content of the global function default ACL override. It fails closed on exposed or missing default ACL protection. Launch preflight reports the same default privilege state.

### Current code heads and CI truth
- PR #177 remains OPEN/Draft/unmerged. Current head: `2fa5d3d4dbe6d1d3887c07280fd092745007de59`. Run #904 / `37961681097` is QUEUED.
- PR #186 remains OPEN/Draft/unmerged. Current head: `7a7ffbb732b9d8c1e23df3e2ed4bee4576c4abb5`. No associated completed CI run was returned for this exact current head at last query; an older queued run is not evidence for it.
- PR #190 remains OPEN/Draft/unmerged. Current head: `a4aad98c3c9cc4e7c404819bd8c9913645191620`. Run #905 / `37961843757` is QUEUED.
- The self-hosted owner device `DESKTOP-J8LKF5J` remains OFFLINE in Desktop Commander (last seen about 12 hours ago); all jobs returned for Runs #904/#905 were queued. Do not dispatch more workflows until the runner returns. Run #17 is unrelated and must not be rerun.

### Release/production disposition
No migration, grant, default ACL, RLS, schema, or role changes were applied to production. No PR was merged and live billing remains blocked. Production currently still has RLS disabled and broad privileges on the three existing Authority tables, with migrations 003/004 absent. Do not apply migration 005 until current-head CI passes, the complete PR stack and global function-default scope are reviewed, the actual migration role is confirmed, and the runbook requires/records the intended owner-level ACL change. Keep customerValue/ROI `NOT_CLAIMED`.


## 21. LATEST ACL-GUARD REGRESSION COVERAGE AND RUNNER CHECK (2026-10-09)

### Code deltas since section 20
Both migration branches now additionally fail closed if global PostgreSQL default ACLs grant table/sequence privileges to PUBLIC, anon or authenticated. PostgreSQL does not allow an `IN SCHEMA public REVOKE` to remove global default grants, so the rollout checks and rejects those unexpected global table/sequence grants rather than pretending the public-schema revokes remove them.
- Integration coverage now seeds the current production-like per-schema default grants and verifies a new table, identity sequence and function created after migration 005 do not inherit PUBLIC/anon/authenticated access.
- A separate integration regression runs migration 005 against a global TABLE or SEQUENCE default grant and requires the explicit `AUTHORITY_RLS_ROLLOUT_GLOBAL_DEFAULT_ACL_UNSAFE` failure. The test applies migrations 001–004 itself, so it does not depend on another test having initialized the schema.
- Runtime posture also detects unsafe global table/sequence default grants, validates the global function-default override even if its ACL array expands to no rows, and rejects global or public-schema EXECUTE defaults for PUBLIC/anon/authenticated.
- The launch preflight summary in PR #190 exposes `defaultPrivilegesValid` and `defaultPrivilegeFindings` from the same runtime gate.
- No change was made to production SQL or default ACLs. These tests are not yet validated because self-hosted CI is queued.

### Exact latest PR heads (refresh if continuing later)
- PR #177 head: `fa07141a9709b1b8d332e8630b98b6e0034cc01d`, Run #908 / `37962649577`: QUEUED.
- PR #186 head: `131f1142789a900e139a91a56648a6e62e42d39a`. The GitHub commit-workflow lookup returned no associated current-head run at the latest query; do not treat older queued runs as verification.
- PR #190 head: `a4aad98c3c9cc4e7c404819bd8c9913645191620`, Run #905 / `37961843757`: QUEUED.
All three remain OPEN/Draft/unmerged. The Vercel check for current PR #177/#186 heads reports `api-deployments-free-per-day`; this is a Vercel deployment quota result, not a successful test and not a WITNESS runtime finding. The self-hosted device remains OFFLINE (last seen about 12 hours ago). Do not dispatch extra workflows while the single runner is offline.

### Next safe step
Wait for the owner-controlled runner to return, then inspect Run #908 and obtain a dedicated current-head CI run for #186. Check job logs for SQL/migration syntax, unit regressions and the disposable PostgreSQL integration suite; if failed, fix only from the observed failure and wait for exact-head CI. Do not merge the stacked PRs or apply migration 005 to production until both exact-head tests pass and the global function-default side effect across future PostgreSQL-owned functions has been explicitly reviewed.

Existing live Authority risk remains unchanged: RLS disabled on three current WITNESS tables, broad grants to anon/authenticated, missing migrations 003/004. No production database mutation, payment activation, sale enablement or PR merge occurred. Run #17 remains preserved; do not rerun it; customer value remains NOT_CLAIMED.


## 21. CONTINUATION UPDATE — EXACT CI / PR CHECKPOINT AFTER CHAT INTERRUPTION (2026-10-09)

This is the newest continuation checkpoint. It supersedes prior status snapshots where the same PRs or CI runs are described with older heads. The underlying Run #17 Juice Shop proof remains preserved and unchanged.

### Current PR state, exact heads, and CI
- PR #177, Authority RLS rollout gate: OPEN, Draft, unmerged. Head `8be60f94614d587be35d5254de22fa2726fa2bcd`. Latest run #910 / `37963232185` is QUEUED against this exact head. Vercel check failed with the explicit `build-rate-limit` upgrade URL; this is deployment quota, not a source/test assertion result.
- PR #186, Authority database role/RLS posture: OPEN, Draft, unmerged. Head `39912252075e3efc2848315f320145cf7ecfe797`. GitHub Actions history currently shows only older runs #890/#891/#892 and #894/#895, all failed/cancelled or queued as described below; it does not yet show a workflow run on this latest head. The most recent queued run #895 is pinned to the older SHA `b26562d8b91ef8140851c4b233d2f0082bc90ca0` and must NOT be treated as validation for the current head. Vercel check failed with build-rate-limit.
- PR #190, Authority live-billing preflight posture wiring: OPEN, Draft, unmerged. Head `a4aad98c3c9cc4e7c404819bd8c9913645191620`. Runs #900, #902 and #905 are QUEUED; #905 is the newest and matches this head. It is not validated yet.
- PR #177 and #186 branches both contain the complete 40-character setup-node v6.5.0 pin. A previously truncated 39-character SHA was repaired; the setup-node action resolution problem observed in earlier failed run logs is now source-corrected. Exact-head CI has not passed, so do not claim the fix is validated.
- Desktop Commander device `DESKTOP-J8LKF5J` remains OFFLINE (last seen approximately 12 hours before this checkpoint). Every job in latest visible runs #910 and #905 remains QUEUED. Do not dispatch more full workflows or create extra listener processes while the owner runner is offline.

### Latest Authority findings and hardening already pushed to branches
Read-only metadata inspection of Supabase project `witness-authority` confirmed that live project default ACLs from owner role `postgres` in schema `public` grant broad TABLE privileges (including TRUNCATE and PostgreSQL 17 MAINTAIN) and sequence privileges to `anon` and `authenticated`. It also showed schema-specific default FUNCTION EXECUTE grants to Data API roles. No existing functions in `public` were found; the new-function default is future-risk prevention rather than an assertion of a currently exposed function.

The migration 005 on PR #177/#186 now:
- Requires all five Authority/Billing tables (from migrations 001–004) to exist, share the verified owner, and requires migration execution by that exact owner before any lockdown changes.
- Fails closed on unsafe global TABLE/SEQUENCE defaults granted to PUBLIC/anon/authenticated and unsafe global FUNCTION EXECUTE grants to anon/authenticated, because an IN SCHEMA revoke cannot undo a global default grant.
- Revokes per-schema public TABLE/SEQUENCE default privileges and FUNCTION EXECUTE defaults to anon/authenticated for the Authority owner; overrides the global built-in PUBLIC EXECUTE default for functions created by that owner. That last global function-default change affects future functions created by the owner in any schema and must be reviewed explicitly.
- Enables RLS on the five private tables and revokes current PUBLIC/anon/authenticated table grants and current PUBLIC/anon/authenticated grants on their owned sequences.

Integration coverage on both branches seeds broad ACLs, applies the guard, checks all table privileges (including PostgreSQL 17 MAINTAIN), checks sequence privileges, creates future table/sequence/function probes after lockdown, and tests rejection of unsafe global default grants. Runtime posture inspection and PR #190's preflight summaries include default table/sequence/function privilege state. Source edits were validated by static content checks only; no local test runner was available while the owner device was offline, and CI has not verified them.

### Failure interpretation and release decisions
- Run #890 failed in job setup because the setup-node commit pin was malformed, before the affected tests started. This is not an RLS test failure. The pin is now corrected in source.
- Runs #890, #891, #892, #894, #895 and earlier PR177 snapshots are not evidence for the latest PR heads. Treat only a green completed run whose SHA exactly equals the current PR head as final validation.
- Vercel deployment quota failures must be tracked separately from GitHub Actions and must not be “fixed” by changing application code or changing plan without an explicit business decision.
- Production database remains unchanged: live Authority tables still have RLS disabled and broad Data API grants; migrations 003/004 are absent in live migration history. No production migration, grant/default ACL/RLS/role change was applied.
- No PR has been merged. No live billing, live activation, or sales enablement is authorized. Customer-level value/ROI remains `NOT_CLAIMED`.

### Next actions — resume from here, do not start over
1. Check if `DESKTOP-J8LKF5J` is back online; inspect the already-installed runner process before any restart to avoid duplicate listeners.
2. Observe existing Run #910 (PR #177) and #905 (PR #190). For PR #186, determine why a current-head workflow was not created and arrange one validation run only when runner/queue is available. Do not call older queued runs current-head proof.
3. When jobs actually execute, inspect the complete logs and fix source/test failures on their respective PR branches. Ensure PR #177 base/PR #186/PR #190 ancestry is still coherent before merge review.
4. Do not apply migration 005 to production while current-head CI is unverified. Before rollout, verify owner/executor, schema lineage/migrations 001–004, runtime and service-role paths, the broader global function-default scope, and rollback/runbook evidence.
5. Recheck Terms/Privacy/Refund live-site alignment and Vercel commercial entitlement only after CI and security rollout decisions are evidence-backed.

No production state, live payments, PR merge, or Run #17 proof was changed during this continuation.


## 22. FUTURE PHASE — FULL-APPLICATION COVERAGE / CUSTOMER VALUE PROOF

This phase is explicitly deferred until the current Authority/RLS/default-ACL/payment release gates are resolved. Do not begin this phase during the current CI recovery.

Goal: do not stop at a shallow route sample or represent partial exploration as 100% application coverage. WITNESS should inventory all observable application surfaces and clearly report what was covered, skipped, unreachable, unsupported, or inconclusive, with evidence for each boundary.

Required future work:
1. Build a complete discoverable surface inventory from repository source, router/framework config, navigation links, API/OpenAPI manifests, server routes, auth/role definitions, background/event-driven entrypoints, and observed runtime responses. Deduplicate aliases while preserving provenance and source locations.
2. Build a coverage denominator from the inventory, not merely the routes that safe exploration happened to discover. Report coverage separately for routes/pages, user-visible actions, API operations, personas/roles, state transitions, and configured critical workflows.
3. Use safe, authorized, bounded exploration. For every inventoried surface, track explored, blocked by auth/anti-bot, inaccessible, unsafe-to-execute, unsupported, failed, and not-observed states. Never execute destructive/financial/messaging actions without explicit authorization and isolated fixtures. Do not call a skipped/blocked surface “tested”.
4. Generate a coverage-gap report with the exact missing surfaces and why they were not explored; let the owner choose prioritization when 100% execution is unsafe or impossible. The product must never claim universal coverage just because it traversed every discovered route.
5. Validate on Ahmed's substantial marketplace and a representative authorized corpus only after current security gates pass. Capture the app card, the critical workflows, the exact source SHA, signed evidence, independent repeatability, confirmed findings, remediation usefulness and customer-attested time/risk reduction.
6. Commercial gate: do not claim customer ROI/savings until the customer outcome and inputs are independently substantiated. Preserve `NOT_CLAIMED` until then.

Acceptance criteria: complete and explainable inventory; coverage denominator grounded in evidence; explicit skipped/unknown reasons; stable findings across independent runs within declared variance; actionable reproduced customer-level issue; no unsafe action execution; customer-confirmed practical benefit before ROI/sales claims.

Current priority remains unchanged: finish exact-head validation on the Authority/RLS/default-ACL and billing preflight PRs, inspect failed/cancelled CI accurately, review migration ownership/default-ACL blast radius, and keep production database and live billing unchanged until approved. No current work should restart Juice Shop or begin marketplace-wide coverage prematurely.


## 23. RUNNER RECOVERY SNAPSHOT — JOB RESULTS AND CURRENT-HEAD VALIDATION (2026-10-09)

### What the owner laptop showed
The owner shared a screenshot after restarting the existing runner process. It visibly showed `Connected to GitHub`, `Listening for Jobs`, and jobs being assigned. The screenshot then showed:
- `authority-postgres-integration`: Succeeded
- `authority-rls-integration`: Succeeded
- `billing-postgres-integration`: running at the instant of capture

Subsequent GitHub API/job-log refresh for Run #893 (`37959387684`, SHA `aa03da218dd6dbb169be7c81cdc9bcd7404f55c0`) confirms the authority PostgreSQL, authority RLS, billing PostgreSQL, lease orchestration, compatibility matrix, browser smoke and commercial E2E jobs all ended SUCCESS. `onboarding-preflight` also ended SUCCESS. However, `test-and-package` ended FAILURE because its `Unit tests` step was cancelled after a runner shutdown signal. Its logs show the runner shutdown at 17:21:39Z and cancellation at 17:21:51Z; no failing assertion was recorded before shutdown in the retrieved log tail. Therefore Run #893 is a failed workflow due to interrupted unit tests, not a clean full-CI pass.

### Latest-head limitation
At the next live API refresh, Run #910 (`37963232185`, SHA `8be60f94614d587be35d5254de22fa2726fa2bcd`) remained QUEUED with all nine jobs queued; GitHub returned zero `in_progress` runs even though the owner screenshot showed the listener reconnecting and handling jobs. Preserve this discrepancy: the runner connection did recover, but the current-head CI pass for the latest Authority changes is not yet proven. Do not report full CI green from the screenshot alone.

Next action: keep the runner window open and avoid more dispatches. Let existing work proceed; refresh Run #910 and the most recent jobs, inspect current-head SHAs against the open PRs, and only treat a completed green run on the exact current SHA as validation. The existing Runner.Listener process and WSL runner installation remain in place; do not delete/re-register the runner or create a second listener.

The full-application coverage/customer value phase is now explicitly documented in Section 22 and is deferred until Authority/RLS/default-ACL and payment preflight release gates are closed. It must eventually inventory routes, API operations, actions, roles/personas, transitions and workflow surfaces; show exact skipped/unknown reasons; and substantiate customer value. Do not start it during the present CI recovery.


## 24. LATEST CI REFRESH — WEB RUNTIME CERTIFICATION FAILURE (2026-10-09)

### Run #900 final outcome — genuine test failure, older SHA
Run #900 / `37961111966` completed FAILURE at SHA `e75b3deda02140276e72e48b25b593269dd332a1`. This is older than current PR #190 head `a4aad98c3c9cc4e7c404819bd8c9913645191620`; it is not exact-current-head validation.

Eight jobs completed SUCCESS: commercial-e2e-gate, onboarding-preflight, billing-postgres-integration, authority-postgres-integration, browser-smoke, authority-rls-integration, lease-orchestration-postgres-integration, compatibility-matrix. Only test-and-package failed.

Exact failing assertion:
- Test: `tests/web-runtime-cert.test.js`
- Child script: `scripts/run-web-runtime-cert.mjs`
- Check values: pagesObserved=true, websocketObserved=true, serviceWorkerObserved=true, serviceWorkerRegistrations=true, noWebSocketSecret=true, noServiceWorkerSecret=true, noConfirmedFindings=false.
- Therefore the controlled fixture scan observed one or more confirmed findings. The script throws before saving `runs/web-runtime-cert/result.json` and does not print the finding details. The retrieved run artifacts do not include this result report. We do not yet know whether the cause is a true fixture finding or a scanner/fixture defect.
- Do NOT relax the no-confirmed-findings gate and do NOT call this a false positive without evidence. On the next relevant code fix/CI cycle, first add a bounded, sanitized failure diagnostic (finding code/severity, safe page path, safe evidence keys) and persist a failure report without secrets, then fix the underlying issue. Re-run only after avoiding further CI queue saturation.

### Current queue snapshot
At last check: zero Actions runs were `in_progress`; 16 workflow runs were `queued`. Run #910 / `37963232185` remains queued on PR #177 SHA `8be60f94614d587be35d5254de22fa2726fa2bcd`. Run #905 / `37961843757` remains queued on PR #190 SHA `a4aad98c3c9cc4e7c404819bd8c9913645191620`. PR #186 latest head `39912252075e3efc2848315f320145cf7ecfe797` still has no current-head workflow associated. Do not treat older runs #890/#891/#892/#893/#900 or queued runs for other SHAs as current-head validation.

Keep the runner window open when it is listening. Do not dispatch additional full CI runs, do not rerun Juice Shop Run #17, do not merge security PRs, and do not alter the live Authority database or activate billing. Full-application coverage planning remains deferred in Section 22 until current security/payment release gates are closed.


## 25. READ-ONLY SECURITY REVIEW AND CI ATTRIBUTION (2026-10-09)

### Run #900 attribution refined
- Re-fetched the Run #900 test-and-package log. It reports 506 tests passed, 1 failed, 0 cancelled. The only failing test is `tests/web-runtime-cert.test.js`; the exact false check remains `noConfirmedFindings=false`. Its child script `scripts/run-web-runtime-cert.mjs` throws before writing `runs/web-runtime-cert/result.json`, so finding details are unavailable in the failed job record.
- This test failure is outside the file set changed by PR #190 (which changes `scripts/post-launch-preflight.mjs`, `services/billing/authority-preflight.js`, `tests/authority-preflight.test.js`, and the Authority RLS integration test). Do not attribute the failure to PR #190's specific patch without further evidence.
- The older successful Run #37948479614 had 416 tests, not 507. At that SHA (`ae4cbf0cc8723604c9773f7375360b7a4d424aa0`), the web-runtime certification test/script/fixture paths did not exist. Therefore that older green run does not demonstrate this new test is stable. The result is neither proven flaky nor proven a product defect yet.
- Before the next relevant test execution, add bounded failure diagnostics that print only finding code/severity/title, a sanitized origin+path (no query/hash), and evidence-key names; also save a failure report before exiting. Never print raw evidence or secret-bearing payloads. Keep `noConfirmedFindings` strict until the source finding is understood.

### PR #186 posture-gate review note
- Read the current `services/license-authority/db-posture.js` and migration 005 on the latest PR #186 branch. The gate checks role identity, protected table/RLS/grants, related sequences and default ACLs, including whether the global function EXECUTE default has been overridden.
- The current runtime gate does not independently inventory effective EXECUTE permissions or SECURITY DEFINER status for already-existing functions in `public`. Migration 005 hardens defaults for future functions but does not revoke existing function ACLs.
- The prior read-only production catalog audit found zero functions in `public` at the time of that audit. This is not evidence of an exposed function now; it is a guard coverage gap if functions are added later or carry explicit grants. A top-level review comment was added to PR #186 (comment ID `6086231921`) asking for a fail-closed existing-function ACL/SECURITY DEFINER check or an independently evidenced rollout precondition. No code change was made during this review.
- Migration 005 still has a deliberate broad scope: the global default ACL override affects future functions created by the selected owner role across schemas. That scope and required application/RPC compatibility must be reviewed before rollout. Do not execute migration 005 against production based on CI alone.

### Latest queue/PR snapshot after review
- Latest GitHub API refresh: `queued=16`, `in_progress=0`. The queue did not move during this review.
- PR #177 is still OPEN/Draft/unmerged at `8be60f94614d587be35d5254de22fa2726fa2bcd`; Run #910 (`37963232185`) on that exact SHA remains QUEUED. Numerous other queued PR #177 runs refer to older SHAs and must not be called current-head evidence.
- PR #186 is still OPEN/Draft/unmerged at `39912252075e3efc2848315f320145cf7ecfe797`; there is still no workflow run associated with that exact head SHA. Runs #895 and prior snapshots are stale.
- PR #190 is still OPEN/Draft/unmerged at `a4aad98c3c9cc4e7c404819bd8c9913645191620`; Run #905 (`37961843757`) on that exact SHA remains QUEUED.
- No new CI workflow was dispatched, no PR was merged, no production DB state was altered, no live billing was activated, and Juice Shop Run #17 was not repeated.

### Next actions, in order
1. Keep the runner listener stable; do not launch a second listener or re-register it.
2. Let the existing queue drain. Before making additional commits that trigger CI, address stale-run accumulation (a per-PR concurrency policy or controlled cancellation of superseded queued runs) so each commit does not add another full nine-job workflow. Do not count an older queued run as current-head proof.
3. When queue capacity is available, instrument the web-runtime certification failure safely and fix the actual finding/test-or-fixture defect; do not relax the assertion.
4. Complete review/guard coverage for existing callable functions and SECURITY DEFINER routines, or preserve an explicit independently evidenced prerequisite that none exist and remain unexposed.
5. Obtain successful full CI on exact current heads for PRs #177, #186 and #190; for PR #186, first resolve why no current-head workflow exists. Then re-audit PR ancestry and rollout/rollback controls. Only after those gates are proven should website/commercial launch alignment resume.

Production remains frozen for RLS/grants/default ACL/schema changes. Do not merge these draft PRs, enable live billing, claim customer ROI, or begin the deferred marketplace-wide coverage phase while the security/CI gates remain open.


## 26. STACKED-PR ANCESTRY CHECK — BLOCKER BEFORE MERGE REVIEW (2026-10-09)

### Direct GitHub API comparison — do not infer ancestry from PR labels
The stack is not currently coherent at the latest parent heads:

- PR #177 remains based on `fix/audit-authority-schema-lineage-2026-10-07` at `ac03911386e99bb9116e0f9f3b2435ba3af4110c`, with current head `8be60f94614d587be35d5254de22fa2726fa2bcd`.
- PR #186 base branch is PR #177's branch, but the merge base between the current #177 head and #186 head is still `4db6e926bffcbe4b1ffd33dfce057510d090656a`. Comparing current #177 head to #186 head reports `diverged`, 46 commits ahead / 15 behind; GitHub PR metadata reports `mergeable=false`, `mergeable_state=dirty`.
- PR #190 base branch is PR #186's branch, but the merge base between current #186 head and #190 head is still `84bbe37a0c7acdd6c662cc873446c622561d7b62`. Comparing current #186 head to #190 head reports `diverged`, 10 commits ahead / 32 behind. GitHub currently reports `mergeable=true`, `mergeable_state=unstable`, but this child branch is not synchronized with its intended parent head.
- PR #186's diff against current #177 overlaps `.github/workflows/ci.yml`, `services/license-authority/migrations/005_authority_api_lockdown.sql`, and `tests/postgres-authority-rls.integration.mjs`. This explains the dirty/conflict state and means the stack must not be repaired by a blind branch update or by changing PR base branches.

Top-level stack-integrity comments were added:
- PR #186 comment ID `6086274445`
- PR #190 comment ID `6086275523`

No branch history was rewritten, no source branch was updated, no PR was merged, and no CI was dispatched in response to this finding. This was intentional: conflict resolution must preserve the newer RLS migration and integration-test assertions and then be checked in full.

### Required stack repair sequence
1. Treat PR #177 as the parent checkpoint. Keep its current head SHA fixed while reviewing its exact-head CI.
2. Once queue capacity allows, synchronize PR #186 with the latest #177 head. Explicitly resolve overlaps in migration 005, the RLS integration test and CI configuration; review the whole PR diff to ensure neither parent's security checks nor child's runtime posture checks are lost.
3. Run the full CI on the resulting #186 head and verify the resulting comparison is no longer behind #177.
4. Then synchronize PR #190 with the resulting #186 head, reconcile its RLS integration-test overlap, and inspect the full diff. Only then obtain exact-head CI for #190.
5. The current Runs #910/#905 and any older #186 runs are not validation of a future synchronized stack. Do not merge any of these draft PRs until the parent-child ancestry, conflicts, current-head CI, rollout requirements, and rollback evidence are all independently verified.

Latest refresh still showed 16 queued workflows and 0 in progress. The Desktop Commander device `DESKTOP-J8LKF5J` remains Offline (last seen approximately 13 hours earlier); this is separate from the user's screenshot showing the GitHub Actions runner listener connected in WSL. Do not infer the GitHub runner process is stopped solely from the Desktop Commander device status, and do not register a duplicate runner.


## 27. OWNER SCREENSHOT — RUNNER IS ACCEPTING JOBS; DO NOT ASK FOR A RESTART (2026-10-09)

The owner shared a console photo showing the existing GitHub Actions runner log around 17:26–17:38 UTC. It records multiple jobs being assigned and completed. Most shown jobs succeeded, including onboarding-preflight, compatibility-matrix, browser-smoke, lease-orchestration-postgres-integration, and commercial-e2e-gate. The displayed failures include `authority-rls-integration` around 17:36:42 and `test-and-package` around 17:37:29. At 17:38:10 the runner output says `Running job: test-and-package` again.

Interpretation:
- The screenshot is direct evidence the GitHub Actions runner listener was responsive and accepting work at the screenshot time. It is not evidence of a stopped listener.
- The subsequent `test-and-package` line indicates a new job dispatch/attempt was starting; do not tell the owner to press Ctrl+C, relaunch `run.sh`, or register a second GitHub runner.
- Desktop Commander Remote reporting its separate Windows device as Offline does not mean the WSL GitHub Actions runner is offline. The previous request to start Desktop Commander was an unnecessary diversion for GitHub Actions processing; don't repeat it as a prerequisite for continuing repository work.
- A later GitHub API snapshot still returned 16 queued and 0 in-progress workflows, inconsistent with the runner-console event. Treat this as an unresolved UI/API/queue-state discrepancy and do not claim the new test-and-package attempt passed until a workflow run and exact job logs confirm terminal status.

Owner is exhausted and asked us to continue. Do not require manual laptop steps unless there is a concrete blocker that cannot be worked around with the connected GitHub tools. Continue read-only evidence collection; avoid adding another CI-triggering commit before understanding the old queued backlog. Release PR stack remains unsynchronized: #186 behind #177 by 15 commits and dirty; #190 behind #186 by 32 commits. No merges or production writes.


## 28. IDENTIFIED ACTIVE JOB — RUN #902 STALLED IN UNIT TESTS (2026-10-09 18:03 UTC)

A fresh direct GitHub API read resolved the previous status discrepancy:

- Run #902: `37961353336`, link https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37961353336
- Head branch: `fix/post-launch-preflight-authority-posture-2026-10-08`
- Head SHA: `af95fe6a9d1e82fd8e813d5f82f45b649c7f7d38`, older than current PR #190 head `a4aad98c3c9cc4e7c404819bd8c9913645191620`.
- Job `test-and-package`, job ID `113924690730`, runner `DESKTOP-J8LKF5J`, started at `2026-10-09T17:38:10Z`.
- Direct API job steps show Set up job, Checkout, Setup Node, and Install dependencies succeeded; `Unit tests` remains `in_progress`; Package safety check and Runtime doctor are pending.
- At the 18:03 UTC API read, the job had been in progress for about 25 minutes. Its log endpoint returned BlobNotFound while the job remained active, so no test-level output is currently available. This is strong evidence of a stalled or unusually long unit-test step, not proof of the exact test causing it.
- The workflow run's top-level status still says `queued` while one job is `in_progress`; record this API inconsistency. The job-level API includes the runner identity and exact start time and is the better evidence for the active job.

Manual intervention needed because the connected GitHub toolset is read-only for run state and offers no cancel-workflow action: cancel stale Run #902 in GitHub Actions UI. This stops only the old workflow's jobs; it does not change repository code, runner registration, or production. Do not press Ctrl+C in the WSL listener and do not restart/re-register the runner.

After Run #902 is canceled, resume exact-head review; do not rerun this stale SHA. The open release stack remains unsynchronized (#186 dirty/behind #177; #190 behind #186), and the current heads still need current-head CI after synchronization. The queue otherwise remains saturated with stale workflows. No PR merged and no production mutation occurred.


## 29. RUN #902 CANCEL CONFIRMED; RUN #905 ACTIVE; HISTORICAL RLS FAILURE DIAGNOSED (2026-10-09 18:06 UTC)

### Owner action verified
- The owner canceled stale Run #902. GitHub confirms Run `37961353336` completed with conclusion `cancelled` at `2026-10-09T18:05:02Z`.
- The stale `test-and-package` job `113924690730` completed `cancelled` at 18:05:00Z. All eight other jobs in that old run were also cancelled while still queued.
- The total queue dropped from 16 to 15 workflow runs. Do not ask the owner to cancel Run #902 again.

### Current-head Run #905 is genuinely using the runner
- Run #905 / `37961843757` is for PR #190's current head SHA `a4aad98c3c9cc4e7c404819bd8c9913645191620`.
- Job `compatibility-matrix` / `113926359959` was reported `in_progress` on runner `DESKTOP-J8LKF5J`, started at `2026-10-09T18:05:05Z`. Its steps through Chromium installation had succeeded; `Run measured compatibility matrix` was in progress, with evidence print/upload pending.
- Run metadata still reported top-level status `queued`; the job-level endpoint is more granular. This is an API status discrepancy, not grounds to restart the runner.
- Other jobs in Run #905 remain queued. Let the current job finish. Do not queue another workflow or cancel #905 while it is productively running.

### Run #896 RLS failure pinpointed to older SHA
- The visible `authority-rls-integration` failure at 17:36 came from Run #896 / `37959708711`, on old PR #177 SHA `431cca4b55bda1c3690c4ee7eb022cedee4ff428`.
- Exact failing assertion from its log: `witness_license_authority_audit_audit_id_seq: anon must not retain sequence SELECT`, in `tests/postgres-authority-rls.integration.mjs:133`. This is a genuine security test failure on that historical SHA, not the runner-cancelled failure class.
- GitHub compare old SHA → current PR #177 head `8be60f94614d587be35d5254de22fa2726fa2bcd` reports `ahead`, 13 commits ahead and 0 behind, with substantive updates to migration 005 and the RLS integration test. The current files explicitly revoke sequence grants and test existing/future sequence privileges. This suggests the old assertion may be addressed, but only Run #910 on exact current #177 head can prove the fix.
- A PR #177 comment documenting exact failure and stale/current SHA distinction was added (comment ID `6086542906`).

### Current-head evidence snapshot
- PR #177 current head `8be60f94614d587be35d5254de22fa2726fa2bcd`: Run #910 / `37963232185` still queued.
- PR #186 current head `39912252075e3efc2848315f320145cf7ecfe797`: no associated current-head run found. The branch is still dirty and behind #177 by 15 commits, with overlapping migration/test/CI files.
- PR #190 current head `a4aad98c3c9cc4e7c404819bd8c9913645191620`: Run #905 / `37961843757` has begun a job as stated above; its overall result is not yet available.
- Run #900 still failed the independent Web Runtime certification assertion (`noConfirmedFindings=false`) on older SHA `e75b3deda02140276e72e48b25b593269dd332a1`. Do not conflate it with Run #896's sequence privilege failure.
- No merge, production database mutation, live billing activation, or Juice Shop repeat occurred.

### Immediate next actions
1. Let Run #905 compatibility-matrix finish and capture its result. Continue observing the job-level APIs rather than relying only on the parent run status field.
2. Check whether Run #910 starts on exact current PR #177 head and capture the RLS integration outcome. If it passes, record that as the current-head validation for the historical sequence failure, but not as a full PR #177 green unless all jobs pass.
3. Once the backlog allows, instrument the Web Runtime failure safely, synchronize PR #186 on the current #177 head while resolving migration/test/CI conflicts, and then synchronize PR #190 onto updated #186. No blind updates and no merging before exact-head CI.
4. Owner should not need further manual action unless a new real blocker appears. Never restart or re-register the currently responsive WSL runner due to the Desktop Commander device's independent Offline status.


## 29. POST-CANCELLATION PROGRESS — RUN #905 JOBS ADVANCING; STACK GAP CONFIRMED (2026-10-09)

### Run #902 cancellation confirmed
The owner cancelled Run #902. GitHub API now reports Run #902 (`37961353336`) as `completed/cancelled`, with its unit-test job and all pending jobs cancelled. The queued workflow count decreased from 16 to 15. No runner restart/re-registration was done.

### Exact-head PR #190 workflow progress
Run #905 (`37961843757`) is attached to the current PR #190 head SHA `a4aad98c3c9cc4e7c404819bd8c9913645191620`. GitHub's top-level run status inconsistently remains `queued`, but the per-job API proves real execution by runner `DESKTOP-J8LKF5J`:
- `compatibility-matrix`: SUCCESS (18:05:05–18:07:09 UTC)
- `lease-orchestration-postgres-integration`: SUCCESS (18:09:41–18:10:42 UTC)
- `billing-postgres-integration`: SUCCESS (18:10:45–18:11:34 UTC)
- `authority-rls-integration`: still QUEUED in the latest inspection; `test-and-package`, `authority-postgres-integration`, `onboarding-preflight`, `browser-smoke`, and `commercial-e2e-gate` were also QUEUED at that snapshot.
Do not label the workflow green until every required job ends successfully and top-level/current-head evidence is reconciled.

### RLS failure attribution and stale-branch confirmation
The older PR #177 run #896 (SHA `431cca4b55bda1c3690c4ee7eb022cedee4ff428`) failed its Authority RLS test with `witness_license_authority_audit_audit_id_seq: anon must not retain sequence SELECT`. Inspection of that exact old SHA confirms its migration 005 did not contain sequence-lockdown logic. The current PR #177 head `8be60f94614d587be35d5254de22fa2726fa2bcd` is 13 commits ahead, and its migration/test do include explicit sequence revocation and sequence assertions. Thus the Run #896 failure is real for the old SHA but is not a verdict on the latest #177 source; its latest-head Run #910 remains QUEUED.

However, PR #190's current source copy of migration 005 (blob `8d1435a47bff7e66f608f0bc8334cd67ac69de4e`) does **not** contain the sequence-lockdown loop. PR #190 is confirmed stale/diverged from current parent PR #186, which is itself dirty and behind current #177 by 15 commits. Therefore even a green Run #905 would validate only PR #190's present stale stack, not the intended complete latest security stack.

### Next actions
1. Let Run #905 advance without restarting or dispatching anything else; refresh per-job status/logs, particularly its queued RLS integration job.
2. Preserve exact current-head CI requirements. Current queue after Run #902 cancellation: 15 queued, 0 top-level in_progress, despite Run #905's individual jobs having executed. Do not infer all queued runs are inert.
3. After current runs finish, synchronize PR #186 onto #177 head with explicit conflict resolution, then PR #190 onto the resulting #186 head. The conflict overlaps migration 005 and the RLS integration test; a blind update is prohibited.
4. Re-run/validate exact final heads once queue pressure is controlled. Keep migration 005 unapplied in production, keep live billing blocked, and do not merge draft PRs yet.

The owner is exhausted and asked to avoid restarting completed work. No further owner-side action is needed at this moment; do not request Desktop Commander availability just to monitor GitHub Actions.

 
## 31. FINAL REFRESH AFTER OWNER'S MASS CANCELLATION (2026-10-09 ~21:30 CAIRO)

### What remains in CI
Direct GitHub API reports only two top-level queued workflows and zero top-level in-progress workflows, but job-level status reveals the top-level status can lag actual execution.

- **Run #910 — stale; cancel:** https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37963232185
  - SHA: `8be60f94614d587be35d5254de22fa2726fa2bcd`, older PR #177 head before the migration delimiter fix.
  - Latest per-job state: authority-postgres integration SUCCESS; browser smoke SUCCESS; compatibility matrix SUCCESS; commercial E2E SUCCESS; `authority-rls-integration` FAILURE; `test-and-package` FAILURE; onboarding-preflight IN_PROGRESS; billing and lease integration jobs QUEUED.
  - RLS log confirms PostgreSQL `syntax error at or near DECLARE` because this old SHA still has `$;` instead of `$$;` at the first DO-block terminator. Unit-test job reports 494 tests, 493 pass, 1 fail — Web Runtime certification still reports `noConfirmedFindings=false`.
  - Cancel this run even though the top-level workflow says queued. It is stale and already has failures; it should not consume the runner ahead of the corrected SHA.
- **Run #911 — preserve; corrected PR #177 head:** https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37972877432
  - SHA `d576aa8713340fdd5bcb8415045a48146301a340`. All nine job entries were QUEUED at the latest poll. This is the exact-head CI required to validate the migration delimiter repair.
- **Run #905 — finished FAILURE:** https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37961843757. Seven jobs succeeded; `authority-rls-integration` failed due to the malformed delimiter in the pre-fix stack version; `test-and-package` failed with 508 tests total, 506 pass and 2 fail: the global-function-default rejection assertion and the Web Runtime `noConfirmedFindings` gate.

### Verified defect and code change
- In the current PR #177 branch, `services/license-authority/migrations/005_authority_api_lockdown.sql` had its first PL/pgSQL block ending changed from `$;` to `$$;` in commit `d576aa8713340fdd5bcb8415045a48146301a340`. Current blob at last verification: `085dc5deb48922839dd51eb603370f5b88bd2768`.
- It still contains the intended least-privilege changes: fail-closed owner/schema/global ACL gates, RLS on five Authority/Billing tables, revocation of current table grants, dedicated revocation on owned identity sequences, removal of unsafe per-schema default grants and the reviewed global function EXECUTE default override.
- Run #911 is queued; do not claim the SQL delimiter fix is verified until its RLS integration succeeds on the exact SHA.

### Accurate interpretation of the global function-default unit-test failure
- The latest PR #186 test source uses `.some(item => item.includes('GLOBAL_FUNCTION_DEFAULT_NOT_OVERRIDDEN'))`; the earlier note claiming an incorrect exact-array `.includes()` predicate was wrong and is corrected above.
- A direct file read of PR #190 head `a4aad98c3c9cc4e7c404819bd8c9913645191620` found an older `services/license-authority/db-posture.js` without `inspectDefaultPrivileges` and an older test file without the new global-default test, whereas Run #905's CI log includes that test. The failing run therefore appears to have validated a PR merge/stack tree rather than just that raw head tree. This discrepancy reinforces that #190 must be synchronized with the correct #186 parent before using its test output to pin the exact source defect.
- Next action after stale Run #910 is cancelled and Run #911 validates: reconcile PR #186 with current #177, inspect final merged tree/diffs, then reconcile #190 and inspect its merge tree. Keep `AUTHORITY_DB_POSTURE_UNSAFE` fail-closed behavior. For Web Runtime, first add sanitized diagnostics and preserve `noConfirmedFindings`; do not suppress the finding.

### Payments, secrets/configuration, website and complete-product audit
- The original handoff's Sections 9–17 remain authoritative for payment lifecycle, exact config-variable names, secret-vault rules, Resend, legal/deployed website alignment, Vercel entitlement, pricing, outstanding issues, release gates and copy/paste starter instructions.
- Lemon Squeezy remains intended Merchant of Record but latest documented KYC/live status is incomplete/Test Mode; no real customer payment → authenticated webhook → Authority state → signed license → customer email round-trip is proven. Do not activate live billing, set `WITNESS_LIVE_ACTIVATION_CONFIRM`, or test with real money before all independent gates pass.
- Never put secrets, API keys, webhook secrets, database URLs, license private keys, grants or cookies in the handoff/chat/PR logs. Only config variable names and boolean presence/malformed/mode status belong in evidence.
- Recheck `.env.production.example`, `docs/live-billing-activation.md`, `docs/operational-launch-gates.md`, Resend sender proof, support mailbox, Vercel commercial plan, deployed Terms/Privacy/Refund pages and real provider status after security gates.
- Pricing remains Pro $499/month/repository; Enterprise Shield $1,499/month/repository; Protection Engine $999 one-time Enterprise-only add-on. Customer ROI remains `NOT_CLAIMED`.
- Do not rerun Juice Shop Run #17 (it is already successful and fully inspected); full marketplace/application-surface coverage remains deferred until Authority/RLS/payment/security gates are closed.

No PR merge, production schema/RLS/ACL write, live billing activation, or repeat of Juice Shop Run #17 occurred in this update. The documentation branch is a continuation record only, not release evidence.


## 32. LATEST STATUS AFTER RUN #910 FINISHED (2026-10-09 ~21:32 CAIRO)

Fresh API check supersedes the earlier Section 31 instruction to cancel Run #910:

- Top-level queue: **1 queued, 0 in progress**. Run #910 is now completed / failure on old SHA `8be60f94614d587be35d5254de22fa2726fa2bcd`; it is finished and requires no cancellation. Its completed job failures are described in Section 31.
- Run #911 remains the only queued workflow and must be preserved: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37972877432. It targets corrected PR #177 head `d576aa8713340fdd5bcb8415045a48146301a340`; all nine jobs were still queued at the latest job refresh. Do not dispatch another run.
- PR #177 is OPEN/Draft/unmerged at `d576aa8713340fdd5bcb8415045a48146301a340`. PR #186 remains OPEN/Draft/unmerged at `39912252075e3efc2848315f320145cf7ecfe797` and unmergeable/dirty. PR #190 remains OPEN/Draft/unmerged at `a4aad98c3c9cc4e7c404819bd8c9913645191620`.
- No additional manual action is required from the owner right now. Continue by monitoring Run #911 via per-job API, then perform explicit PR-stack reconciliation and accurate Web Runtime failure diagnosis. Never merge, alter production RLS/schema/ACLs, or activate live billing as part of this checkpoint.


## 33. RUN #911 CURRENT-HEAD RLS FAILURE DIAGNOSIS (2026-10-09 ~21:33 CAIRO)

Run #911 uses the exact corrected PR #177 SHA `d576aa8713340fdd5bcb8415045a48146301a340`. The migration delimiter issue is no longer the current failure: the first end-to-end RLS scenario now PASSes, showing that SQL parsing proceeded beyond the former DECLARE syntax error.

The remaining RLS integration test results are 1 PASS, 2 FAIL:
- `Authority lockdown refuses unsafe global table/sequence/function defaults` fails at `tests/postgres-authority-rls.integration.mjs:373` because role `anon` does not exist.
- `Authority lockdown fails closed on global function EXECUTE grants to Data API roles` fails at line 402 because role `authenticated` does not exist.
- Both are independent tests. The main RLS test creates anon/authenticated temporarily and drops them in its cleanup, but these following tests assume those roles exist without creating them. They then issue ALTER DEFAULT PRIVILEGES GRANT commands to missing roles. This is a test-fixture/setup defect; don't weaken migration security assertions or change fail-closed behavior.
- Likely safe fix for the next code pass: each standalone global-default integration test should create any missing roles needed for its probe, track only roles it created, revoke its test default privileges in finally, and drop only its own temporary roles after cleanup. Check exact code and role dependencies before implementing; avoid changes to production DB.

Current Run #911 job statuses at the latest read:
- authority-rls-integration: FAILURE (the two missing-role cases above)
- commercial-e2e-gate: SUCCESS
- browser-smoke: IN_PROGRESS on runner DESKTOP-J8LKF5J
- onboarding-preflight, test-and-package, authority-postgres-integration, compatibility-matrix, billing-postgres-integration and lease-orchestration-postgres-integration: QUEUED
Top-level workflow status may still say queued while individual jobs progress. Do not count this run as green.

Run #910 is completed/FAILURE on its stale SHA and needs no further action. Only one top-level queued workflow remained—Run #911. No PR is merged, no production database is changed, and live billing remains blocked.


## 34. Latest execution checkpoint (2026-10-09, about 21:34 Cairo)

Run #910 has finished with FAILURE on its old source revision; no more cancellation is needed. Keep Run #911: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37972877432. It is the current PR #177 source revision d576aa8713340fdd5bcb8415045a48146301a340.

In Run #911, the migration parsing problem no longer appears to be the RLS blocker. The main RLS scenario passes, but two isolated global-default tests fail because the test database lacks the roles anon and authenticated. The first RLS scenario creates then removes those roles; the following standalone tests grant privileges to them without creating them. Fix each test's temporary-role setup/cleanup; do not weaken the migration guard. At the latest poll, commercial E2E, browser smoke and onboarding-preflight succeeded; authority PostgreSQL integration was still running; test-and-package, compatibility matrix, billing and lease jobs were queued; RLS integration failed. Overall workflow status may lag individual jobs.

PR #177 remains open/draft at d576aa8713340fdd5bcb8415045a48146301a340. PR #186 remains open/draft and dirty at 39912252075e3efc2848315f320145cf7ecfe797. PR #190 remains open/draft at a4aad98c3c9cc4e7c404819bd8c9913645191620. Keep them unmerged until the stack is reconciled and exact-head CI is clean.

Payments, KYC/live billing, configuration and secret hygiene, Resend/email, legal and deployed-site alignment, Vercel entitlement, pricing, broad marketplace coverage and real-world value proof remain governed by the earlier Sections 9–17 and the existing security/release gates. No production mutation, live billing activation or Juice Shop rerun was made.


## 35. Latest Run #911 refresh (2026-10-09 ~21:36 Cairo)

Run #911 remains the only queued top-level workflow; GitHub's top-level status is stale because job-level execution continues. Latest job poll: authority-rls-integration FAILURE due the two missing-role test-fixture cases in Section 34; onboarding-preflight, browser-smoke, commercial-e2e-gate and authority-postgres-integration SUCCESS; test-and-package IN_PROGRESS; compatibility-matrix, billing-postgres-integration and lease-orchestration-postgres-integration QUEUED. Do not cancel or re-dispatch Run #911. Wait for current jobs to finish, capture exact test-and-package results, then fix the standalone test-role lifecycle on the current parent branch with least-change cleanup and rerun validation only when appropriate. No additional manual action is needed at this moment.


## 36. Current checkpoint after green Authority preflight stack and real-world evidence audit (2026-10-09)

This section supersedes earlier sections wherever their CI/PR states conflict. Preserve completed work; do not restart it.

### Authority / security stack — verified green
- PR #177 head `cb2b8b3d74ecb1221def72ff6891fc7ced50e2dd`: Run #915 SUCCESS, 9/9 jobs; `test-and-package` reported 496/496 tests.
- PR #186 head `ab10bc5c037945612bbf6d157106d663ed4ee67e`: Run #916 SUCCESS, 9/9 jobs; Authority RLS integration 4/4 passed. The merge tree preserved #186 DB posture checks while carrying safe role lifecycle fixes and SQL migration delimiter repair.
- Replacement PR #207 head `01cb6f5b8a510d3765fd39b5ea8ec804f773e676`: Run #917 SUCCESS, 9/9 jobs; `test-and-package` 510/510; Authority RLS 4/4. Link: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37984655580
- PR #207 remains OPEN/Draft/unmerged. PR #186 remains OPEN/Draft/unmerged. PR #190 was CLOSED AS SUPERSEDED, NOT MERGED; its implementation is preserved in #207.
- No production DB/schema/RLS/ACL mutation, no PR merge, no live checkout activation, and no real-money transaction occurred.

### Real-world proof — exact Run #17 artifact audited
- Workflow Run #17: https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37951243619
- Artifact ID `11626267600`, name `witness-real-world-juice-shop`, ZIP SHA-256 `a8dcc8e0cb00e8c2f756f58d6355a96270f27a6cd0586ad6e95c10957dc6e9f8`.
- Exact WITNESS source PR #179 head: `b93751eabf0c3002ec25bf0dadc36816900e1a60`; source SHA is independently bound by provenance. Target is pinned OWASP Juice Shop v20.2.0 commit `5658473cf8814459bf89000ce373b20ed0b4eb37` and image digest `sha256:7f7539921b046863f2fc48b84061f957e50b3aa4652ae0a62014a2fc25654d0b`.
- Artifact records a complete 20-entry manifest; provenance reports the signature, chain and evidence digest passed workflow verification. Two ordered guest critical-workflow steps PASS/EXPECTED; one cross-origin GitHub document redirect was blocked and recorded; 0 confirmed findings within observed scope.
- Coverage is deliberately narrow: 5 pages visited, 12 discovered routes, 3 unique routes explored of 51 repository route candidates (6.06%), one guest persona, 7 states, 89 inventoried actions, 2 safe actions executed.
- Explicit gaps: Business Truth checks = 0; counterfactual plan execution = NOT_RUN; no repeat linkage (`repeatOfRunId=null`); repeatability = NOT_MEASURED; customer value/ROI = NOT_CLAIMED. This is evidence that the controlled proof path works for one two-step guest workflow, not proof that all paid capabilities are customer-ready.
- Issue #91 and PR #206 now document this narrow scope. Draft PR #134’s corpus/evidence docs were refreshed to add Run #17 as a separate workflow entry; its CI Run #918 (ID `37986886478`) is QUEUED as of this checkpoint. Do not merge PR #134 or close Issue #91 until its CI is green and the required repeatability/registration follow-up is resolved.

### Production website / Vercel audit
- Read-only live fetch confirmed the public homepage and legal pages load: Terms, Privacy, Refund Policy. Public prices read Pro $499/month/repository, Enterprise Shield $1,499/month/repository, Protection Engine $999 one-time/Enterprise-only.
- Homepage publicly says “Waiting for public proof feed” and that checkout buttons only activate after verified live Lemon Squeezy URLs are connected. Therefore the public proof feed and live checkout are NOT verified ready.
- Vercel connector lists team `ahmedconccc-7063` on Hobby and a `witness-engine-sales` project record, but project/domain lookups return 404 and fetching the live domain through the deployment connection returns 403. The current connection could not establish production project/domain/deployment-SHA provenance; do not claim a source-to-live-deployment match. Correct Vercel team/project access must be resolved before final deployment/release attestation.
- Repository legal sources are at `site/terms.html`, `site/privacy.html`, and `site/refund-policy.html`. Do not use the obsolete path `site/refunds.html`. The historical `docs/launch-readiness-reference-2026-10-04.md` contains explicitly historical/stale pricing lines; do not treat it as current truth.

### Readiness for a user-owned system
- Candidate scanner has executed one bounded, authorized, isolated target proof successfully on the exact PR #179 source. A first customer-owned/staging pilot is now reasonable to prepare, but it is NOT yet an all-capabilities certification or commercial launch.
- Do not begin any scan of the user's system before collecting one application card: target origin/environment, explicit authorization and scope reference, one critical workflow, allowed personas, and forbidden actions. Start with read-only `witness target probe`, then a valid origin-scoped, time-limited authorization grant; all secrets/cookies/passwords stay outside chat and source control.
- Initial trial should be read/safe-exploration/reproduction only; no destructive action, checkout/payment action, production mutation, or fabricated authentication. Use staging or a local environment under the user's control when feasible. Once scope and authorization are confirmed, perform one bounded run, inspect signed evidence, then a distinct repeat run to measure repeatability. Customer value remains NOT_CLAIMED until the user confirms a concrete outcome.
- The Juice Shop Run #17 must NOT be rerun; it is complete and preserved. The repeatability requirement means a new distinct run linked to the previous run, only when the workflow supports explicit linkage and exact-head validation.

### Immediate next actions (keep work sessions short)
1. Check Run #918 on PR #134; fix only demonstrated documentation/CI issues. Do not rerun green #915/#916/#917.
2. Preserve the narrowed Run #17 evidence and explicit gaps in the corpus.
3. Complete source-to-production deployment mapping/access, public proof feed, and billing-provider gates before any sales claim or live checkout.
4. Prepare the bounded customer pilot intake; tell the owner when all prerequisites are in place and only then ask for the system's target origin/workflow/authorization. No user-system scan has been performed as of this checkpoint.

## 37. Latest corpus documentation validation and bounded user-pilot readiness (2026-10-09)

### Corpus docs PR and CI
- PR #134 head: `07c7444a07905dbe2769f268166a26d1dbee6286`, OPEN/Draft; main was not modified.
- Corpus JSON and evidence markdown now register controlled exact-PR Juice Shop Run #17 as a separate measured workflow from the older Apple Juice workflow.
- Run #918 (ID `37986886478`) exact-head CI has `test-and-package` SUCCESS (405/405 tests, Package safety check PASS, Runtime doctor PASS), `commercial-e2e-gate` SUCCESS, and `browser-smoke` IN_PROGRESS on `DESKTOP-J8LKF5J`; Lease, Compatibility, Billing, Onboarding and Authority PostgreSQL jobs remain queued at the latest read. Top-level workflow status can lag job-level execution. Preserve this run and wait; don't dispatch another docs validation run.

### Pilot readiness — distinguish scope
- Read-only live website fetch: homepage and Terms/Privacy/Refund pages resolve; list prices are consistent with source truth. Homepage says the public proof feed is still waiting and checkout activates only after verified live Lemon Squeezy URLs are connected.
- Vercel connector cannot currently resolve the WITNESS project/domain mapping: listing surfaced a `witness-engine-sales` record, but project/domain details returned 404 and live deployment fetch returned 403. Production source-to-deployment SHA remains UNKNOWN; resolve the proper Vercel team/project access before release attestation.
- Technical threshold reached for a **first bounded user-owned/staging pilot**, not for full paid-tier certification or live commercial launch. No scan of the user's system has been run.
- At pilot intake, first collect: the user-controlled staging/local target origin; explicit authorization and scope reference; exactly one critical workflow; allowed persona(s); and forbidden actions. Start with the read-only `witness target probe`, then use a valid origin-scoped, time-limited grant. Do not ask for/paste passwords, cookies, API keys, private keys or signing material into chat or source control. Start with read/safe-exploration/reproduction only.
- After authorization, run one bounded pass, review the signed evidence bundle/coverage/deviations, then conduct a separate repeat for repeatability. If the target is production, do not mutate it; prefer staging or an owner-controlled development environment. The owner must explicitly confirm target authorization before execution.
- Release boundary remains unchanged: public proof feed, live checkout URLs/provider settings/webhook/fulfillment and Vercel source-to-live deployment mapping are not verified. Customer value/ROI remains NOT_CLAIMED until the customer confirms a concrete outcome. No PR merge or live billing activation occurred in this checkpoint.


## 38. PRODUCT DIRECTION — GENERAL-PURPOSE ADAPTIVE WITNESS ENGINE (2026-10-09)

### Product invariant — targets are test subjects, not product-specific implementations

WITNESS is the reusable engine. OWASP Juice Shop is one controlled test target used to validate capabilities; it must not become the application's architectural template or receive special-case behavior in the core merely to improve one corpus score. Velora and future authorized targets are independent compatibility probes. Fix a defect in the reusable engine or an explicitly scoped adapter, then prove the correction against more than one relevant target where feasible.

The ambition is broad practical compatibility, not an unsupported promise to handle every system. Do not claim universal support, full coverage, or first-ever invention without reproducible evidence.

### Proposed architecture direction — audit existing seams before building new ones

1. **Target intake and authority boundary:** require an explicit, origin-scoped, time-limited grant and a written action policy. Discovery must distinguish allowed, forbidden, sensitive, and unsupported surfaces. No credentials are fabricated; no production mutation, payment, checkout, destructive action, or cross-origin navigation is permitted unless an independently reviewed scope explicitly allows it.
2. **Capability detection and adapter contract:** discover observable capabilities rather than assuming a framework from a label. Keep the engine's core independent from React/Vue/Next.js/Angular/etc. Where technology-specific knowledge is valuable, implement a small adapter behind a documented interface, with an explicit capability declaration, negative tests, and fallback behavior. An adapter may enrich discovery; it must not silently redefine core truth.
3. **Normalized behavior model:** map routes, screens, states, identities/personas, actions, requests/responses, visible outcomes, transitions, contracts and provenance into a common graph. Preserve source-specific evidence and uncertainty; normalization must not erase what was actually observed.
4. **Safe planning and execution:** select work by criticality, novelty, risk and authorization. Use bounded exploration, deterministic safety gates, resource limits, origin boundaries, and explicit stop conditions. AI may propose or rank candidate paths only inside these controls; it cannot invent authentication, grant permissions, turn hypotheses into findings, or bypass safety policy.
5. **Evidence and replay:** every important conclusion should link to the exact source/target revision, environment, persona, action sequence, observations, policy decisions and evidence digest. Separate observed, confirmed, review-required, blocked, unsupported and not-run. Report replayability and repeatability only when independently tested.
6. **Compatibility and quality gates:** maintain shared conformance tests and target-family fixtures for the engine/adapter contract. A new adapter or core behavior is not complete until positive, negative, safety-boundary, determinism and regression checks pass on its exact source revision.

This is an architectural direction to audit against existing code, not a claim that all six layers already exist or a mandate to rewrite the engine wholesale. Prefer the smallest change that improves generality, maintainability and proven behavior.

### Coverage truth — do not reduce quality to a single percentage

Every run/report should distinguish at least:
- discovered and classified routes/surfaces;
- candidate actions inventoried, actions safely attempted and actions completed;
- states and transitions observed;
- critical workflow steps passed, failed, blocked or not run;
- personas and authorization boundaries exercised;
- contract/business-truth checks actually executed;
- confirmed findings with proof and independent replay status;
- unsupported capabilities, exclusions, unknowns and environmental gaps.

Percentages must name their denominator and source. In particular, the Run #17 figure 3/51 (6.06%) measures explored URLs against a set of 51 candidate actions/URLs in that bounded Juice Shop run; it is not 6.06% of the entire application, and it must not be reported as such. Seek complete classification and deliberate coverage of a defined safe test scope, not a blanket 100% claim over every possible application state.

### Generalization benchmark — proposed test portfolio

Grow an explicitly authorized, version-pinned corpus in stages:
- controlled vulnerable/training application(s), with Juice Shop retained as a baseline and its successful Run #17 artifact preserved;
- an owner-controlled marketplace/application such as Velora, starting with guest browsing/catalog and one critical workflow on staging or local infrastructure;
- multiple distinct application families and implementation styles, chosen to cover browser SPAs, SSR/full-stack frameworks, API-only services, monorepos, distributed backends, event-driven behavior, WebSocket/Service Worker behavior and different authentication contracts where the environment permits.

Do not infer support for OIDC/SAML, WebRTC, cross-origin runtime, queues or other capabilities from the presence of a framework or a green generic CI suite. Each family needs a pinned app/version, application card, critical workflow, authorized scope, expected outcomes and evidence. Start with the existing 8–12 application corpus goal, then expand toward 20+ when execution capacity and target diversity allow. Keep untested and inaccessible families explicitly marked as such.

### Sequenced roadmap — additive to, not a replacement for, the release backlog

**Track A — finish the existing security/release continuation first.** Preserve verified green Run #917 (9/9 jobs, 510/510 unit tests, RLS 4/4) and its exact SHA. PR #207 remains OPEN/Draft/unmerged pending the final repository, production/source deployment, legal/site, provider, email/configuration and release-evidence audit. Keep the other open security/Authority work and all unresolved handoff actions active. Do not merge merely to start product expansion, and do not modify production DB or activate live billing.

**Track B — engine-generalization audit.** Inventory current scanner stages, adapters, selectors, runtime capabilities, configuration, evidence schema, tests and known framework assumptions. Tag each behavior as core, adapter-specific, target fixture, or undocumented assumption. Build a support/gap matrix before proposing refactors. Do not duplicate an existing capability or redo completed fixes.

**Track C — improve bounded Juice Shop coverage incrementally.** Preserve Run #17 and its artifact; never rerun it as a substitute for new proof. Define safe route/action batches and a critical-workflow list. Expand only when the runner is available, the pinned target is isolated, the origin and action policy are enforced, and each batch emits usable evidence. Record blocked/sensitive actions as blocked rather than forcing execution to reach a percentage.

**Track D — prove commercial capabilities separately.** Use named, reproducible scenarios for Pro investigation value; Enterprise causality, independent replay, behavioral archaeology, multi-persona collision and governance evidence; and the Enterprise-only Protection Engine add-on. Distinguish the existence of a CLI surface from end-to-end demonstrated behavior. Customer ROI remains NOT_CLAIMED until a real customer-level outcome is confirmed.

**Track E — cross-target conformance and reliability.** Run new core/adapter changes against more than one target wherever practical; add negative cases, repeatability checks, controlled fault injection and regression tests. Measure false positives, false negatives where ground truth exists, flaky behavior, unsupported-capability accuracy, execution cost and safe-abort correctness. Fix the common engine once where possible instead of accumulating target-specific patches.

**Track F — expand corpus, then reassess launch.** Grow the corpus from 8–12 toward 20+ diverse apps; retain an application card and a critical workflow for each. Revisit tier claims, documentation and pricing evidence only after direct demonstrations. Compatibility breadth does not replace payment/security/legal/deployment launch gates.

### Current blockers and evidence hygiene carried forward

- Latest source-backed Authority/preflight exact-head evidence remains Run #917 SUCCESS; no PR merge is implied.
- Juice Shop Run #17 is preserved and limited to its recorded scope; corpus registration PR #134 and its CI/status must be refreshed before treating those documentation changes as complete.
- No actual WITNESS scan of Velora has yet been executed. Prior read-only homepage extraction is not a WITNESS scan. The self-hosted runner was last reported OFFLINE, and TinyFish browser automation could not start due to negative wallet balance. No paid top-up is required as a prerequisite for the architecture work; do not retry the metered browser run without funds and explicit operational choice.
- Keep the website/Vercel deployment SHA mapping, public proof feed, live Lemon Squeezy checkout configuration/KYC, webhook-to-fulfillment lifecycle, Resend delivery/support mailbox, legal-page deployment alignment, secret/configuration audit and final release gate in the unresolved checklist until each has direct evidence.
- Never ask for or commit credentials, cookies, private keys, raw secret values or full sensitive environment dumps. Do not claim compatibility or release readiness from documentation alone.

**Continuation rule:** continue from this handoff and its current GitHub states. Keep completed green evidence intact; preserve every unresolved item until verified closed. Treat the general-purpose compatibility roadmap as a parallel product track that begins with a source/test audit, not as permission to postpone the release backlog indefinitely or to rewrite unrelated areas.


## 39. ADAPTIVE ENGINE BET — GENERALIZATION WITH EVIDENCE (2026-10-09)

### Owner intent

The product goal is not to customize WITNESS to Juice Shop. Juice Shop is one benchmark target. The reusable engine should infer application structure from observed signals, formulate and prioritize hypotheses, explore only within an explicit action policy, verify outcomes against direct evidence, and reuse proven knowledge without needing target-specific core-code edits for every new application.

The north star is **broad, evidence-grounded adaptation**, not a literal guarantee of compatibility with every conceivable software system. Claims should be calibrated to exposed interfaces, permissions, target family and measured results. This clarification extends Section 38; it does not replace or reorder the open security/release backlog.

### Adaptation model to validate

- **Stable core, adaptive control loop:** Keep evidence schemas, policy enforcement, execution, provenance and verification deterministic and reviewable. Use AI/heuristics to propose hypotheses, interpret context and choose among permitted strategies; do not let model output alone confirm a finding.
- **Observe → hypothesize → plan → execute safely → verify → remember:** Each cycle must use new observations to update the behavioral model and select the next useful action. A failed or uninformative action should update strategy rather than trigger blind repeated clicks.
- **Capability discovery, not framework guessing:** Infer which interfaces and evidence sources are available (browser UI, source repository, API contract, authorized runtime/network observations, test fixtures). Do not assume support merely from framework names. Use an adapter only where the generic contract genuinely needs technology-specific interpretation.
- **Evidence-scoped memory:** Reuse prior strategy/selector/route/contract lessons with target, version and confidence provenance. Expire or revalidate brittle observations. Learning must not silently turn one app's behavior into a universal rule.
- **Safety is invariant:** Adaptation may choose among authorized actions but may not grant itself new authorization, invent credentials, cross origin boundaries, submit purchases, mutate production state, or relax evidence gates.
- **Generalization is measured:** Prefer the same WITNESS core and core conformance harness across multiple target families. A change is stronger when it fixes the reusable engine and improves multiple targets, not only one benchmark.

### Differentiation and prior-art rule

Initial public research shows the broad category is active: for example, the public Agentic Test Explorer repository describes product-agnostic browser exploration, persona agents, cross-session memory, self-healing, and reproducible Playwright output; published research also explores LLM-based testing combined with behavior models and feedback. These findings are preliminary, not an exhaustive competitive or patent search.

Therefore do not market "AI that tests any application", "adaptive testing", "memory", or "self-healing" alone as an original WITNESS invention. Treat existing approaches as prior art and conduct an evidence-based competitive teardown before asserting differentiation. The WITNESS differentiation hypothesis to test is the integrated combination of behavioral truth/graph, evidence-backed causal diagnosis, counterfactual analysis, reachable-invalid-state detection, behavioral archaeology, multi-persona collision, independent replay and verifiable release governance under explicit safety boundaries. Each claimed difference must be checked against real competitors and demonstrated on pinned scenarios; do not assume it is unique merely because it exists in WITNESS.

### First implementation gate — audit before building

1. Audit the current repository for already implemented observation, planning, safe exploration, behavior graph, memory, evidence verification, adapters/capability probes and regression controls. Map existing modules and tests; do not recreate completed work or start a wholesale rewrite.
2. Identify concrete target-specific assumptions and distinguish core behavior, target fixture/configuration, adapter logic and undocumented assumptions.
3. Define a reusable generalization benchmark using at least three materially different authorized targets/families when execution capacity allows. Start with Juice Shop and the owner-controlled Velora application (prefer staging/local scope for live probing) plus a third suitably distinct fixture/target.
4. Freeze an explicit critical workflow and action policy per target. Compare detection/classification quality, critical-step outcomes, repeatability, unsupported capability calibration, false positives where ground truth is available, safe-abort behavior, coverage with denominators, and cost/latency.
5. Test whether the same core can succeed through target-origin/workflow configuration alone. Record every required target-specific patch, then reduce such patches only where direct evidence shows a generic capability can replace them safely.
6. Only after baseline evidence exists, implement the smallest high-leverage improvements and test exact-head regressions across relevant targets.

### What success means

Success is not "100% universal coverage" or "no errors ever." Success is demonstrably higher generalization with fewer target-specific changes, lower avoidable failure/flakiness, well-calibrated unsupported/unknown outcomes, safe behavior under uncertainty, and reproducible evidence for customer-relevant conclusions. Unknowns and unsupported interfaces must remain visible rather than be guessed away.

This is an engineering hypothesis and validation plan, not a claim that the architecture is already implemented or that competitive uniqueness has been proven.



## 40. PRELIMINARY SOURCE AUDIT AND ADAPTIVE-CONTROL DESIGN (2026-10-09)

### Read-only source audit completed

The adaptive-engine source audit was performed against PR #207's exact head `01cb6f5b8a510d3765fd39b5ea8ec804f773e676`, whose Run #917 is verified SUCCESS (9/9 jobs; 510/510 unit tests; Authority RLS integration 4/4). PR #207 remains OPEN/Draft/unmerged. No scanner/runtime code was changed.

Findings:
- WITNESS already has reusable scanner orchestration, target authorization/guarding, safe action inventory, bounded journey exploration, persona planning, deterministic action prioritization, evidence capture, behavior/state models, regression memory, replay and compatibility certification.
- `src/planner.js` prioritizes configured workflow actions and static action-label/action-kind heuristics. This is a useful baseline, but the inspected source does not yet constitute a closed-loop, evidence-feedback adaptive controller.
- `src/memory.js` / `src/regression-memory.js` track same-application behavior and regressions; memory deliberately rejects cross-origin reuse. Keep that invariant. If cross-target learning is added, use a separate, minimized strategy-memory schema; never combine raw target observations or findings across origins as though they were transferable proof.
- The compatibility matrix contains 47 categories: 35 `measured`, 6 `measured-existing-ci`, 1 `contract-measured`, 1 `measured-eol`, 2 `boundary-only`, and 2 `unsupported-by-web-scanner`. The base Compatibility Lab runner makes 11 explicit checks and compares two semantic scans; other categories refer to separate certificate evidence. These counts describe the recorded matrix, not independent verification of every underlying certificate.
- The next evidence task is to resolve the full 47-category matrix to its actual certificates/artifacts, test SHA, target/runtime/version, summary and evidence digest. Preserve contract-only, boundary-only and EOL distinctions; do not downgrade or upgrade a category based on its label alone.

### Design proposal and first gate

New doc: [`docs/adaptive-control-loop-v1-design.md`](https://github.com/ahmedfayedesmail-ui/witness-engine/blob/docs/master-handoff-continuation-2026-10-09/docs/adaptive-control-loop-v1-design.md). It proposes a deterministic, bounded control loop around existing seams, with hard policy filtering before ranking, explainable action decisions, verified outcomes, per-origin behavior memory, and any future cross-target strategy memory kept separate and data-minimized. AI remains an optional hypothesis/candidate layer, never authority for safety or a source of confirmed truth.

The draft was checked with an eight-item structural/presence checklist covering: source/module reuse, testable requirements, safety threats, versioned/backward-compatible contracts, determinism, unit/negative tests, cross-target integration, and exact-SHA release/evidence review. These were not eight independent engineering reviews; the design document passed a structural checklist only; it does not mean code, compatibility, or the proposed controller has passed tests. The document is on the documentation branch only; no PR was merged and no source/runtime, production database, billing or website deployment was changed.

### Immediate next sequence

1. Complete the compatibility-certificate traceability audit for all 47 categories without rerunning already-successful historical evidence just to recreate artifacts.
2. Freeze the synthetic adaptive-control fixture and baseline expected decisions/outcomes, then test the design contracts before source changes.
3. Reconfirm the valid code parent after the Draft Authority/security stack is reviewed; do not start a new implementation branch from stale `main` or merge an unmerged dependency by assumption.
4. Implement one narrow vertical slice at the existing `journey.js` / `planner.js` seam only after the evidence/fixture gate is complete. Validate it through the eight gates in the design doc, on the exact source SHA.
5. Keep all existing security, billing/provider, email, public proof feed, legal/site, Vercel, secret/configuration and release-gate follow-ups open until directly verified. Preserve Juice Shop Run #17; do not rerun it as a substitute for new proof.

### Fresh CI checks at this checkpoint

- Run #917: SUCCESS, 9/9 jobs, exact head `01cb6f5b8a510d3765fd39b5ea8ec804f773e676`. [Run #917](https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37984655580)
- Run #918: SUCCESS, 8/8 jobs, exact PR #134 head `07c7444a07905dbe2769f268166a26d1dbee6286`. [Run #918](https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37986886478). PR #134 remains OPEN/Draft/unmerged; its CI success does not itself close Issue #91's independent repeatability gate.

**Continuation rule:** use the design proposal and evidence audit as the immediate generalization track, not permission to bypass the existing release/security backlog. No claim of universal compatibility, cross-target learning, commercial readiness, or zero defects is justified until the corresponding implementation and evidence exist.


## 41. COMPATIBILITY EVIDENCE TRACEABILITY — FIRST PASS (2026-10-09)

### Results of the first-pass evidence audit

Read-only comparison of `docs/compatibility-matrix.v1.json`, `docs/compatibility-evidence/frameworks-v1.json`, `src/compatibility-contract.js` and `tests/compatibility-contract.test.js` on PR #207 source head `01cb6f5b8a510d3765fd39b5ea8ec804f773e676` found:

- The matrix contains 47 categories; the evidence registry contains 47 records. All 42 claimable matrix categories have a same-ID registry record. The four registry omissions correspond to the non-claimable boundary/unsupported categories, while four extra records are exact React/Vite and Next/React child-version cases. Do not treat this intentional grouping as a missing-claim failure.
- The present validator confirms row existence and a truthy, non-FAIL status. It does not require a source SHA, run ID, evidence digest, CI artifact locator, matrix-to-registry evidence-ID consistency or complete group-child references.
- Seven broad framework/runtime summary rows currently lack their own WITNESS commit, run ID and evidence digest: `react-runtime`, `angular-runtime`, `vue-runtime`, `nextjs-runtime`, `nest-runtime`, `node-runtime`, and `api-only-runtime`. There are other stronger, exact-version certificate records with run/evidence hashes; use those before repeating any historical scans.
- The 11-case Compatibility Lab succeeded on Run #917's exact PR #207 head and on Run #918's PR #134 head. Artifacts were uploaded and remain available. These runs prove that their Compatibility Matrix job succeeded; they do not independently certify every one of the 47 categories.

Detailed audit and proposed validator contract: [`docs/compatibility-traceability-audit-2026-10-09.md`](https://github.com/ahmedfayedesmail-ui/witness-engine/blob/docs/master-handoff-continuation-2026-10-09/docs/compatibility-traceability-audit-2026-10-09.md).

### Decision / next action

Do not bulk-change statuses or rerun successful historical target scans. After the correct code parent is confirmed for the open Draft security stack, tighten the compatibility evidence contract with positive and negative tests for direct certificates, CI-backed records, grouped child cases, evidence hashes/source identities, and non-claimable boundaries. Reconcile all existing records explicitly and require green exact-head CI. Then implement the narrow adaptive control-loop slice described in `docs/adaptive-control-loop-v1-design.md`.

This audit is evidence traceability work, not a finding that the underlying measured systems never worked. No PR was merged and no production/runtime code was changed.


## 42. COMPATIBILITY PROVENANCE AUDIT IMPLEMENTATION — PR #208 (2026-10-10)

### Source parent selection — verified

- Default `main` SHA at this checkpoint: `4f433ee2a12b75245484e6fa41aa5c1c8ab58de4`.
- PR #207 exact green head: `01cb6f5b8a510d3765fd39b5ea8ec804f773e676`, Run #917 SUCCESS (9/9 jobs, 510/510 unit tests, Authority RLS 4/4).
- PR #207 descends from the release-candidate lineage and is 100 commits ahead of release-candidate base SHA `215989ce6bb641858ed258f5ce0934fbe3e50d6c`; its ancestry diverges from current `main`. Do not treat current `main` as an interchangeable base for this work.
- PR #208 is deliberately stacked with base branch `security/authority-preflight-reconciled-2026-10-09` at that exact SHA. It is OPEN/Draft/unmerged. No PR was merged.

### PR #208 — implementation scope

PR: [`feat: audit compatibility evidence provenance`](https://github.com/ahmedfayedesmail-ui/witness-engine/pull/208)

Current head recorded at checkpoint: `687d10adff37b5e03e9c6ac34050018ba21153d6`.

Five files changed:
- `src/compatibility-contract.js`: new `auditCompatibilityEvidence`, explicit direct/grouped/CI proof classification, evidence-reference consistency, source SHA/run identity/SHA-256 and target/report checks, plus optional `requireTraceability: true` fail-closed validation.
- `tests/compatibility-contract.test.js`: positive/negative tests for direct certificates, grouped case references, CI artifact/job proof, missing child cases, malformed/mismatched/duplicate evidence and non-claimable boundaries.
- `scripts/audit-compatibility-evidence.mjs`: report-only by default, `--strict` exits non-zero while provenance gaps remain.
- `package.json` and `.github/workflows/ci.yml` are also changed to expose the audit command and print a report-only CI warning. The latest PR file list is authoritative; changes are confined to compatibility provenance and its CI/test surfacing.

The existing 47 matrix statuses and historical evidence records were not bulk-edited. This is intentional: no source SHA, run ID or digest should be fabricated to make an old record appear complete. The initial report is expected to be `REVIEW_REQUIRED` until legacy evidence gaps are reconciled. CI report-only mode does not convert that status into a false PASS.

### Exact-head CI queue — do not manually rerun

After opening PR #208 and updating its branch, GitHub created:
- Run #919, ID `37991067176`, head `ffd5983802994f2fe628f4dabdd11a9ebd9d7776` — one RLS integration job reported in progress, remaining jobs queued.
- Run #920, ID `37991171394`, head `62a06421c9c3328ae8cdd9ec8de7a1fa6cd5eedc` — queued.
- Run #921, ID `37991186916`, latest head `687d10adff37b5e03e9c6ac34050018ba21153d6` — queued, includes the report-only CI step.

These were automatic PR synchronization runs; do not manually rerun them. The source acceptance decision must use results for latest head `687d10adff37b5e03e9c6ac34050018ba21153d6`. Inspect `test-and-package` and `compatibility-matrix` logs for the new tests and report output; then inspect the full remaining job set before deciding status.

### Next action after CI

1. Validate the exact latest head #208 result. Fix any test or workflow failure on the same branch and wait for the resulting exact-head run; do not weaken the negative tests.
2. Run/read the audit report and inventory the exact category IDs and issue codes that remain untraceable. Preserve the existing valid exact-version certificates and the Run #917/#918 artifacts.
3. Reconcile evidence records only from direct artifacts/CI proof. Group categories only when named child cases truly support their scope. No bulk status promotion/demotion and no synthetic source IDs.
4. Once all required claimable rows pass the strict validator (with boundary/EOL/unsupported cases still non-claimable), consider enabling strict mode as a release gate.
5. Then return to the adaptive-control implementation at the existing `src/journey.js` / `src/planner.js` seam per `docs/adaptive-control-loop-v1-design.md`.

Run #917 and Run #918 remain successful historical evidence. Run #918 remains untampered. PR #208 changes no live billing, production DB, secrets, scanner execution behavior or website deployment.

**Status truth:** implementation is under CI validation; traceability is intentionally not declared complete, and adaptive control is not implemented yet.


## 43. PR #208 RUNNER STALL — ACCEPTANCE BLOCKER (2026-10-10)

### Latest CI evidence

PR #208's latest source head is `687d10adff37b5e03e9c6ac34050018ba21153d6`; its acceptance workflow is Run #921 (ID `37991186916`) and was still queued at the last poll. Earlier automatic PR-sync runs #919 and #920 also remain visible in GitHub's Actions queue; no manual retry was issued.

Run #919's browser-smoke job ID `114025047673` is marked `in_progress` although its retrieved logs show test and cleanup output through `2026-10-09T21:08:27Z`. It has no completion timestamp/result. This is a runner/job finalization stall, not a verified green completion. Run #919 has its RLS integration job complete SUCCESS; the rest of the job set is still queued behind the stuck browser-smoke job. Run #920 and Run #921 were reported queued on the last poll.

The Desktop Commander device for the self-hosted runner, `DESKTOP-J8LKF5J`, is reported OFFLINE (last seen ~17 hours ago). GitHub's job payload still associates the in-progress browser-smoke job with this machine. This strongly suggests a self-hosted runner availability/finalization issue, but does not prove whether the host, agent, or runner process specifically failed.

### Acceptance decision

- Do not treat Run #919 as complete merely because the visible browser test steps ended successfully in its log.
- Do not manually rerun successful jobs, dispatch duplicate runs, or weaken validation to bypass queue blockage.
- Accept PR #208 only against a completed Run #921 (exact source head `687d10adff37b5e03e9c6ac34050018ba21153d6`) with `test-and-package`, the report-only compatibility audit, `compatibility-matrix`, and the remaining security/commercial/DB/browser jobs green.
- If the queue remains blocked, recover the owner's runner host/agent through the local device-management workflow; once online, poll existing runs before considering any retry.
- New source commits while the single runner is stuck will create more queued CI runs. Avoid unnecessary changes until the exact-head result can be obtained. Continue read-only source/design review and documentation only.

### Last verified state

PR #208 remains OPEN/Draft/unmerged; 5 files changed on its latest head. The compatibility audit command is report-only by default and is wired into `test-and-package`; strict mode intentionally fails while legacy evidence gaps remain. The audit's runtime output and its newly added unit tests have not yet been verified on the exact latest head. No production DB, billing/provider activation, secrets or website deployment were changed.



## 44. FIRST PR #208 TEST FEEDBACK AND CORRECTION (2026-10-10)

### Observed failure on the pre-fix head

Run #919's `test-and-package` job failed on pre-fix head `ffd5983802994f2fe628f4dabdd11a9ebd9d7776`: 521 tests, 519 passed, 2 failed. Both failures were new provenance tests, not pre-existing tests:
- `strict provenance accepts a grouped certificate only when every child has direct proof`
- `strict provenance accepts an evidence registration with an exact successful CI artifact locator`

Both raised a `TypeError` while reading `grouped-certificate` / `ci-evidence` from `result.provenance.proofTypes`. Root cause: `auditCompatibilityEvidence` computed `proofTypes`, but `validateCompatibilityEvidence` did not expose that summary in its returned `provenance` object. The expected behavior of the tests is valid; do not weaken them.

### Corrective code change

PR #208 was updated at head `06bfae08f0dc465eb92467eec62841b87f71cedf` by exposing `provenance.proofTypes` from the validation result. No unrelated behavior was altered. The PR remains OPEN/Draft/unmerged.

### Verification still pending

At this checkpoint the existing known run #921 was still queued for the previous head `687d10adff37b5e03e9c6ac34050018ba21153d6`; no completed run had yet been observed for fix head `06bfae08f0dc465eb92467eec62841b87f71cedf`. The next required proof is a new automatic CI run against the exact fix head, showing:
- `test-and-package` passes all 521+ tests and reports zero failures;
- `audit:compatibility-evidence` emits `REVIEW_REQUIRED` with specific legacy gaps, but exits 0 in report-only mode;
- `compatibility-matrix` and all security/commercial/PostgreSQL/browser jobs pass.

Do not call PR #208 ready until that exact-head evidence exists. Preserve failed Run #919 as diagnostic evidence; do not rerun it or rewrite history.


## 45. PRE-MERGE REVIEW GAPS TO CLOSE AFTER CURRENT CI (2026-10-10)

### Current exact-head CI

The corrective commit `06bfae08f0dc465eb92467eec62841b87f71cedf` triggered Run #922, ID `37991818832`, which was queued at the last poll. Runs #919, #920 and #921 exist for older commit heads; they are not acceptance evidence for the current fix. Run #919 exposed the two `proofTypes` projection failures and was still finishing its remaining matrix job after `test-and-package` failed.

### Additional static review item — bind CI proof to the expected repository

Before calling the provenance contract complete, tighten `validateCiEvidenceReference`: it currently checks the GitHub host and verifies that URLs contain the supplied run/job/artifact IDs, but it does not bind the URLs to the expected WITNESS repository path. A fully shaped reference to another GitHub repository could satisfy the current structural checks.

Follow-up requirements:
- derive the expected source repository from WITNESS package metadata (or an explicit validator option);
- include and compare a normalized `repositoryFullName` field on each CI proof reference;
- validate run/job/artifact URL paths exactly against that owner/repository and their IDs rather than substring containment;
- add negative tests for a foreign repo URL, owner/repo mismatch, foreign artifact URL, and unexpected path prefix; keep positive tests for correctly bound references;
- pass the expected repository consistently from `auditCompatibilityEvidence`, `validateCompatibilityEvidence`, and the audit CLI.

This is a review finding to address before PR #208 is considered complete. Do not weaken traceability checks to make current legacy rows pass; they should remain `REVIEW_REQUIRED` until authentic proof is registered.


## 46. REPOSITORY-BOUND PROVENANCE CONTRACT — FINAL STATIC REVIEW (2026-10-10)

### Latest source head and CI queue

PR #208 current code head at this checkpoint: `491210b2fc64e54881e5062741ad2aea4d3e5063`; base remains the verified green PR #207 head `01cb6f5b8a510d3765fd39b5ea8ec804f773e676`. PR #208 is still OPEN/Draft/unmerged.

The latest automatic run is Run #928, ID `37992411024`, on exact head `491210b2fc64e54881e5062741ad2aea4d3e5063`; it was QUEUED at the latest poll. Several earlier PR-sync runs #919–#927 exist for successive source commits. Do not treat older-head runs as acceptance for the latest head. No extra source commits should be made until the latest head's test-and-package/audit output is available, unless a critical correctness defect is discovered.

The failed Run #919 test-and-package result remains diagnostic: 521 tests, 519 pass, 2 failures caused by the missing `provenance.proofTypes` projection. The source fix was made, then repository-binding checks were added. The newest exact-head tests are still pending.

### Repository-bound CI evidence checks — code and synthetic validation

The current source now accepts `expectedRepositoryFullName` in `auditCompatibilityEvidence` and `validateCompatibilityEvidence`, and validates CI URLs against an exact `https://github.com/<owner>/<repo>/actions/runs/<id>...` path. The audit CLI derives the expected repository from the canonical `package.json` repository URL. New negative tests cover a foreign owner/repository and a non-canonical route prefix; CI unit-test evidence records now name their repository explicitly.

A read-only syntax parse of `src/compatibility-contract.js`, `tests/compatibility-contract.test.js`, and `scripts/audit-compatibility-evidence.mjs` passed. A separate synthetic invocation of the actual validator functions passed four checks: direct certificate accepted, correctly bound CI artifact accepted, foreign repository rejected, and non-canonical CI path rejected. This is supplemental targeted evidence only—not a substitute for Node unit tests or PR CI.

### Current compatibility traceability result

Against the preserved 47-category matrix and 47-record registry on the PR #207 baseline, the current validator reports:
- 42 claimable matrix categories;
- 12 categories with traceable proof under the stricter schema;
- 30 categories requiring stronger provenance;
- overall `REVIEW_REQUIRED`.

Do not describe those 30 as confirmed product incompatibilities or failed runtime tests. They are records whose stored proof does not yet satisfy the new provenance contract. The source matrix/status fields remain unchanged; no run IDs, repository identities or digests were fabricated. The CI report-only command should emit the same gap inventory when its exact-head job runs.

### Next action

Wait for Run #928 on exact head `491210b2fc64e54881e5062741ad2aea4d3e5063`. Inspect the 521+ test suite, audit command output, package safety, compatibility matrix and every remaining job. If anything fails, fix root cause with a consolidated change and avoid extra one-file commits that create duplicate full-workflow runs. Do not merge PR #208 until exact-head CI is green and the reported legacy evidence gaps have a clear reconciliation plan. After this traceability layer is stable, continue the adaptive-control-loop feature at the existing journey/planner seam.


## 47. CURRENT PR #208 HEAD CHECKPOINT — EVIDENCE SCOPE AND CI STATUS (2026-10-10)

### Current source truth

- PR #208 remains OPEN/Draft/unmerged, based on exact green PR #207 head `01cb6f5b8a510d3765fd39b5ea8ec804f773e676`.
- Latest PR #208 head: `4f2398c67091a82beb9519815bd2ec98c2b7296d`, commit message `fix: clarify structural provenance verification limits`.
- Latest automatic CI is Run #929, ID `37992750966`, for that exact head. It was still QUEUED at the latest direct check; all nine jobs were queued. No green or failed conclusion is yet available for the latest head.
- PR #208's latest commit explicitly distinguishes a structural reference check from actual remote run resolution/digest recomputation. Output reports `STRUCTURAL_REFERENCE_CHECK`, `remoteResolution: NOT_PERFORMED`, and `digestContentVerification: NOT_PERFORMED`. Never describe this audit as cryptographic re-verification or live GitHub CI verification.
- CI-backed evidence now requires an explicit expected WITNESS repository scope. Omitting it is itself an untraceable-evidence finding (`expected-ci-repository-not-supplied`); run/job/artifact paths are matched exactly to the normalized owner/repository scope.
- Section 46 records supplemental syntax and synthetic function-level checks on a previous head. Those checks are useful, but they are not substitutes for completed exact-head CI on `4f2398c67091a82beb9519815bd2ec98c2b7296d`.

### Evidence result and release posture

The last recorded strict-contract audit on the preserved 47-category matrix reported 42 claimable categories, 12 structurally traceable and 30 needing stronger provenance, status `REVIEW_REQUIRED`. These 30 are provenance gaps, not 30 demonstrated compatibility failures. Do not alter matrix statuses or fill missing evidence with invented identifiers.

### Continuation instruction

1. Do not restart from scratch: continue from PR #208 head `4f2398c67091a82beb9519815bd2ec98c2b7296d`.
2. Poll Run #929; inspect exact-head `test-and-package` (521+ tests), audit output, `compatibility-matrix`, and all security/commercial/PostgreSQL/browser/preflight jobs.
3. If CI fails, inspect root cause and batch necessary corrections into one source commit; do not add one-file commits that spawn many repeated full workflows. Do not weaken the new negative tests.
4. If CI remains queued, recover the self-hosted runner host/agent and poll existing runs before considering any retry. No new source edits while the queue is blocked unless a critical correctness defect is demonstrated.
5. Keep PR #208 Draft. Reconcile genuine evidence records from original artifacts/CI only, then revisit the adaptive loop at `src/planner.js` / `src/journey.js`. The dynamic/adaptive controller is still not implemented.
6. Preserve all prior handoff items: live website/Vercel deployment-source alignment, public proof feed, commercial hosting entitlement, Lemon Squeezy activation/KYC, release/security gates, and the second distinct Juice Shop bounded run required by Issue #91. Run #17 must not be recreated or counted as its own repeat.

**No merge, no production DB writes, no live billing activation, no website deployment, no secrets changed.**


## 48. CHAT-CUTOFF RECOVERY CHECKPOINT — 2026-10-10

### Continuity — no restart

The conversation reached its length limit. This is a continuation checkpoint, not a restart. Sections 1–47 above preserve the detailed project history. A shorter entrypoint is in [docs/MASTER-HANDOFF-CURRENT-2026-10-10.md](https://github.com/ahmedfayedesmail-ui/witness-engine/blob/docs/master-handoff-continuation-2026-10-09/docs/MASTER-HANDOFF-CURRENT-2026-10-10.md). This section gives the freshest source/CI state and supersedes older snapshots only where they conflict.

The owner's north star remains: WITNESS must be a reusable, evidence-grounded adaptive behavioral engine—not a Juice Shop-specific tool. Work in short, checkpointed bursts because chats have cut off repeatedly. Preserve all green evidence, do not redo completed work, avoid many tiny commits that spawn duplicate workflows, and do not call something done without evidence.

### Exact current code / PR

- PR #208, “feat: audit compatibility evidence provenance”: OPEN, Draft, UNMERGED.
- Current head: 4f2398c67091a82beb9519815bd2ec98c2b7296d, message “fix: clarify structural provenance verification limits”.
- Base: branch security/authority-preflight-reconciled-2026-10-09 at the verified green PR #207 head 01cb6f5b8a510d3765fd39b5ea8ec804f773e676. Current main diverges and is not an interchangeable base for this stacked work.
- PR #207 remains OPEN/Draft/UNMERGED at 01cb6f5b8a510d3765fd39b5ea8ec804f773e676. Its Run #917 is SUCCESS 9/9 jobs, 510/510 unit tests, Authority RLS integration 4/4.
- PR #134 remains OPEN/Draft/UNMERGED, head 07c7444a07905dbe2769f268166a26d1dbee6286. Run #918 SUCCESS 8/8, but this does not close Issue #91's distinct repeatability requirement.
- PR #190 is CLOSED as superseded, not merged.
- No PR was merged during this continuation; no production DB writes, live billing activation, secrets changes or website deployments were performed.

### PR #208 implementation and evidence scope

Five files are changed: src/compatibility-contract.js, tests/compatibility-contract.test.js, scripts/audit-compatibility-evidence.mjs, package.json, and .github/workflows/ci.yml.

The change introduces a provenance audit for direct certificates, grouped certificates and CI-backed evidence; checks record/source/run/digest/target references and exact GitHub repository/path binding; adds npm run audit:compatibility-evidence; and surfaces the report in CI. Default is report-only; legacy gaps must appear as REVIEW_REQUIRED plus a warning but not be converted into PASS. Optional --strict exits non-zero while claimable evidence gaps remain. The historical matrix and evidence registry were deliberately not bulk-edited, and no IDs or hashes were fabricated.

The newest source explicitly calls its result STRUCTURAL_REFERENCE_CHECK. Remote run resolution is NOT_PERFORMED and digest-content recomputation is NOT_PERFORMED. This does not cryptographically reverify artifact contents or prove that a remote CI run/artifact is live/current.

### Compatibility evidence truth

- Compatibility matrix: 47 categories; evidence registry: 47 records.
- 42 categories are claimable under the recorded status scheme.
- The last recorded strict-contract audit found 12/42 structurally traceable and 30/42 needing stronger provenance; result REVIEW_REQUIRED.
- Those 30 are provenance gaps, not 30 confirmed runtime failures or product incompatibilities. Source statuses remain unchanged until the underlying certificate/artifact/CI evidence is traced.
- Keep measured, existing-CI, contract-measured, boundary-only, EOL and unsupported states distinct.

### Current CI state

- Run #929 (ID 37992750966) was created for exact current head 4f2398c67091a82beb9519815bd2ec98c2b7296d. At the latest direct poll, it was QUEUED with all 9 jobs queued. [Run #929](https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37992750966).
- Run #928 on 491210b2fc64e54881e5062741ad2aea4d3e5063 was also queued at last poll.
- Run #920 on older head 62a06421c9c3328ae8cdd9ec8de7a1fa6cd5eedc had test-and-package fail with 519/521 tests: two newly added grouped/CI provenance tests could not read provenance.proofTypes. That head predates the fix at 06bfae08f0dc465eb92467eec62841b87f71cedf. Therefore this is diagnostic failure for an older head, not proof that the current head fails. Several other jobs on #920 succeeded; lease integration was still in progress at the last poll.
- Run #919 also failed those same two tests before the projection fix. Preserve these as diagnostics; do not rerun to rewrite history.
- Runs #921–#929 were triggered on successive intermediate heads; older-head status is not acceptance evidence for current SHA.
- Desktop Commander management shows DESKTOP-J8LKF5J OFFLINE/last-seen about 17 hours ago, but GitHub Actions did execute jobs on it during Runs #919/#920. This is not enough to claim the GitHub runner itself cannot work. Diagnose from live job state before restarting anything.
- Accept PR #208 only after a completed run on exact head 4f2398c67091a82beb9519815bd2ec98c2b7296d with all nine jobs green. Inspect test-and-package, the report-only audit JSON/warning, compatibility-matrix and all security/commercial/PostgreSQL/browser/preflight jobs.

### Product north star — adaptive core, not target-specific code

The intended loop is observe → normalize → propose hypotheses/candidates → hard authorization/policy filter → rank only permitted actions → execute within fixed budgets → verify observed outcomes → update target-scoped memory → continue or stop. AI may propose hypotheses but may never grant itself permission or convert guesses to confirmed findings.

Source already has scanner/orchestration, authorization/target guard, safe exploration, journey exploration, planner, behavior/state graph, evidence, replay, regression memory and compatibility checks. Static action ranking exists; closed-loop evidence-feedback adaptation is NOT IMPLEMENTED. Reuse current seams instead of building a second scanner. Keep target history origin-scoped. Any cross-target strategy memory must be abstract, minimized, versioned and provenance-aware—not copied raw DOM, URL, selector, credentials or raw target evidence.

### Real-world proof status

- Juice Shop Run #17 remains preserved. Target v20.2.0 commit 5658473cf8814459bf89000ce373b20ed0b4eb37; image digest sha256:7f7539921b046863f2fc48b84061f957e50b3aa4652ae0a62014a2fc25654d0b; artifact ID 11626267600; ZIP SHA-256 a8dcc8e0cb00e8c2f756f58d6355a96270f27a6cd0586ad6e95c10957dc6e9f8; WITNESS source PR #179 head b93751eabf0c3002ec25bf0dadc36816900e1a60.
- Scope: 5 pages, 12 routes, 3/51 candidate actions explored (6.06% of that candidate set, not 6.06% of the entire app), 7 states, 89 actions inventoried, 2 safe actions executed, guest persona, 2 configured critical steps passed, one cross-origin redirect blocked, 0 findings within this bounded run. Business Truth checks=0, counterfactual NOT_RUN, repeatability NOT_MEASURED, ROI NOT_CLAIMED. Issue #91 stays open until a second distinct bounded execution proves repeatability. Never rerun Run #17 as its own repeat.
- Owner-controlled Velora: https://velora-marketplace-kgf6z70of-ahmedconccc-7063.vercel.app/. Owner explicitly confirmed ownership. Only read-only homepage text extraction was done; 0 products showed at that moment. This is NOT a WITNESS scan; scan status remains NOT_RUN. Start only with guest/catalog and an agreed read-only critical workflow; no login/cart/checkout/payments/data mutation. TinyFish automation could not start because its wallet was about -$0.16; do not pay or retry its metered automation without explicit owner choice.
- Expand to at least three materially different authorized targets and maintain application cards/critical workflows; existing target corpus goal is 8–12, growing toward 20+ as capacity permits.

### Commercial / security / deployment blockers not closed

- Pricing truth: Pro $499/month/repository; Enterprise Shield $1,499/month/repository; Protection Engine $999 one-time, Enterprise-only add-on. Do not change without evidence.
- Lemon Squeezy remains selected Merchant of Record but KYC/store activation was still incomplete/Test Mode because ID verification repeatedly failed; Paddle is fallback. No live billing activation until all gates pass.
- Public page still said “Waiting for public proof feed”; checkout requires verified live Lemon Squeezy URLs. Vercel bot reported witness-engine-sales deployment rate-limited by Hobby free cap api-deployments-free-per-day (>100/day). Correct live project/domain/source-SHA mapping and hosting entitlement remain unverified. A failed deployment or green CI is not proof of what's live.
- Retain open tasks for Lemon webhook auth/raw-body limits, checkout state/ownership/idempotency, provider origin-bound credentials, lease/fulfillment/retry/refund races, Resend endpoint/delivery/support mailbox, rate limiting, legal pages, signed public proof, secret/config audit and final release gate.
- Production Authority DB had RLS/privilege posture concerns and schema drift recorded as AUD-F-011 (billing idempotency/fulfillment tables missing from the production schema at that inspection). Never write to production DB or blindly enable RLS; use approved migrations/preflight and read-only evidence.
- Large open PR stack still exists. Current inventory includes #208, #207, #206, #205, #204, #202, #200, #198, #196, #195, #192, #188, #186, #184, #183, #181, #180, #179, #178, #177, #176, #175, #174, #173, #172, #171, #170, #169, #168, #167, #166, #165, #164, #163, #162, #161, #160, #159, #158, #157, #156, #155, #154, #152, #139, #135, #134, #133, #132, and #130; verify live states before action. PR #190 is closed/superseded. The full master handoff retains purposes/branches/SHA context.

### Exact next steps

1. Resume here; read Sections 40–48 of the full master handoff and this entrypoint.
2. Poll Run #929. Don't commit more changes or manually rerun jobs just to move the queue.
3. Inspect all nine job conclusions and the exact current test-and-package/audit output. Current exact-head CI must be the authority.
4. If the latest head fails, fix root cause in one consolidated change without weakening negative tests; wait for new exact-head CI.
5. After a green exact-head run, reconcile the 30 provenance gaps using authentic existing certificates/artifacts/CI only. Do not turn the report strict until every claimable row is traceable.
6. Only then implement one narrow adaptive-loop slice at existing src/planner.js / src/journey.js after the fixture, threat model, expected decisions, budgets and repeatability tests are frozen.
7. Keep the release/security/website/payment/email/legal/secret gates alive in parallel. Do not merge PRs, touch production DB, activate live billing or deploy the website.

**Current truth:** PR #208 is still the active code change, exact-head CI is pending, adaptive loop is designed but not implemented, Velora is not scanned by WITNESS, Juice Shop repeatability is not proven, and commercial launch readiness is not attested.
