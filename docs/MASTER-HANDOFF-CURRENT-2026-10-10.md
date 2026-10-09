# WITNESS — Current Continuation Handoff
Snapshot: 2026-10-10

**Read this first in the next chat.** The complete project history remains in [MASTER-HANDOFF-CONTINUATION](https://github.com/ahmedfayedesmail-ui/witness-engine/blob/docs/master-handoff-continuation-2026-10-09/docs/MASTER-HANDOFF-CONTINUATION-2026-10-09.md), Sections 1–48.

## Mission and working style

WITNESS (“The Behavioral Truth Layer for Software”) is a reusable behavioral engine. We are not customizing its core for OWASP Juice Shop; Juice Shop is one benchmark target, and the owner's Velora is a second candidate. The goal is broad, evidence-grounded adaptation across different software shapes, proven by reproducible results.

Desired loop: observe → normalize → propose hypotheses/candidates → hard authorization/policy filter → rank only permitted actions → bounded execution → verify observed outcomes → update target-scoped memory → continue/stop.

AI may propose hypotheses and candidate actions, but cannot authorize itself, create credentials, bypass origin boundaries, or turn guesses into confirmed findings. Reuse the existing engine and add adapters only when evidence demands them. Do not promise universal compatibility or zero defects.

The user wants proactive work, but repeated chat cutoffs are costly. Keep sessions short, create durable handoff checkpoints, don't restart from scratch, don't repeat completed work/green evidence, avoid one-file commits that spawn redundant workflows, and never claim completion without evidence.

## Non-negotiables

- Evidence hierarchy: Source → DB → contract/ACL → negative path → CI → preview → browser → provider → production.
- No PR merge in this continuation, no production DB write, no live billing activation, no public website deployment, no secret disclosure/commit.
- No destructive target action, fabricated auth, SSRF/origin boundary bypass, or selector/DOM hacks to force a pass.
- Any real-world scan needs explicit origin-scoped/time-limited authorization and a written action policy.
- Preserve historic runs and artifacts. A repeatability proof requires a distinct execution, not a rerun of the same run.
- Use layered testing, negative cases, deterministic repeats (eight where specified) and independent review; this lowers risk but doesn't mathematically guarantee defect-free software.

## Exact current code state: PR #208

PR: [feat: audit compatibility evidence provenance](https://github.com/ahmedfayedesmail-ui/witness-engine/pull/208)  
State: OPEN / Draft / UNMERGED. Current head: **4f2398c67091a82beb9519815bd2ec98c2b7296d**.  
Base: branch security/authority-preflight-reconciled-2026-10-09 at SHA **01cb6f5b8a510d3765fd39b5ea8ec804f773e676** (green PR #207 head). Current main diverges; do not replace the stacked base with main.

Five PR files: src/compatibility-contract.js, tests/compatibility-contract.test.js, scripts/audit-compatibility-evidence.mjs, package.json, .github/workflows/ci.yml.

What it does:
- Audits direct certificates, grouped certificates, and CI-backed evidence.
- Checks evidence reference consistency, source/run/target details, SHA-256 digest shape and exact GitHub repository/path binding.
- Adds npm run audit:compatibility-evidence and surfaces the audit in CI.
- Default is report-only: missing proof must produce REVIEW_REQUIRED + a warning, but not falsely fail all current CI while legacy records are being reconciled. Optional --strict exits nonzero while claimable gaps remain.
- Does not bulk-edit the matrix or fabricate identifiers/digests.
- Latest implementation labels itself STRUCTURAL_REFERENCE_CHECK; remote run resolution is NOT_PERFORMED and digest-content recomputation is NOT_PERFORMED. This is not cryptographic artifact verification or proof that a remote run is still live/current.

## CI status and immediate next step

[Run #929](https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37992750966), ID 37992750966, was created for exact current head 4f2398c67091a82beb9519815bd2ec98c2b7296d. At the last direct poll, it was QUEUED and all nine jobs were queued. This run is the acceptance candidate for the current source SHA.

Older heads are not acceptance evidence for current code:
- Run #919, head ffd5983802994f2fe628f4dabdd11a9ebd9d7776, failed two new tests: 519/521 passed. Root cause: validation returned no provenance.proofTypes projection for grouped/CI evidence.
- Run #920, head 62a06421c9c3328ae8cdd9ec8de7a1fa6cd5eedc, also had test-and-package fail on those same tests and predates the source fix at 06bfae08f0dc465eb92467eec62841b87f71cedf. Several other jobs on #920 succeeded; its lease integration job was still in progress at the last poll.
- The projection fix was applied later, followed by exact repository-binding and scope-clarification commits. Runs #921–#929 came from successive intermediate heads and must not be used as proof of the latest head.
- Desktop Commander management reports DESKTOP-J8LKF5J offline/last seen ~17 hours. However, GitHub Actions did execute jobs on that runner in Runs #919/#920; the device control-plane status alone does not prove the runner cannot work.

Next: poll Run #929; inspect all nine jobs, especially test-and-package (new tests and audit JSON/warning), compatibility-matrix, browser smoke, onboarding/preflight, commercial gate, and all Authority/billing/lease PostgreSQL jobs. Verify report-only exits zero while honestly reporting REVIEW_REQUIRED. If the latest head fails, fix root cause in one consolidated change, preserve the negative tests, and wait for exact-head CI. Do not rerun old jobs or add commits merely to stimulate the queue. Do not merge PR #208.

## Compatibility evidence truth

- Matrix docs/compatibility-matrix.v1.json: 47 categories.
- Registry docs/compatibility-evidence/frameworks-v1.json: 47 records.
- Claimable categories: 42.
- Last recorded strict-contract audit: 12/42 structurally traceable, 30/42 requiring stronger provenance, overall REVIEW_REQUIRED.

These 30 are **provenance gaps**, not 30 proven application incompatibilities or failed tests. Reconcile them from real artifacts, CI records and certificates. Do not invent run IDs/hashes. Keep measured, existing-CI, contract-measured, boundary-only, EOL and unsupported cases distinct. Do not enable strict mode as a release gate until all claimable rows carry authentic scope-matching proof.

Design/audit documents:
- [Adaptive Control Loop v1 design](https://github.com/ahmedfayedesmail-ui/witness-engine/blob/docs/master-handoff-continuation-2026-10-09/docs/adaptive-control-loop-v1-design.md)
- [Compatibility provenance traceability audit](https://github.com/ahmedfayedesmail-ui/witness-engine/blob/docs/master-handoff-continuation-2026-10-09/docs/compatibility-traceability-audit-2026-10-09.md)
- [Full master handoff, Sections 40–48](https://github.com/ahmedfayedesmail-ui/witness-engine/blob/docs/master-handoff-continuation-2026-10-09/docs/MASTER-HANDOFF-CONTINUATION-2026-10-09.md)

## Known green runs to preserve

- Run #917: SUCCESS 9/9 jobs; 510/510 unit tests; Authority RLS integration 4/4; exact SHA 01cb6f5b8a510d3765fd39b5ea8ec804f773e676. [Run #917](https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37984655580). PR #207 remains OPEN/Draft.
- Run #918: SUCCESS 8/8; exact PR #134 head 07c7444a07905dbe2769f268166a26d1dbee6286. [Run #918](https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37986886478). PR #134 remains OPEN/Draft.
- Earlier Runs #915/#916 are historical green evidence; don't rerun without a new justification.

## Real-world proof

### Juice Shop Run #17 — preserve, don't rerun
Target OWASP Juice Shop v20.2.0 commit 5658473cf8814459bf89000ce373b20ed0b4eb37; image digest sha256:7f7539921b046863f2fc48b84061f957e50b3aa4652ae0a62014a2fc25654d0b; artifact ID 11626267600; ZIP SHA-256 a8dcc8e0cb00e8c2f756f58d6355a96270f27a6cd0586ad6e95c10957dc6e9f8; WITNESS source PR #179 head b93751eabf0c3002ec25bf0dadc36816900e1a60.

Recorded scope: 5 pages, 12 routes, 3/51 candidate actions explored (6.06% of that candidate set, not the whole app), 7 states, 89 actions inventoried, 2 safe actions executed, one guest persona, 2 critical steps passed, one cross-origin redirect blocked, 0 findings within the bounded scope. Business Truth checks=0, counterfactual NOT_RUN, repeatability NOT_MEASURED, customer ROI NOT_CLAIMED. Issue #91 remains open until a second distinct bounded run and repeatability evidence. Never use Run #17 as its own repeat.

### Velora — WITNESS scan NOT RUN
Owner explicitly confirmed ownership of https://velora-marketplace-kgf6z70of-ahmedconccc-7063.vercel.app/. Only a read-only homepage text extraction occurred; it displayed 0 products at that moment. That was not a WITNESS scan. First scope: guest/catalog and one read-only critical workflow, no login/cart/checkout/payments/data mutations. TinyFish automation failed to start due wallet balance around -$0.16; don't pay or retry its metered run unless the owner explicitly chooses that spend.

Corpus goal: 8–12 diverse authorized application cards first, then 20+ as feasible. Start with at least three materially different families. Every target needs a pinned version, authorization/scope, critical workflow, expected outcomes and preserved evidence.

## Adaptive engine — designed, not implemented

Existing source already contains scanner/orchestration, target authorization/guarding, safe action inventory, journey exploration, planner, behavior/state graph, evidence capture, replay, regression memory and compatibility checks. Current planner mainly uses workflow preferences and static action heuristics. The closed-loop evidence-feedback controller remains NOT_IMPLEMENTED.

Do not create a second scanner. After current PR #208 CI is green:
1. Freeze synthetic fixture(s), expected decisions/outcomes, threat model, budgets and schema.
2. Implement one narrow slice at existing src/planner.js / src/journey.js seams.
3. Enforce policy/origin/authorization gates before scoring; record why an action was chosen, blocked or skipped; bound run budgets and stop safely.
4. Keep each target's history origin-scoped. Any later cross-target strategy memory must be abstract, minimized, versioned and applicability-bounded—not raw DOM, URLs, selectors, credentials or target proof.
5. Test positive/negative cases, deterministic output, safe abort and no blocked-action execution; repeat deterministic cases eight times where specified and prove the same core on different targets.
6. Only then run tier-specific Pro, Enterprise and Protection Engine proof scenarios.

## Commercial/release tasks still open

Pricing truth: Pro $499/month/repository; Enterprise Shield $1,499/month/repository; Protection Engine $999 one-time, Enterprise-only add-on. Do not alter without evidence.

- Lemon Squeezy selected Merchant of Record, but KYC/store activation remained incomplete/Test Mode due repeated identity-verification failures. Paddle is backup. No live payments before provider/security/release gates.
- Public page still said “Waiting for public proof feed”; checkout requires verified live Lemon Squeezy URLs.
- Vercel bot reported witness-engine-sales deployment blocked by Hobby cap api-deployments-free-per-day (>100 deployments/day). Live project/domain/source-SHA mapping and commercial hosting entitlement remain unverified. Green CI does not prove what's deployed.
- Keep checkout state/ownership/idempotency, Lemon webhook auth/raw-body limits, provider credential origin binding, lease/fulfillment/retry/refund races, Resend delivery/support mailbox, rate limiting, legal pages, signed public proof, secret/config audit, and final release-gate evidence open.
- Production Authority DB had RLS/privilege posture concerns and schema drift AUD-F-011 for billing idempotency/fulfillment tables at the prior inspection. Never write to production DB or blindly enable RLS; use approved preflight/migrations.
- Open PR stack, at last inventory: #208, #207, #206, #205, #204, #202, #200, #198, #196, #195, #192, #188, #186, #184, #183, #181, #180, #179, #178, #177, #176, #175, #174, #173, #172, #171, #170, #169, #168, #167, #166, #165, #164, #163, #162, #161, #160, #159, #158, #157, #156, #155, #154, #152, #139, #135, #134, #133, #132, #130. Verify live state before acting. PR #190 closed as superseded, not merged. Full individual branch/SHA context is in the master handoff.

## Next chat's starting instruction

Continue WITNESS from this current handoff, not from scratch. Read this file and Sections 40–48 of the full master handoff. The current code task is PR #208 at 4f2398c67091a82beb9519815bd2ec98c2b7296d; Run #929 is pending for that exact SHA. Poll/inspect #929 first. Do not make new commits just because jobs are queued, do not rerun old runs, do not merge PRs or touch production DB/payments. After exact-head CI is green, reconcile provenance gaps from authentic evidence, then implement the adaptive loop at the existing planner/journey seams. Preserve all prior security, billing, website, release and corpus tasks.

**Current truth:** PR #208 open and CI pending; 30 provenance gaps remain; adaptive loop designed but not implemented; Velora not scanned by WITNESS; Juice Shop repeatability unproven; commercial launch readiness not attested.
