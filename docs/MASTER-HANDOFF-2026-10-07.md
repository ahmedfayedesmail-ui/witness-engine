# WITNESS MASTER CONTINUATION HANDOFF
## Canonical continuity source — 2026-10-07

> PURPOSE: This document is the continuity contract for the next chat/operator. Read it before touching code, GitHub, Vercel, billing, email, or production.
>
> The next operator must continue from the exact state below, preserve the same evidence-first method, and must not reset, discard, rename, weaken, or silently reinterpret unfinished work.

---

## 0. OPERATING MODE — NON-NEGOTIABLE

WITNESS is being built as a real commercial product, not a demo.

The operating philosophy is:

**Evidence first. Truth before optimism. Safety before convenience. Customer quality before launch speed.**

Never claim DONE because code exists.
Never claim Browser Verified without browser evidence.
Never claim live provider behavior from a mock.
Never claim customer value from WITNESS run metrics alone.
Never claim universal compatibility from a compatibility matrix.
Never mutate production merely to remove a gate.
Never weaken security or CI to make a check green.
Never fabricate authentication, credentials, payments, customer receipts, support routing, or provider responses.

Every meaningful statement must belong to one of these states:

- VERIFIED: direct current evidence exists.
- IMPLEMENTED / LOCALLY VERIFIED: code and local evidence exist, but an external/provider/production gate remains.
- PLANNED: contract/issue exists, execution not yet proven.
- BLOCKED: external dependency prevents the requested evidence.
- UNPROVEN: possible or implemented, but not yet independently proven.
- UNSUPPORTED: explicitly outside the current product contract.

When uncertain, say exactly what is known and what is not known.

Customer-facing quality is an engineering requirement:
**everything the customer sees must be professional, understandable, predictable, recoverable, secure, and evidence-conservative.**

---

## 1. PRODUCT IDENTITY

Project: **WITNESS**

Repository: **ahmedfayedesmail-ui/witness-engine**
Visibility: Private GitHub repository.

Package:
**@witness-engine/cli**

Current product release context:
**v0.9.1**

Core product vision:
**“The Behavioral Truth Layer for Software.”**

WITNESS is intended to understand application behavior, build a behavior graph, simulate authorized personas safely, detect contradictions, remember changes, investigate deep behavioral causes, and guard releases against behavioral regressions.

Commercial positioning:
A serious engineering/security product for teams shipping sensitive workflows. The product must earn its commercial price through measurable investigation, risk, or governance value — not through feature-count theater.

---

## 2. CURRENT DEVICE / WORKSPACE

Authorized self-hosted development machine:

Device ID:
**9e4305dd-9a4e-4535-bedb-d49d9a2289d2**

Machine:
**DESKTOP-J8LKF5J**

Workspace:
**C:\Users\ahmed\Desktop\WITNESS\witness-engine-phase2**

Self-hosted GitHub Actions runner:
- runner path: /home/ahmed/actions-runner
- agent id: 21
- runner version: 2.337.0
- historical mode: manual ./run.sh
- runner state when used: “Listening for Jobs”
- not service-configured

Do not assume the local runner is permanent infrastructure.

---

## 3. CURRENT GIT STATE — VERY IMPORTANT

Primary release-candidate branch:
**commercial/live-runtime-hardening-2026-10-07**

Primary remote tracking:
origin/commercial/live-runtime-hardening-2026-10-07

Primary committed HEAD at last verification:
**51196b551e9904560c9790ddfba77077e1905269**

Primary HEAD meaning:
**security: define production rate-limit contract**

Current implementation continuation branch:
**commercial/private-repository-proof-2026-10-07**

Latest implementation commit on the continuation branch:
**d41f5828019cfc120659cd3996a5efdb9e06bba1**

Subsequent commits 79e6704 and bec625f are handoff/gate-documentation updates only; the current branch HEAD includes the implementation plus the updated continuity record.

The branch contains PR #146 work and the professional customer experience hardening.

### Historical local-worktree preservation note

At handoff creation time the working tree contained **two intentional changes** that are now committed in **e4b3867** and therefore clean in the current worktree:

1. scripts/run-cross-origin-distributed-cert.mjs
   - run directory is now overridable with:
     WITNESS_CROSS_ORIGIN_CERT_RUN_DIR
   - keeps the default runs/cross-origin-distributed-cert path when not supplied.

2. tests/cross-origin-distributed-cert.test.js
   - creates a temporary OS-level run directory;
   - passes WITNESS_CROSS_ORIGIN_CERT_RUN_DIR into the cert runner;
   - cleans the temporary run directory in finally;
   - avoids polluting the repository with generated run artifacts;
   - preserves the same assertions.

These changes were locally validated and then committed in **e4b3867**. **DO NOT DISCARD THESE TWO CHANGES** if they ever reappear as uncommitted work; they make cross-origin certification safer and less stateful. The current worktree must remain clean unless a later change explicitly modifies them.

---

## 4. PR #146 — PRIMARY CURRENT RELEASE-CANDIDATE PR

PR:
**#146 — feat: harden public commercial checkout lifecycle**

Base:
**integration/release-candidate-2026-10-07**

Current remote PR head at the last GitHub verification:
**889fae8399a00db3ff07ed50f121f94419d34f3e**

PR status:
- OPEN
- MERGEABLE
- NOT MERGED
- NOT production
- base is NOT main

PR scope includes:

- durable prepared-activation TTL;
- checkout-creation claim/idempotency;
- fail-closed replay/conflict handling;
- public GitHub repository challenge and verification;
- short-lived HMAC-bound public repo proofs;
- public checkout endpoint;
- fixed HTTPS redirect;
- origin checks;
- bounded request bodies;
- server-side plan/add-on resolution;
- process-local rate limiting as defense-in-depth;
- explicit live billing gate;
- secure license status/download flow;
- signed, expiring, activation/license/customer/repository-bound download tokens;
- professional license email action;
- customer-friendly public API errors;
- stable request IDs;
- secure customer download page;
- checkout completion page that refuses browser payment-success trust;
- duplicate-payment confusion prevention;
- Authority audit event for downloads;
- production environment contract;
- package-level PostgreSQL dependency;
- OS-assigned ports in edge-proxy fixture;
- UTF-8/encoding cleanup;
- responsive browser QA;
- customer journey smoke coverage;
- security contract documentation;
- adversarial tests.

### Latest verified local evidence for PR #146

At the time of this handoff baseline:

- full serial Node suite: **462/462 PASS**
- customer/commercial targeted suite: **13/13 PASS** (earlier targeted contract)

After the follow-up #147 contract was added:
- full serial Node suite: **465/465 PASS**
- #147 rate-limit contract + public commercial security targeted suite: **9/9 PASS**
- final customer-experience contract: **2/2 PASS**
- browser customer smoke: **PASS (1/1)** in the latest completed customer QA cycle
- npm run pack:check: **PASS**
  - 204 files
  - 310 KB
  - safePublishSet=true
- witness doctor: **READY**
- Playwright Chromium: **READY**
- destructive actions blocked
- credentials uploaded: **false**
- control plane: **loopback-only**
- git diff --check: **PASS**
- current committed head: **0e30596f3f41388d1c0b6df0e8eee871cc785d6f**

### Fresh validation performed while preparing this handoff

The two cross-origin test hardening changes were validated with:

- matching-target Node test selection: **100/100 PASS**;
- full Node test suite: **462/462 PASS, 0 fail, 0 skipped, 0 cancelled**;
- npm run pack:check: **PASS, 204 files, 310 KB, safePublishSet=true**;
- npm run doctor: **PASS / READY**;
- git diff --check: **PASS**.

Therefore the two uncommitted cross-origin changes are not random edits; they have fresh local evidence.

---

## 5. MAIN IS STILL PROTECTED

Main is intentionally not touched by the current customer-commercial hardening work.

Known main baseline at the start of this release-candidate phase:
**26e5456f518b8013c017ce132642315b165616aa**

Recent main history included:
- #129 commercial lifecycle 10 E2E scenarios;
- #128 customer-style Proof-of-Value engagement template;
- #116 historical provider wording cleanup;
- #115 provider-truth/legal cleanup;
- #112 launch quickstart pricing alignment;
- #114 measured architecture evidence;
- #127 unknown economics kept out of ROI claims;
- #117 customer proof report from verified execution evidence;
- #126 proof serializer regression alignment;
- #125 structured customer attestation for confirmed value proof;
- #124 business truth on initial route;
- #123 real-world repeatability envelope.

Do not assume main contains PR #146.

---

## 6. HOSTED GITHUB ACTIONS BLOCKER — ISSUE #111

Issue:
**#111 — infra: investigate GitHub-hosted Actions queue/billing capacity**

This is an external/platform blocker, not a reason to weaken code.

Historical current signature:
- hosted runs can fail before runner assignment;
- runner_id = 0;
- runner name empty;
- steps null/empty;
- no usable job logs;
- this is consistent with an account/platform-side runner/billing/concurrency problem.

Examples observed:
- hosted runs #611, #614, #615 were failed pre-runner under the same signature.

Historical billing UI snapshot:
- $12.15 current metered usage
- $12.15 included usage
- billed amount $0
- GitHub Free $0/month
- account budgets 100%
- $0 spent
- $0 budget
- Stop usage = Yes

Do not infer that this is a code failure.

Issue acceptance requires an unchanged standard 8-job gate to actually start and execute, or the exact platform error must be recorded.

Do not change repository code to hide the blocker.

The self-hosted runner exists as an operational fallback/test mechanism, but hosted GitHub Actions status must not be falsely reported as green.

---

## 7. EVIDENCE HIERARCHY

Use this hierarchy when deciding what counts as proof:

1. Source
2. DB
3. Contract / ACL
4. Negative path
5. CI
6. Preview
7. Browser
8. Provider
9. Production

Lower layers never override higher-confidence contradictory evidence.

Example:
A screenshot cannot prove a payment was actually fulfilled if Authority and provider evidence say otherwise.

---

## 8. WITNESS SAFETY RULES

Never scan a real application without explicit authorization.

Never fabricate login credentials.

Never bypass authentication.

Never bypass CAPTCHA/OTP/MFA/passkeys/human verification.

Never perform:
- purchases;
- refunds;
- transfers;
- deletes;
- account removal;
- publish/approve/reject mutations;
- destructive API actions;
- rate-limit abuse;
- API abuse;
- production mutation.

Safe browser exploration must remain bounded and authorization-first.

No MutationObserver hacks.
No DOM hacks to manufacture truth.
No invented browser success.
No schema changes without proof.
No private signing key in CLI.
No secrets in source.

---

## 9. DEEP BEHAVIORAL CAPABILITIES — PRODUCT TRUTH

Four flagship deep capabilities are required:

### 9.1 Behavioral Causality / Time-Travel Diagnosis
Evidence ladder:
E0–E5.

The system must distinguish:
- hypothesis;
- observation;
- repetition;
- intervention support;
- replay-proven evidence;
- full causal proof.

The verifier, not marketing copy, controls causal wording.

Strong causal claims require strong evidence.

### 9.2 Counterfactual Behavioral Analysis
Supported interventions are bounded.

Unknown interventions or production interventions stay blocked.

The model must never imply arbitrary production root-cause automation.

### 9.3 Reachable Invalid / Impossible State Analysis
The useful proof is not merely:
“bad output happened.”

It should preserve:
- initial state;
- violating transition;
- invariant;
- evidence;
- bounded replayable path.

### 9.4 Behavioral Archaeology
Connect:
- behavior memory;
- Git history;
- known-good / known-bad windows;
- historical replay.

Do not confuse localization with proven commit causality.

---

## 10. PRODUCT MODULES / ALREADY-COMPLETED CAPABILITY CHAIN

Existing WITNESS pipeline:

Application ingestion
→ repository map
→ personas
→ state model
→ journey generation / safe exploration
→ evidence
→ contradiction/business-truth checks
→ release governance

Existing/merged modules include:
- Full Scan
- Focus Scan
- Change Scan
- repository inspection
- route discovery
- personas
- safe exploration
- journey analysis
- behavior graph
- contradictions
- business truth
- cross-origin business truth
- multi-persona collision
- evidence bundle
- baseline comparison
- memory
- sentinel
- release gate
- SARIF
- Evidence Dashboard
- causal/deep behavior chain
- compatibility certification
- commercial lifecycle gates
- license contract
- Owner Authorization
- fulfillment boundary
- refund entitlement policy

---

## 11. LICENSE CONTRACT / OWNER AUTHORITY

License contract:
**witness-license.v1**

Signing:
Ed25519.

CLI must NOT contain the private signing key.

Dedicated license failure exit code:
**13**

Owner Authorization contract:
**witness-owner-authorization.v1**

Owner commercial config:
**witness-commercial-config.v1**

Owner grant rules:
- owner identity is separate from license signing key;
- max TTL 15 minutes;
- grantId is one-time;
- transactional audit event;
- manual issuance requires license:issue + manual-override;
- perpetual Enterprise requires perpetual-license;
- Authority transaction covers creation/activation/sign/audit;
- rollback on failure.

Manual CLI examples:

witness-auth issue --customer <id> --repo https://github.com/OWNER/REPO --plan enterprise-shield --expires +30d --owner-auth ./owner-grant.json --owner-public-key ./owner-public.pem --output ./license.json

Free:

witness-auth issue --customer <id> --repo https://github.com/OWNER/REPO --free --expires +30d --owner-auth ./owner-grant.json --owner-public-key ./owner-public.pem --output ./license.json

Developer perpetual:

witness-auth issue --customer owner:ahmed --repo https://github.com/OWNER/REPO --plan enterprise-shield --perpetual --addon protection-engine --owner-auth ./owner-grant.json --owner-public-key ./owner-public.pem --output ./license.json

Required Authority deployment variables:
- WITNESS_AUTHORITY_DATABASE_URL
- WITNESS_AUTHORITY_KEY_FILE
- WITNESS_AUTHORITY_KEY_ID

Owner public key:
- WITNESS_OWNER_PUBLIC_KEY
- WITNESS_OWNER_PUBLIC_KEYS

Control plane:
- loopback only, 127.0.0.1
- owner-only internal operations
- not customer-facing.

---

## 12. COMMERCIAL PRICING — DO NOT CHANGE WITHOUT EVIDENCE

Current source-of-truth pricing:

Free:
**$0**

Pro:
**$499 / repository / month**

Enterprise Shield:
**$1,499 / repository / month**

Protection Engine Add-on:
**$999 one-time**
Enterprise-only.

Current code source:
src/commercial-config.js

Historical prices such as:
- $299 Pro
- $999 Enterprise
- $599 Protection Engine

are stale/historical and must not reappear as current pricing.

Never change the current pricing without evidence and explicit business decision.

---

## 13. BILLING PROVIDER TRUTH

Lemon Squeezy is the current implemented provider candidate.

Reason:
- Stripe unavailable for this operational context;
- Paymob removed from live implementation;
- Lemon Squeezy selected as Merchant of Record candidate;
- Paddle is contingency/parallel evaluation only.

Important:
Lemon Squeezy store activation is now evidenced by the owner-received activation email on 2026-10-07.

This proves the store-activation/KYC approval step only.

It does NOT prove live-mode selection, live API key/webhook configuration, live product/variant IDs, real payment, authenticated webhook receipt, Authority fulfillment, Resend delivery, cancellation, or refund behavior.

Therefore:
**Never claim live Lemon billing is operational until Issue #142 evidence exists.**

---

## 14. BILLING / WEBHOOK SECURITY CONTRACT

Webhook defense matrix:

raw body
→ HMAC-SHA256
→ timing-safe compare
→ parse
→ exact event binding
→ store/plan/customer/repository/variant validation
→ idempotency
→ Authority/lease transition

No entitlement activation from browser success parameters.

Browser completion is informational only.

---

## 15. CHECKOUT ARCHITECTURE — CURRENTLY IMPLEMENTED BUT LIVE-GATED

Checkout service:
services/billing/checkout-service.js

Provider boundary:
services/billing/lemon-squeezy-checkout.js

Contract:
**witness-lemonsqueezy-checkout.v1**

Provider requirements:
- API key server-side only;
- exact Store ID;
- server-side variant resolution;
- HTTPS base URL;
- POST /v1/checkouts;
- customer email/name;
- bounded metadata;
- activation/license/customer/repository/plan binding;
- optional Protection Engine add-on metadata;
- fixed HTTPS redirect;
- bounded timeout;
- fail-closed provider errors;
- response must contain checkout ID + HTTPS checkout URL;
- no secrets in URL.

Prepared activation must exist BEFORE provider checkout creation.

Durable checkout claim prevents concurrent second provider call.

Exact checkout replay must reuse the durable prepared activation / existing checkout rather than generating another payment attempt.

Public checkout is still disabled until live activation config exists.

---

## 16. PUBLIC CHECKOUT SECURITY CONTRACT

Contract:
**witness-public-checkout.v1**

Public endpoint flow:

1. browser starts repository challenge;
2. server creates short-lived HMAC-bound challenge;
3. customer writes exact challenge file into a PUBLIC GitHub repo;
4. server verifies public repository content;
5. checkout request must present matching proof;
6. server derives opaque customerId / activationId;
7. plan/add-ons are resolved server-side;
8. durable activation is prepared;
9. Lemon checkout is created;
10. browser is redirected only to fixed HTTPS checkout completion;
11. payment itself stays provider-hosted;
12. entitlement is not activated from browser return;
13. only authenticated provider webhook fulfills Authority;
14. customer receives signed license attachment + secure download action.

Current public contract:
**PUBLIC REPOSITORY ONLY**

Private repositories are NOT supported by the current public proof contract.

---

## 17. CUSTOMER-FACING PUBLIC API CONTRACT

Files:
- api/checkout/challenge.js
- api/checkout/verify.js
- api/checkout.js
- api/license/status.js
- api/license/download.js

Public HTTP helper:
services/billing/public-http.js

Safety:
- bounded JSON body sizes;
- POST-only;
- origin / browser-context checks;
- no-store caching where required;
- stable X-Witness-Request-Id;
- friendly safe error messages;
- no stack trace leakage;
- no internal implementation details in customer-visible error text.

Customer errors now include a safe message plus request reference where appropriate.

Examples:
- browser-origin failure → “We could not verify this browser session…”
- rate limit → “There have been too many attempts…”
- repository mismatch → clear restart/reverify instruction
- expired challenge → restart verification instruction
- invalid download token → use latest license email
- provider outage → retry/contact support

Internal error codes may be preserved for machine support/debugging, but customer messaging must remain human-readable.

---

## 18. DISTRIBUTED RATE LIMITING — ISSUE #147

Issue:
**#147 — security: replace process-local public checkout rate limits with production-grade distributed enforcement**

Current reality:
process-local limiter exists and is useful as defense-in-depth.

It is NOT a complete production global abuse-control boundary in a multi-instance/serverless environment.

Selected production architecture:
- Vercel WAF as the distributed edge layer;
- one aggregate rule is the current WITNESS contract design; the actual Vercel plan and rule entitlement must be verified before activation;
- fixed window: 600 seconds;
- aggregate limit: 60 requests;
- counting key: client IP;
- matched paths: /api/checkout, /api/checkout/challenge, /api/checkout/verify, /api/license/status, /api/license/download;
- exceeded action: deny;
- existing endpoint-specific process-local limits remain as defense-in-depth.

Source-of-truth contract:
- docs/public-rate-limit-production.v1.json
- docs/public-rate-limit-production.v1.md
- tests/public-rate-limit-contract.test.js

Fresh local evidence:
- #147 contract tests: 3/3 PASS;
- public commercial security + #147 contract tests: 9/9 PASS;
- full serial Node suite after the addition: 465/465 PASS;
- git diff --check: PASS.

External verification is still OPEN/UNVERIFIED:
- direct Vercel firewall configuration could not be read or created through the connected Vercel API tooling;
- the authorized Windows machine does not currently have the `vercel` CLI installed;
- therefore no active Vercel WAF rule is claimed;
- burst and cross-instance/region evidence are still required.

Required:
- verify the actual production WAF rule;
- test burst/concurrency;
- test across multiple instances/regions where relevant;
- record actual aggregate behavior;
- keep in-process limiter as secondary layer;
- never put provider secrets or customer credentials in limiter state.

Do not close #147 based on local tests alone.

---

## 19. PRIVATE REPOSITORY VERIFICATION — ISSUE #145

Issue:
**#145 — commercial: implement authenticated private-repository checkout verification**

Current boundary:
private repository checkout is NOT supported publicly.

Implementation status:
A fail-closed GitHub App service boundary now exists on the continuation branch:
- services/billing/github-app-private-repository.js
- tests/github-app-private-repository.test.js
- docs/private-repository-checkout.v1.md
- .env.production.example

Draft PR:
#148 — feat: add fail-closed private repository proof boundary
Head:
d41f5828019cfc120659cd3996a5efdb9e06bba1
Base:
commercial/live-runtime-hardening-2026-10-07

Local evidence:
- private-repository focused suite: 17/17 PASS;
- full serial Node suite: 482/482 PASS, exit code 0;
- package safety: 209 files / 338 KB / safePublishSet=true;
- doctor: READY;
- syntax check: PASS;
- git diff --check: PASS.

Security boundary:
- GitHub App JWT is RS256 and short-lived;
- OAuth user authorization uses S256 PKCE;
- exact installation and App identity are verified;
- exact repository and private visibility are verified;
- installation access token is scoped to the exact repository ID and explicitly requests only contents:read + metadata:read;
- raw user/installation tokens are never returned in the proof;
- checkout state requires a durable single-use replay guard.

The service does not expose a customer route and does not enable private checkout.

Recommended design:
GitHub App, not customer-pasted PAT.

Required flow:
1. customer selects exact private repository;
2. short-lived signed checkout state;
3. customer installs/authorizes WITNESS GitHub App;
4. callback resolves authorized installation/user server-side;
5. server obtains short-lived GitHub access token;
6. token never reaches browser JS;
7. server reads bounded exact verification content;
8. server verifies repository identity;
9. server verifies installation/user authorization;
10. server verifies nonce, expiry and exact content;
11. only opaque proof reference is persisted;
12. proof is bound to same customer/repository/activation;
13. replay/conflict is rejected.

Required negative tests:
- wrong installation/account;
- repository mismatch;
- token substitution;
- expired checkout state;
- expired token;
- insufficient permission;
- revoked/uninstalled app;
- organization approval boundary;
- redirect/network failure;
- nonce/content mismatch;
- concurrent/replay;
- no raw token in logs/evidence/Authority metadata.

Do not claim private repo support until this has real GitHub App evidence.

---

## 20. CUSTOMER LICENSE EMAIL

Document:
docs/resend-license-delivery.md

Contract:
**witness-resend-license-delivery.v1**

Sender:
**WITNESS Engine <licensing@witness-engine.com>**

Provider:
Resend

Endpoint:
https://api.resend.com/emails

Idempotency:
Idempotency-Key = deliveryId

Requirements:
- sender domain verified;
- Resend API key server-side only;
- attachment support;
- exact signed witness-license.json;
- provider acceptance + message id;
- delivery provider outside Authority Core;
- no secrets in repo.

Current customer email quality:
- professional subject;
- HTML + text;
- plan;
- repository;
- license ID;
- validity;
- prominent secure download action;
- exact signed attachment;
- next steps;
- support link;
- no raw license JSON in visible body;
- customer-controlled repository text HTML-escaped.

Do not claim real email until Issue #141 passes real provider/mailbox evidence.

---

## 21. SUPPORT MAILBOX — ISSUE #136

Support address:
**support@witness-engine.com**

Code and website can prove that links point there.

Code CANNOT prove that the mailbox actually routes to the owner's operational destination.

Required:
- mailbox exists;
- active;
- inbound routing confirmed;
- controlled test message received;
- all customer links point to the same intended support address;
- no private mailbox credentials in repository.

Issue:
**#136 — ops: verify support mailbox routing before customer launch**

---

## 22. REAL RESEND VERIFICATION — ISSUE #141

Issue:
**#141 — ops: verify Resend sender and real license email receipt**

Required real evidence:
- witness-engine.com sender domain verified in Resend;
- approved sender configured;
- API key only in deployment secret store;
- controlled manual-license delivery;
- owner-controlled mailbox receipt;
- professional HTML/text;
- exact witness-license.json attachment;
- correct plan/repository/license ID/expiry;
- support address;
- delivery accepted/sent state;
- provider message ID recorded without secrets;
- exact replay remains idempotent.

No mock-only evidence should close this gate.

---

## 23. SECURE CUSTOMER DOWNLOAD

Customer page:
**site/license-download.html**

Current security intent:
- token is provided in URL fragment;
- URL fragment is immediately removed from browser address bar;
- Referrer-Policy no-referrer;
- secure status call;
- current Authority state re-check;
- human-readable summary;
- signed license download only after binding checks;
- raw JSON is not displayed by default;
- attachment remains the authoritative machine-readable license;
- download action records an Authority audit event;
- token is time-limited and bound to:
  - customer;
  - activation;
  - license;
  - repository.

Current download file:
**witness-license.json**

No unauthenticated license enumeration.

---

## 24. CUSTOMER DOWNLOAD TOKEN

Contract:
**witness-license-download-token.v1**

Properties:
- signed;
- time-limited;
- activation-bound;
- license-bound;
- customer-bound;
- repository-bound;
- token fingerprint can be safely logged;
- raw token must not be persisted in Authority metadata/logs when a fingerprint/reference is sufficient.

Current download endpoints:
- POST /api/license/status
- POST /api/license/download

Download must fail if:
- activation missing;
- activation binding wrong;
- license mismatch;
- customer mismatch;
- repository mismatch;
- delivery state not delivered;
- Authority license not active;
- Authority audit capability unavailable;
- token invalid/expired.

---

## 25. CUSTOMER CHECKOUT COMPLETION PAGE

Page:
**site/checkout/complete.html**

The page is intentionally conservative.

It states:
- browser return is not proof of payment;
- do not make another payment while confirmation is pending;
- only authenticated Lemon webhook can activate entitlement;
- WITNESS verifies payment, repo, plan, customer, entitlement and Authority state;
- customer receives exact signed attachment + secure download action.

Never display:
“Paid!”
“Activated!”
“Your license is ready!”
based only on browser redirect query parameters.

---

## 26. CUSTOMER-FACING WEBSITE / PROFESSIONAL EXPERIENCE

Main website:
**site/index.html**

Current customer-facing goals:

WITNESS must feel like:
- real;
- safe;
- clear;
- professional;
- predictable;
- auditable;
- commercially credible.

Current improvements:
- corrected customer-visible encoding;
- clean UTF-8;
- responsive navigation;
- mobile menu;
- no horizontal overflow;
- customer-focused hierarchy;
- proof snapshot;
- compatibility envelope;
- deep behavioral explanation;
- pricing truth;
- support path;
- legal navigation;
- conservative CTA behavior;
- customer proof-of-value framing.

The page intentionally avoids fake checkout links while live provider evidence is absent.

---

## 27. CUSTOMER-PROFESSIONAL REQUIREMENT — “BILLION %”

This is now a product engineering requirement.

Customer-visible behavior must include:

- no raw signed license JSON dumped into the email body;
- exact license as official attachment;
- secure download page;
- time-limited/repository/customer/license-bound download link;
- clear onboarding;
- safe human-readable errors;
- support references on important failures;
- no stack traces;
- no internal codes as the primary customer language;
- no deceptive payment-success messaging;
- no duplicate payment encouragement;
- no stale pricing;
- no stale provider claims;
- clean legal routes;
- sensitive page noindex where appropriate;
- correct UTF-8;
- mobile-friendly layout;
- no horizontal overflow;
- no unsupported private-repo claims;
- no unsupported universal compatibility claims;
- no unsupported ROI claims;
- support address consistency;
- recovery path whenever the customer hits an error.

Every customer-facing surface must answer:
“what happened?”
“what do I do next?”
“is my data/payment/license safe?”
“how do I get help?”
without forcing the customer to understand WITNESS internals.

---

## 28. CUSTOMER QA RESULTS

Latest completed customer browser QA:
**PASS 1/1**

Covered:
- desktop homepage;
- mobile homepage;
- Free flow;
- Pro flow;
- Enterprise flow;
- Getting Started;
- checkout confirmation;
- secure license recovery/download page;
- desktop/mobile navigation;
- zero horizontal overflow;
- no non-404 browser/page errors;
- legal routes;
- sensitive page indexing behavior.

One real customer-quality defect was caught:
**secure license download page lacked noindex/nofollow/noarchive.**

The test caught it.
It was fixed.
Browser smoke was re-run and passed.

This is the desired operating model:
**customer QA is allowed to fail, then forces the fix before release.**

---

## 29. LEGAL ROUTES

Target customer URLs:
- /terms
- /privacy
- /refund-policy

Source legal pages have current commercial/provider wording.

Important production mismatch historically observed:
live public legal pages still contained stale Paddle/pricing wording because production deployment lagged the corrected source.

Issue:
**#118**

Do not call live legal alignment complete until the exact production deployment is verified.

---

## 30. PRODUCTION DOMAIN / VERCEL — ISSUE #118

Vercel project:
**witness-engine-sales**

Project ID:
**prj_Dhl4efn1bOMIz0NGzOdfo5u6CWdM**

Team:
**team_OVPYuZ9zuxZDGlCxgq0FQ2i**

Domain:
**witness-engine.com**

Previous production deployment evidence:
old deployment was READY but built from an older commit.

Current source branch is not automatically production.

Vercel MCP access historically returned 403 for the team scope.
Do not blind-mutate production.

Issue:
**#118 — launch: align public domain with verified release deployment**

Required before launch:
1. exact approved release commit;
2. normal Vercel production promotion;
3. direct witness-engine.com verification;
4. Terms/Privacy/Refund verification;
5. pricing verification;
6. provider messaging verification;
7. launch-claim verification;
8. deployment ID + exact commit SHA recorded.

Do not deploy just to make source/live SHA agree.

---

## 31. REAL-WORLD CORPUS / JUICE SHOP

First controlled external target:
**OWASP Juice Shop v20.2.0**

Target commit:
**5658473cf8814459bf89000ce373b20ed0b4eb37**

Local URL:
**http://127.0.0.1:3000**

Authorization:
local-repository
permissions:
- read
- safe-exploration
- reproduction

Rules:
- no public demo probing;
- no exploitation;
- no destructive actions;
- no fabricated credentials.

Measured workflow:
guest searches for Apple Juice and sees consistent result.

Measured execution:
**ca0104c3-492c-417e-9bd2-79c48e70d003**

Business Truth run:
**85093f1e-c012-4f94-8fc6-445edf71bb7f**

Verified details:
- signed/verified proof PASS/EXPECTED;
- read-only API GET /api/Products;
- HTTP 200;
- data[0].name = Apple Juice (1000ml);
- bundle verified.

Fingerprints / IDs:
execution fingerprint:
**21fb4d5ee32bac13f0f0c63f5901485f660a436ef2b2fab16c8fa57db9bc9902**

application fingerprint:
**de596f485da0fcc493e8bf7cf7244feb948eabfbd570e8e3f50dfbed17e4f98e**

workflow:
**workflow-f7640623359618a5b8d2**

architecture evidence:
**d6583d9ea5b0ebea85ea55d4069c9554ec8501ebf717e671c4f959a974da6efe**

Measured scope:
- 1 page;
- 8 routes;
- 3 states;
- 18 actions inventoried;
- 1 safe action;
- 1 low finding;
- 0 blocked.

Separate r8/r9 repeatability runs:
- 1c6b4817-b1d8-4e31-a27e-ac353b501a8c
- b7b45f93-2072-49ba-a21e-ff2fae07b51e

Their result:
**REPEATABLE_WITH_BOUNDED_VARIANCE**

Their finding sets were stable/equal, but exact metrics varied.
Do not incorrectly attribute those run IDs to the Apple Juice workflow.

Customer value / ROI remains unproven.

---

## 32. JUICE SHOP PRs / ISSUES

PR #133:
controlled Juice Shop corpus workflow
- draft/open historically;
- manual-only controlled workflow;
- pinned target;
- local authorization;
- target-bound ephemeral license;
- publisher-authenticated evidence;
- one bounded non-destructive critical workflow;
- artifact upload;
- local npm test evidence previously 405/405;
- compatibility 10/10;
- diff check PASS.

PR #134:
register measured Juice Shop validation evidence
- adds docs/real-world-juice-shop-evidence.v1.md
- updates docs/real-world-corpus.v1.json
- explicitly says it predates current main and is not current-main release certification;
- customer value/economics unproven;
- repeatability not incorrectly attached to Apple search.

Issue #89:
closed as completed after execution infrastructure closure.

Issue #91:
**OPEN**
Requires manual GitHub Actions execution/upload path and evidence registration.

Issues #97 and #98:
candidate registry / diverse corpus research remain OPEN.

---

## 33. REAL-WORLD PROOF-OF-VALUE

Issue:
**#77 — feat: execute real-world proof-of-value program**

Core equation:
**CODE → AUTHORIZED REAL TARGETS → EVIDENCE → REPRODUCTION → CUSTOMER OUTCOME → COMMERCIAL LEARNING**

Corpus target:
approximately 8–12 initially, later 20+.

Required dimensions where possible:
- simple/server-rendered web;
- SPA;
- SSR/hydration;
- Vite-style;
- multi-page;
- SaaS dashboards;
- role-heavy B2B;
- ecommerce/marketplace;
- API-heavy;
- authorized cross-origin;
- stateful re-entry;
- localization/RTL;
- desktop/mobile browser modes;
- genuine manual-authenticated sessions;
- async/retry/eventual state.

Domain variety:
- ecommerce;
- SaaS;
- B2B operations;
- fintech-like sandbox;
- marketplace;
- subscription;
- admin/customer portals;
- booking-like;
- inventory-like.

Every engagement starts with:
- Application Card;
- exact authorization;
- exact scope;
- one critical workflow;
- Day 1 baseline;
- Day 2/3 WITNESS run;
- evidence bundle;
- customer outcome evaluation.

Commercial questions:
- what did WITNESS prove better?
- does outcome justify Pro $499?
- what justifies Enterprise $1,499?
- is Protection Engine $999 clearly valuable?
- what setup/trust/compatibility/message issue blocks purchase?

Possible outcome:
**BUY / PILOT / NO VALUE**

NO VALUE is valid evidence.

---

## 34. CUSTOMER VALUE PROOF CONTRACT

Customer-confirmed value must use structured evidence.

Do not claim ROI from:
- pages visited;
- actions counted;
- number of findings;
- test duration;
- coverage metrics alone.

A real value proof should connect:
customer problem
→ baseline process
→ WITNESS result
→ reproducibility
→ customer-confirmed usefulness
→ measurable outcome
→ commercial learning.

At least one concrete repeatable customer-level investigation outcome is required to justify Pro proof.

Enterprise proof should demonstrate:
- full causal proof;
- independent replay;
- deep archaeology;
- multi-persona collision;
- signed governance evidence.

Protection Engine proof:
- tied to critical workflow;
- deterministic decision;
- signed defense proof.

---

## 35. COMPATIBILITY CONTRACT

Compatibility must be measured, not inferred.

Current measured envelope includes target cases across:

Frontend:
- React;
- Vue;
- Next.js;
- Angular;
- exact React/Vite;
- exact Next.js cases.

Backend/API:
- NestJS;
- Node/API-only;
- Django;
- Rails;
- ASP.NET Core;
- Spring Boot.

Runtime/network:
- WebSocket;
- Service Worker;
- WebRTC;
- cross-origin;
- reverse proxy;
- CSP;
- distributed runtime;
- event-driven runtime.

Identity:
- synthetic OIDC;
- synthetic SAML.

Server cases:
- Rails 8.1.4 / Ruby 3.4.11;
- ASP.NET Core net9.0 / .NET 9;
- Spring Boot 4.1.1 / Java 21.

Current boundary:
- human-only auth gates remain blocked;
- native mobile/desktop unsupported by web scanner;
- no universal compatibility claim;
- provider-specific topologies narrower until directly measured.

---

## 36. REFUND ENTITLEMENT POLICY — PR #132 / ISSUE #120

Implemented policy in release candidate:

Full refund:
→ revoke associated future entitlement at Authority.

Final partial refund:
→ durable financial observation only; no Authority mutation.

Non-final / ambiguous / invalid / over-refunded:
→ fail closed.

Exact authenticated replay:
→ duplicate-safe.

Same identity with different authenticated content:
→ conflict.

Current entitlement truth:
→ online Authority / lease.

Offline-signed licenses:
→ cryptographically verifiable artifacts, but not evidence of current entitlement after refund.

Historical licenses/audit/evidence preserved.

Lemon event:
**subscription_payment_refunded** supported.

Lemon event:
**order_refunded** remains unsupported and must fail closed.

Targeted refund/billing/fulfillment evidence:
**34/34 PASS** on release-candidate branch.

Full Node suite previously:
**413/413 PASS** for refund branch.

Issue #120 stays OPEN because controlled real provider refund evidence is still required.

---

## 37. COMMERCIAL AUTOMATIC LIFECYCLE

Target end-to-end chain:

customer
→ repository proof
→ prepared activation
→ provider checkout
→ payment
→ authenticated provider webhook
→ Authority entitlement
→ license issuance
→ email delivery
→ secure download
→ exact replay idempotency
→ renewal
→ cancellation
→ refund
→ correct entitlement transition
→ preserved evidence.

No link in this chain is allowed to be inferred.

---

## 38. OWNERSHIP / BILLING / EMAIL SEPARATION

Authority Core:
owns entitlement truth.

Checkout provider:
creates payment session.

Webhook:
authenticates external billing event.

Fulfillment:
binds payment to prepared activation and delivers entitlement/license.

Email provider:
delivers customer communication.

Customer download endpoint:
provides secure recovery of exact signed artifact.

Browser:
never has authority over entitlement.

Owner Authorization:
controls exceptional/manual issuance only.

This separation must not be collapsed for convenience.

---

## 39. CURRENT LIVE ACTIVATION GATE

live-activation-gate.js explicitly requires configured production values.

Known requirements include:
- WITNESS_PUBLIC_SITE_URL=https://witness-engine.com
- live Lemon API configuration;
- exact Pro variant ID;
- exact Enterprise variant ID;
- exact Enterprise + Protection Engine variant ID;
- checkout challenge secret;
- license download secret;
- provider webhook secret;
- email provider configured as Resend;
- Resend sender identity;
- Resend API key present only in secret storage.

Secret strength / HTTPS requirements are enforced.

Public commercial endpoints must return a disabled/503 state until the gate is explicitly configured.

This is deliberate.

---

## 40. PUBLIC RATE LIMIT CURRENT LIMITS

Current process-local defense values include:

challenge:
10 requests / 10 minutes / client IP

verification:
20 requests / 10 minutes / client IP + token prefix

checkout:
5 requests / 10 minutes / client IP + repository + customer email

license status:
30 requests / 10 minutes / client IP + token fingerprint

license download:
10 requests / 10 minutes / client IP + token fingerprint

These are NOT a final distributed production policy.

---

## 41. CUSTOMER ERROR / RECOVERY PRINCIPLES

A customer error must be:
- understandable;
- specific enough to recover;
- non-sensitive;
- stable enough for support;
- linked to request reference where appropriate.

Never show:
- stack traces;
- provider API raw body;
- database error;
- secrets;
- signing details;
- internal network details;
- raw auth tokens;
- raw GitHub access tokens;
- raw payment secrets.

Support reference:
X-Witness-Request-Id
or payload requestId.

---

## 42. WEBSITE COPY TRUTH

Public messaging must not imply:
- live billing unless Issue #142 evidence exists;
- live email unless #141 evidence exists;
- mailbox routing unless #136 evidence exists;
- private repo support unless #145 evidence exists;
- distributed global rate limiting until #147 evidence exists;
- production deployment alignment until #118 evidence exists;
- customer ROI until value-proof evidence exists;
- universal compatibility;
- arbitrary causal automation.

Current pricing on source:
$499 / $1,499 / $999.

---

## 43. PRODUCTION LEGAL / SUPPORT / DOMAIN STATUS

Source is corrected.

Production historically lagged source.

Live domain:
witness-engine.com

Support:
support@witness-engine.com

Legal target:
- /terms
- /privacy
- /refund-policy

Do not confuse source correctness with live-site correctness.

---

## 44. OPEN ISSUES / GATES — CURRENT MASTER LIST

#147
Distributed production-grade rate limiting.
Status: OPEN / CONTRACTED LOCALLY, EXTERNAL VERIFICATION UNPROVEN.
Selected design: Vercel WAF aggregate edge rule + existing endpoint-specific in-process limits. The earlier contract assumed Hobby; the exact Vercel commercial plan entitlement is now tracked separately in #149 and must be verified before live sales.
Contract: docs/public-rate-limit-production.v1.json + docs/public-rate-limit-production.v1.md.
Local contract tests: 3/3 PASS.
External gate still required: active Vercel rule evidence + burst/concurrency + cross-instance/region evidence.
Gate: commercial/security hardening.

#145
Private repository GitHub App verification.
Status: OPEN / IMPLEMENTED SERVICE BOUNDARY, EXTERNAL VERIFICATION UNPROVEN.
Draft PR: #148, head d41f5828019cfc120659cd3996a5efdb9e06bba1.
Local focused suite: 17/17 PASS; full serial suite: 482/482 PASS.
Gate: real GitHub App registration + least-privilege permissions + controlled private-repository E2E evidence + replay/revocation evidence + compatibility record.

#144
Expose safe paid checkout initiation.
Status: OPEN historically, implementation substantially superseded by PR #146.
Do not prematurely close until the PR/integration relationship is reviewed.

#143
Secure customer license download UX.
Status: OPEN historically, implementation substantially superseded by PR #146.
Keep until PR merge/issue cleanup is explicitly performed.

#142
Controlled Lemon live checkout-to-license evidence.
Status: OPEN.
Gate: real provider/human approval.

#141
Real Resend sender + delivery receipt.
Status: OPEN.
Gate: real provider/mailbox evidence.

#138
Checkout to durable activation integration.
Status: OPEN historically, implementation substantially superseded by PR #140/#146.
Keep until merge/closure bookkeeping is done.

#136
Support mailbox routing verification.
Status: OPEN.
Gate: real inbound receipt.

#120
Refund entitlement policy / real provider evidence.
Policy is implemented.
Real provider evidence remains OPEN.

#118
Production domain / deployment / legal alignment.
Status: OPEN.
Gate: exact deployment + live verification.

#111
Hosted GitHub Actions platform blocker.
Status: OPEN.
External infrastructure/account issue.

#98
Real-world target candidate registry.
Status: OPEN.

#97
Diverse real-world corpus research.
Status: OPEN.

#91
Controlled Juice Shop evidence execution/upload path.
Status: OPEN.

#77
Real-world Proof-of-Value program.
Status: OPEN.
Commercial value remains unproven.

---

## 45. PR STATUS / CLEANUP RULES

PR #146:
OPEN, not merged.

PR #140:
OPEN, checkout initiation precursor.
Should eventually be superseded/closed only after #146 integration is accepted.

PR #137:
professional customer delivery precursor.
Should not be closed as superseded until successor #140/#146 integration is actually merged.

PR #130:
compatibility certification hardening.
Release-candidate branch contains its work.

PR #132:
refund entitlement policy.
Release-candidate branch contains its work.

PR #133 / #134:
Juice Shop corpus infrastructure/evidence.
Do not falsely treat as current-main release certification.

Do not close historical PRs/issues merely because a newer branch contains equivalent work. Perform explicit merge/supersede bookkeeping after the successor is accepted.

---

## 46. RELEASE-CANDIDATE BRANCH STRATEGY

Branch:
**integration/release-candidate-2026-10-07**

Purpose:
consolidate compatibility/refund/real-world/commercial hardening before main.

Rule:
main stays protected until:
- gates reviewed;
- hosted CI issue understood/cleared or explicitly accepted as external blocker;
- provider evidence;
- customer UX;
- private repo contract as required by product decision;
- distributed abuse enforcement;
- production deployment;
- legal/live verification;
- real customer proof.

Do not merge “because local tests pass.”

---

## 47. WHAT “DONE” MEANS FOR THIS PROJECT

A task is DONE only when the evidence required by its contract exists.

Examples:

Code feature:
implementation + unit/adversarial tests + relevant integration evidence.

Browser feature:
browser evidence, not just HTML grep.

Provider feature:
real controlled provider evidence.

Production feature:
direct production evidence after exact approved deploy.

Commercial value:
customer-confirmed outcome evidence.

Compatibility:
direct execution evidence for the exact target.

Support:
actual controlled mailbox receipt.

Refund:
actual controlled provider event + Authority transition evidence.

---

## 48. REQUIRED NEXT EXECUTION ORDER

The next operator should continue in this order unless new evidence changes priority:

### A. Preserve current worktree
Commit the two cross-origin hardening changes plus this handoff document after validating them.
Push the branch.
Re-check PR #146 head.

### B. Review PR #146 as a release candidate
Check diff, tests, contracts, customer surfaces, security boundaries.
Do not merge yet merely because local is green.

### C. Finish distributed rate limiting (#147)
Select a real production enforcement model.
Document exact semantics.
Test aggregate/burst/concurrency behavior.
Keep process-local layer as secondary.
Do not claim completion until directly verified.

### D. Finish private repository verification (#145)
Implement GitHub App path.
Do not ask customers for PATs.
Add negative tests.
Perform controlled private-repo end-to-end proof.
Record compatibility boundary.

### E. Real Resend (#141)
Verify sender domain.
Store key in deployment secret store.
Perform controlled owner-mailbox send.
Verify attachment, HTML/text, download link, delivery ID/message ID, replay behavior.

### F. Support mailbox (#136)
Send controlled test.
Confirm inbound routing.
Record only proof, no credentials.

### G. Real Lemon lifecycle (#142)
Only after explicit human approval:
checkout
→ actual payment
→ webhook
→ Authority
→ license
→ Resend
→ download
→ replay
→ cancel
→ refund.

Never fabricate any link.

### H. Production release (#118)
Only after release gate approval.
Deploy exact approved SHA.
Verify witness-engine.com directly.
Verify all legal pages and public copy.

### I. Real PoV (#77)
Use authorized targets.
Measure baseline.
Run WITNESS.
Measure concrete outcome.
Ask customer BUY/PILOT/NO VALUE.
Feed failures back into regression tests.

### J. Final full-system customer simulation
Run the complete customer journey from landing page to license use and recovery.
Treat every customer friction or ambiguity as an engineering defect until shown otherwise.

---

## 49. COMMANDS / VALIDATION ROUTINES

Working directory:
C:\Users\ahmed\Desktop\WITNESS\witness-engine-phase2

Basic:
git status --short --branch
git log -10 --oneline --decorate
git diff --check

Core:
npm test
npm run pack:check
npm run doctor

Targeted:
npm test -- --test-name-pattern='customer-facing|public error|cross-origin browser truth'

Browser:
Use the existing customer browser smoke workflow.
Do not call a page “Browser Verified” from static source inspection.

Package safety:
npm run pack:check

Production preflight:
npm run ops:post-launch-preflight

Proof build:
npm run ops:vercel-proof-build

Compatibility:
npm run test:compatibility
npm run test:compatibility-contract

Real-world:
Use controlled local/manual workflow only.

---

## 50. TEST COUNT INTERPRETATION

The latest verified full suite before the #147 contract addition:
**462 tests**
**462 pass**
**0 fail**
**0 skipped**
**0 cancelled**

The latest verified full suite after the #147 contract addition:
**465 tests**
**465 pass**
**0 fail**
**0 skipped**
**0 cancelled**

The latest verified full suite after the Lemon live preflight and current commercial security contract updates:
**490 tests**
**490 pass**
**0 fail**
**0 skipped**
**0 cancelled**

The latest focused commercial preflight/rate-limit contract selection:
**11 tests**
**11 pass**
**0 fail**

A targeted name-pattern run during handoff selected:
**100 tests**
**100 pass**

Do not confuse 100 targeted tests with total suite size.

If adding tests changes the total, state the new total exactly.

---

## 51. CUSTOMER-SAFE DOWNLOAD EMAIL RULE

Email body:
human-readable.

Attachment:
exact signed witness-license.json.

The attachment is the authoritative machine-readable artifact.

The email must not inline the raw JSON.

The secure download link is convenience/recovery, not a replacement for the signed attachment.

---

## 52. REAL MONEY / ENTITLEMENT BOUNDARY

Authority is the source of current entitlement truth.

A browser cannot activate entitlement.

A provider webhook must be authenticated.

A provider event must match:
- customer;
- repository;
- plan;
- variant;
- activation;
- billing reason;
- amount/currency where required.

Refund/cancel state must be deterministic.

Offline licenses can remain cryptographically valid while current online entitlement is revoked.

---

## 53. CUSTOMER DATA / SECRETS

Never log/store:
- GitHub access token;
- payment secrets;
- Resend API key;
- Lemon API key;
- private signing key;
- owner private key;
- raw secure download token unless explicitly necessary in transient memory.

Persist:
- opaque IDs;
- fingerprints;
- evidence references;
- provider IDs;
- non-sensitive correlation metadata.

---

## 54. “DO NOT LOSE ANYTHING” CHECKLIST

Before any reset/rebase/branch rewrite:

1. git status
2. git diff
3. identify every uncommitted file
4. preserve intentional changes
5. run focused tests
6. commit or stash intentionally
7. verify after operation
8. never delete generated evidence without confirming it is reproducible and intentionally ephemeral.

Before branch deletion:
- verify PR/issue relationship;
- verify successor contains all necessary changes;
- verify no uncommitted work;
- verify evidence artifacts are preserved.

---

## 55. COMMON FAILURE MODES TO AVOID

Bad:
“Vercel preview is green, so production is good.”

Correct:
“Preview is green; production remains separately gated.”

Bad:
“Checkout API exists, so billing works.”

Correct:
“Checkout integration is implemented and locally verified; live provider behavior remains unproven.”

Bad:
“Customer received the email in tests.”

Correct:
“Email generation/adapter tests pass; real provider receipt remains #141.”

Bad:
“Private repo supported.”

Correct:
“Public repo proof supported. Private repo remains #145.”

Bad:
“Rate limiting is production-grade.”

Correct:
“Process-local limiter is defense-in-depth; distributed enforcement remains #147.”

Bad:
“Juice Shop proves customer ROI.”

Correct:
“Juice Shop proves a controlled external compatibility/product-validation execution; customer value remains unproven.”

Bad:
“0 findings means no issues.”

Correct:
“0 confirmed findings in that bounded run; not a guarantee of absence.”

---

## 56. CUSTOMER COMMUNICATION STYLE

Public/customer language should be:
- calm;
- direct;
- respectful;
- non-alarming;
- specific;
- action-oriented.

Example:
“We could not verify this repository yet. Please add the temporary verification file and retry.”

Not:
“CHECKOUT_CHALLENGE_PROVIDER_ERROR at fetchRepository()”.

Support guidance:
ask for:
- repository;
- approximate time;
- request ID;
- non-sensitive context.

Never ask the customer to send:
- API keys;
- passwords;
- payment secrets;
- raw private credentials.

---

## 57. COMMERCIAL FUNNEL

Target funnel:

Free signal
→ Authorized Proof of Value
→ concrete customer result
→ customer confirms value
→ Pro / Enterprise

Do not optimize vanity metrics.

Early business target:
approximately 4–5 paying customers/month in owner planning.

This target is a business goal, not evidence of demand.

---

## 58. OPEN EXTERNAL DEPENDENCIES

External dependencies still capable of changing the release state:

- GitHub Actions hosted runner/account platform;
- Lemon Squeezy activation/KYC;
- Resend sender-domain verification;
- actual support mailbox routing;
- Vercel production deployment permissions;
- real customer authorized target access;
- GitHub App registration for private repositories;
- production rate-limit provider/configuration.

Never convert “we have the code” into “the dependency is operational.”

---

## 59. SOURCE OF TRUTH FILES TO REUSE

Commercial:
- src/commercial-config.js
- services/billing/live-activation-gate.js
- services/billing/github-app-private-repository.js
- services/billing/github-app-private-repository.js
- services/billing/checkout-service.js
- services/billing/lemon-squeezy-checkout.js
- services/billing/fulfillment.js
- services/billing/lemon-squeezy-adapter.js
- services/billing/resend-delivery.js
- services/billing/license-download-token.js
- services/billing/public-checkout.js
- services/billing/public-http.js
- services/billing/public-abuse-guard.js
- docs/public-rate-limit-production.v1.json
- docs/public-rate-limit-production.v1.md

Public API:
- api/checkout.js
- api/checkout/challenge.js
- api/checkout/verify.js
- api/license/status.js
- api/license/download.js

Customer pages:
- site/index.html
- site/checkout/complete.html
- site/license-download.html
- site/terms.html
- site/privacy.html
- site/refund-policy.html

Proof / compatibility:
- docs/compatibility-envelope.md
- docs/compatibility-matrix.v1.json
- docs/customer-proof-of-value.md
- docs/commercial-value-gate.md
- docs/target-control.md
- docs/value-proof-input.example.json
- docs/real-world-corpus.v1.json
- docs/real-world-juice-shop-evidence.v1.md

Commercial operations:
- docs/commercial-owner-control.md
- docs/resend-license-delivery.md
- docs/public-checkout-security.v1.md
- docs/public-rate-limit-production.v1.md
- docs/private-repository-checkout.v1.md

---

## 60. CURRENT CUSTOMER EXPERIENCE BASELINE

The intended customer journey is:

### Visitor
Landing page clearly explains:
what WITNESS does;
why evidence matters;
measured compatibility;
pricing;
support/legal.

### Free
Customer can install CLI and use the real documented path.
No fake in-browser scan.

### Paid
Customer selects plan.
Repository ownership/control is verified.
Activation is prepared.
Provider checkout is created server-side.
Browser redirects to provider.
No entitlement before webhook.

### Payment return
Customer sees a calm confirmation.
No false “paid/activated” claim.
No invitation to double-pay.

### Fulfillment
Authenticated webhook fulfills Authority.
Signed license is generated.
Customer email is sent.
Secure recovery link is included.

### Recovery
Customer opens secure page.
Page verifies current entitlement.
Customer downloads signed witness-license.json.
Download is audited.

### Problems
Customer gets human-safe message + support reference.
Never sees stack trace or secret.

---

## 61. CURRENT RELEASE CONFIDENCE — EXACTLY HOW TO INTERPRET IT

Current confidence is high for:
- local code correctness;
- commercial contract tests;
- customer browser UX;
- package safety;
- license/download binding;
- public checkout fail-closed behavior;
- evidence-driven messaging.

Current confidence is NOT yet enough for:
- live paid billing;
- real Resend receipt;
- real support-mailbox routing;
- production deployment alignment;
- private repository support;
- globally distributed abuse enforcement;
- customer-confirmed ROI;
- broad market compatibility claims.

That distinction must remain visible.

---

## 62. FINAL CONTINUITY INSTRUCTION TO THE NEXT CHAT

Start by saying, internally:

“I inherit WITNESS from this exact handoff. I do not restart discovery. I verify state first, preserve every uncommitted change, then continue the highest-priority unresolved gate.”

Then:

1. verify branch and HEAD;
2. verify worktree;
3. inspect the two cross-origin uncommitted changes if they are still present;
4. verify PR #146 current head;
5. verify hosted Actions issue #111;
6. continue from the execution order in section 48.

Do not ask the user to re-explain the project.
Do not ask them to resend the whole handoff.
Do not erase context by starting the work from scratch.

When a gate closes:
- record exact evidence;
- update issue/PR;
- update source-of-truth docs;
- add regression tests;
- re-run full suite;
- only then move to the next gate.

When a gate remains open:
- say why;
- preserve the implementation;
- avoid fake completion;
- move to the next independent workstream.

---

## 63. END-STATE WE ARE BUILDING TOWARD

The desired final system is:

**Customer**
→ professional landing page
→ clear plan choice
→ secure repository verification
→ durable activation
→ real provider checkout
→ authenticated payment webhook
→ Authority entitlement
→ signed license
→ real email receipt
→ secure download/recovery
→ local WITNESS verification
→ renewal/cancel/refund correctness
→ complete auditable evidence

And in parallel:

**Authorized Application**
→ ingestion
→ behavior graph
→ personas
→ safe exploration
→ business truth
→ contradiction analysis
→ causal analysis
→ counterfactual analysis
→ reachable invalid state proof
→ behavioral archaeology
→ release governance
→ customer value proof

Everything is evidence-backed.
Nothing is claimed merely because it exists in code.

---

## 64. HANDOFF INTEGRITY RULE

This document itself is not a substitute for Git state.

The canonical order of trust remains:
Git source + tests + evidence + provider/production records.

The handoff exists to preserve intent, known state, boundaries, and unfinished work between chats.

**If any later evidence contradicts this document, update the document rather than hiding the contradiction.**

---

## 65. ONE-LINE CONTINUATION SUMMARY

**WITNESS is locally strong and customer UX is deliberately professional; the Lemon Squeezy store is now activated, but PR #146 remains a release candidate and hosted CI, distributed rate limiting, private-repo proof, real Resend/support routing, real Lemon transaction/webhook/refund evidence, production deployment/legal alignment, and real customer value remain explicit gates.**

## 66. CONTINUATION CHECKPOINT - LEMON ACTIVATION + PRODUCTION SURFACE AUDIT

Observed 2026-10-07 after owner received Lemon Squeezy store activation email:

- Lemon Squeezy store WITNESS Engine is confirmed as activated by owner-provided provider email evidence.
- This is provider account/store activation evidence only.
- It does not by itself prove live mode is currently selected, live API key/webhook configured, live products/variants copied, a real charge, signed live webhook receipt, Authority fulfillment, Resend delivery, cancellation, or refund behavior.
- Official Lemon Squeezy going-live guidance requires a live-mode API key, live webhooks pointing to the production application, and live-mode products/variant IDs before the production integration can be considered ready.

Vercel production surface audit:

- Connected Vercel project: witness-engine-sales
- project id: prj_Dhl4efn1bOMIz0NGzOdfo5u6CWdM
- custom domain: witness-engine.com
- latest observed production deployment is a READY deployment from older main commit 7993df6db9dd44d9a62609b6c759fd2b2c7f1c88, not the current release-candidate branch.
- direct HTTPS checks to witness-engine.com returned HTTP 200 for /, but the current production deployment returned HTTP 404 for the new public commercial API paths: /api/checkout, /api/checkout/challenge, /api/checkout/verify, /api/license/status, /api/license/download.
- Therefore the current public domain is not proof of the release-candidate commercial API being deployed and must not be used as live billing evidence.
- visible Vercel production environment entries currently expose only the public proof JSON and public Ed25519 verification key; no production live billing secrets are visible. Hidden production env count reported 0 by the connected project-env API.
- local operator machine has no populated .env.production and no Authority private key in .witness-vault; Git ignore protects both locations.
- firewall read/write API attempts for the project both returned Vercel not-found. No WAF/rate-limit rule activation is claimed.

New launch gate:

- #149 tracks verification of the actual Vercel commercial hosting plan entitlement before live sales.
- #147 remains open: distributed edge rate limiting is contracted but not externally verified.
- #118 remains open: production-domain alignment to the approved release remains a separate gate.
- #142 remains open: controlled Lemon live checkout-to-license evidence remains a human approval gate.
- #141 remains open: real Resend sender/receipt evidence.
- #136 remains open: support mailbox routing evidence.
- #120 remains open: explicit refund entitlement policy decision + controlled provider evidence.
- #111 remains open: hosted GitHub Actions infrastructure/capacity blocker.

Safety rule:

Do not promote the current release-candidate to the public production domain or enable live paid checkout until the production secrets/Authority runtime, commercial hosting entitlement, distributed edge protection, real provider callback chain, and controlled payment evidence are all independently verified.


## 67. CURRENT LEMON + VERCEL OPERATOR GATE

### Lemon Squeezy — owner manual action now required

The WITNESS Engine store activation email has been received and recorded as provider account/store activation evidence.

Next provider-side steps:
1. Enter Live Mode.
2. Ensure Pro is $499 USD monthly.
3. Ensure Enterprise Shield is $1,499 USD monthly.
4. Ensure Protection Engine is $999 USD one-time and Enterprise-only.
5. Generate a Live API key. Never paste the key into chat.
6. Create the Live webhook pointing to https://witness-engine.com/api/webhooks/lemonsqueezy
7. Record the live Store ID and three live variant IDs in deployment secrets.
8. Store the live webhook signing secret in the deployment secret store. Never paste it into chat.

The new read-only Lemon preflight verifies store identity, USD currency, exact prices, subscription type, published state, and test-mode=false before any live transaction is attempted.

### Vercel — owner manual action now required

1. Open the Vercel team that owns witness-engine-sales.
2. Confirm the actual subscription/plan in Billing/Settings.
3. Because WITNESS is a paid commercial product, do not run the commercial sales surface under Hobby.
4. Record the observed plan without sharing credentials.
5. Configure the WITNESS aggregate WAF rate limit only after the exact approved production deployment is in place.

Live checkout remains a human approval gate under issue #142.


## 68. LATEST VERIFIED COMMIT CHECKPOINT

Continuation branch latest committed HEAD:
**51196b551e9904560c9790ddfba77077e1905269**

This checkpoint contains the private-repository proof boundary, Lemon Live read-only preflight, corrected Vercel commercial/rate-limit entitlement contract, and the latest continuity record.

Latest full local suite on this branch state: **490/490 PASS, 0 fail, 0 skipped, 0 cancelled, exit code 0**.
Latest focused commercial preflight/rate-limit suite: **11/11 PASS**.
Package safety: **210 files / 342 KB / safePublishSet=true**.
Doctor: **READY**.
Worktree was clean after validation.
