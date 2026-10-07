# WITNESS Full-System Audit — 2026-10-07

Audit baseline:
- Release candidate: `integration/release-candidate-2026-10-07`
- Baseline commit: `215989ce6bb641858ed258f5ce0934fbe3e50d6c`
- Package: `@witness-engine/cli` v0.9.1
- Repository tree: 360 tracked files / 34 directories
- Core source: 80 files under `src/`
- Tests: 111 files under `tests/`
- Services: 38 files under `services/`
- API handlers: 6
- Workflows: 3

## Audit invariant

No item is considered complete because code exists or a test file exists. Completion requires:
1. implementation path identified;
2. contract identified;
3. positive-path evidence;
4. negative-path evidence where applicable;
5. root-cause handling for discovered defects;
6. regression coverage;
7. repeatability evidence;
8. environment/compatibility boundary documented;
9. commercial/customer claim explicitly separated from technical evidence.

## Domains

### A — Repository / system truth
A-001 repository inventory
A-002 source-to-test lineage
A-003 imports/exports/dependency graph
A-004 dead code / unreachable paths
A-005 duplicate/competing implementations
A-006 TODO/FIXME/hack inventory
A-007 generated vs source artifacts
A-008 configuration/source-of-truth conflicts
A-009 version/release/changelog truth
A-010 historical branch/PR drift

### B — Architecture / contracts
B-001 module boundaries
B-002 public/internal contract boundaries
B-003 state machines
B-004 error taxonomy
B-005 exit-code contract
B-006 schema/version contract
B-007 idempotency
B-008 concurrency/race safety
B-009 deterministic behavior
B-010 degradation/fail-closed behavior

### C — CLI
C-001 command inventory
C-002 flag/argument validation
C-003 help/UX
C-004 invalid input behavior
C-005 authorization enforcement
C-006 secret handling
C-007 exit codes
C-008 filesystem/path portability
C-009 Windows/WSL/Linux behavior
C-010 published-package behavior

### D — Browser / runtime
D-001 browser provisioning
D-002 navigation lifecycle
D-003 same-origin boundary
D-004 explicit cross-origin capability
D-005 SPA transitions
D-006 redirects
D-007 reload/re-entry
D-008 WebSocket
D-009 Service Worker
D-010 WebRTC
D-011 network failures
D-012 page settlement/timing
D-013 frame/context lifecycle
D-014 storage/cookies
D-015 CSP/reverse proxy behavior
D-016 auth-human boundary

### E — Security
E-001 target authorization
E-002 SSRF/network boundary
E-003 command execution
E-004 path traversal
E-005 secret exposure
E-006 webhook verification
E-007 replay/idempotency
E-008 nonce/expiry
E-009 signing keys
E-010 evidence tamper resistance
E-011 unsafe/destructive action prevention
E-012 dependency/security posture

### F — Data / authority
F-001 schema/migrations
F-002 transaction boundaries
F-003 leases
F-004 state transitions
F-005 uniqueness/idempotency
F-006 concurrent writers
F-007 failure recovery
F-008 authority/key lifecycle
F-009 persistence durability
F-010 RLS/ACL boundaries

### G — CI / infrastructure
G-001 hosted CI dependency
G-002 self-hosted runner lifecycle
G-003 labels/assignment
G-004 Docker lifecycle
G-005 WSL lifecycle
G-006 Node/npm toolchain
G-007 Playwright/Chromium provisioning
G-008 PostgreSQL service isolation
G-009 artifact integrity
G-010 repeatability across clean environments
G-011 stuck-process cleanup
G-012 resource exhaustion/backpressure

### H — Website / UI / UX
H-001 route inventory
H-002 visual consistency
H-003 responsive/mobile
H-004 accessibility
H-005 loading/empty/error/success states
H-006 buttons/links/forms
H-007 pricing truth
H-008 capability claim truth
H-009 legal surface truth
H-010 download/checkout UX
H-011 performance
H-012 browser compatibility

### I — Commercial / production
I-001 Vercel project/domain truth
I-002 production deployment truth
I-003 WAF/rate-limit entitlement
I-004 public checkout security
I-005 private repository verification
I-006 Lemon live checkout
I-007 webhook-to-fulfillment
I-008 license issuance
I-009 email delivery
I-010 cancel/refund behavior
I-011 customer support path
I-012 plan/pricing source-of-truth

### J — Real-world proof
J-001 target corpus
J-002 authorization/intake
J-003 critical workflow
J-004 controlled execution
J-005 evidence signature
J-006 artifact registration
J-007 reproduction
J-008 repeatability
J-009 compatibility consequence
J-010 customer outcome
J-011 value proof
J-012 sales-readiness decision

## Finding lifecycle

DETECTED → REPRODUCED → CLASSIFIED → ROOT CAUSE → FIXED/BLOCKED/BOUNDED → REGRESSION → REPEATED → EVIDENCED → VERIFIED

A rerun is not a root-cause fix.

## Initial known/open audit findings

| ID | Domain | Finding | Initial status | Required closure |
|---|---|---|---|---|
| AUD-A-001 | A/B | 32 of 80 source files do not have a same-name direct test file; indirect coverage has not yet been proven for each | OPEN | Build source→test→integration lineage |
| AUD-D-001 | D/E | Safe exploration can leave the authorized origin without explicit allowlisting on the baseline; PR #152 contains a root fix | OPEN / FIX PENDING | Merge + CI + browser regression |
| AUD-G-001 | G | Docker/containerd experienced SIGBUS/read-only failure, leaving a CI worker stuck in cleanup and blocking queued jobs | OPEN / INFRA | Reproduce, harden startup/health/recovery, add runner recovery evidence |
| AUD-G-002 | G | Commander/WSL environment lacked `ProgramData`, and Linux-vs-Windows npm resolution caused false infrastructure symptoms | OPEN / INFRA | Define deterministic toolchain environment contract |
| AUD-G-013 | G | CI/release workflows use `npm install` although a lockfile exists | OPEN | Move automation to lockfile-strict installs and prove clean reproducibility |
| AUD-G-014 | G | Publish workflow still uses GitHub-hosted `ubuntu-latest`; current self-hosted recovery does not cover release publishing | OPEN | Decide and test an explicit release-publishing architecture; do not assume self-hosted OIDC support |
| AUD-J-001 | J | Juice Shop v20.2.0 target build has external SBOM-generation defect unrelated to WITNESS | BOUNDED / EXTERNAL | Record deviation; do not mask |
| AUD-J-002 | J | First Juice Shop proof produced findings after external navigation contamination; not customer-value evidence | OPEN | Re-run after origin-boundary fix |
| AUD-A-011 | A | Release-candidate lineage is 165 commits ahead of main; site/docs contain links to main | OPEN | Establish one explicit customer/release documentation source of truth |
| AUD-I-001 | I | Live billing remains unproven | OPEN / HUMAN-GATE | Controlled real-money evidence |
| AUD-I-002 | I | Private repository checkout remains unsupported until GitHub App proof | OPEN | Least-privilege App + E2E evidence |
| AUD-I-003 | I | Production WAF/rate-limit entitlement not proven | OPEN | Provider entitlement evidence |
| AUD-I-004 | I | Production/legal alignment not fully verified | OPEN | Live deployment + legal surface verification |
| AUD-H-014 | H/I | GitHub repository is private, while the website labels it “Public repository” and invites visitors to review source/history | OPEN | Align website, README, package/release messaging with actual repository visibility |
| AUD-D-001 | D/E | Baseline safe exploration can leave the authorized origin without explicit allowlisting; PR #152 contains root fix | OPEN / PR #152 | Merge + CI + browser regression |

This document is a checklist/control plane, not evidence by itself. Each CLOSED/VERIFIED item must point to concrete evidence.


### Additional findings from anti-pattern/source audit

| ID | Domain | Finding | Status | Required closure |
|---|---|---|---|---|
| AUD-D/G-018 | D/G | Fixed stabilization sleeps remain in journey, replay/reproduction, compatibility-matrix, dashboard, and some runtime certification paths even after `settlePage()` exists | OPEN | Replace outcome-dependent waits with bounded observable settlement or explicit poll contracts; regression-test timing-sensitive paths |
| AUD-D-019 | D | `journey.js` silently catches navigation recovery failure after an action | OPEN | Record explicit navigation-recovery outcome; only suppress known transient lifecycle transitions |
| AUD-D-020 | D/E | Replay/reproduction scripts generated by WITNESS contain fixed 500/750ms delays, weakening replay determinism | OPEN | Generate observable-settlement replay steps and prove repeated replay |
| AUD-D-021 | D/E | Evidence replay-script generation failures are swallowed in `scanner.js`; a confirmed finding can lose replay evidence without changing run status | OPEN | Treat evidence-generation failure as explicit evidence degradation/fail-closed where replay is required |
| AUD-F-011 | F/I | Authority DB lacks billing idempotency and license fulfillment tables required by current live runtime | CRITICAL / OPEN | Apply complete migration lineage to intended Authority DB; verify same-pool schema parity before live billing |
| AUD-F-012 | F | Authority tables are RLS-disabled with broad anon/authenticated grants and no policies | CRITICAL / USER DECISION REQUIRED | Revoke client-role access, enable RLS, then prove privileged backend path remains functional |
| AUD-G-016 | G | Self-hosted runner currently serializes 8-jobs-per-run across a single persistent device; resource pressure is observable | OPEN | Resource budget, concurrency policy, cleanup guarantees, and reproducibility evidence |
| AUD-H-014 | H/I | Repository is private while website called it “Public repository” | OPEN / PR #157 | Merge and verify public site wording |
| AUD-I-001 | I | Vercel project mapping is not resolvable through current project list although commit statuses target `witness-engine-sales` | OPEN | Verify correct Vercel team/project ownership and production mapping |
| AUD-I-003 | I | Distributed/WAF rate-limit entitlement remains unproven; process-local limiter is not a distributed production control | OPEN | Provider/WAF evidence + production contract |
