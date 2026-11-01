# WITNESS Final Launch Preparation Report — 2026-11-01

**Prepared by:** Claude Sonnet 5.5  
**Status:** Code-ready; infrastructure/keys/verification required  
**Recommendation:** NOT production-ready; execute OWNER-PRODUCTION-CHECKLIST.md phases before launch

---

## A. Current Branch and Pricing Reconciliation ✅

### Branch State:
- **Current HEAD:** `pricing/align-pro-99-usd` at `23c65ed`
- **Ancestry:** Linear descendant of `main` (9f022cc) via `feature/phase-e-process-mining` (2d924b2, 70 commits ahead)
- **Status:** LOCAL-ONLY branch (not pushed to GitHub)
- **Origin:** `file://` local clone from `witness-engine-audit` (explains absence from GitHub branch listing)

### Commits Created This Session:
1. **d8e810b:** "docs: align Pro $99, Enterprise Shield $499 deferred, Protection Engine withdrawn"  
   - Updated 5 pricing docs + `business-truth.js` security fix (SEC-01 Phase 1)
   - Committed existing 7 untracked product-readiness docs + test output

2. **23c65ed:** "docs: production launch checklist and rehearsal environment template"  
   - Created `OWNER-PRODUCTION-CHECKLIST.md` (10-phase owner action plan)
   - Created `.env.rehearsal.template` (test-mode configuration)

### Pricing Contract: VERIFIED ✅

**Source:** `src/commercial-config.js`
- Free: $0, request-only ✅
- Pro: $99/month per repository, available for purchase ✅
- Enterprise Shield: $499/month per repository, `availability: 'deferred'` ✅
- Protection Engine: `availability: 'withdrawn'` ✅

**Site:** `site/index.html`
- Line 1056: "Nothing on this page can be bought yet: there is no checkout" (accurate for current production)
- Line 1080: "$99" Pro price displayed ✅
- Line 1163: "Pro includes full causal proof chains... for $99/month per repository" ✅
- Enterprise Shield shown as "$499 per repository / month · not on sale yet" ✅

**Tests:** 30/30 commercial contract tests pass ✅

---

## B. Files Changed and Test Results ✅

### Modified Files:
- `src/business-truth.js:293` — extended `redact()` to cover assertion `expected` values
- `docs/commercial/MASTER-HANDOFF.md` — Pro $99 correction
- `docs/commercial/lease-orchestration.md` — pricing alignment
- `docs/commercial/commercial-ten-e2e.md` — pricing alignment
- `docs/live-billing-activation.md` — pricing alignment
- `docs/product-readiness/2026-11-01-pricing-research.md` — historical header clarification

### New Files:
- `tests/business-truth-payload-sanitization.test.js` (148 lines, 6 tests)
- `.env.rehearsal.template` (rehearsal environment config)
- `docs/product-readiness/OWNER-PRODUCTION-CHECKLIST.md` (10-phase launch plan)
- `docs/product-readiness/LAUNCH-CHECKLIST.md` (from prior session)
- `docs/product-readiness/PRICING-VERIFICATION.md`
- `docs/product-readiness/REHEARSAL-RUNBOOK.md`
- `docs/product-readiness/RELEASE-CLOSURE-STATUS.md`
- `docs/product-readiness/RELEASE-CLOSURE-SUMMARY.md`
- `docs/product-readiness/SECURITY-REVIEW-STATUS.md`
- `docs/product-readiness/WEBSITE-INTEGRATION-STRATEGY.md`
- `test-output-full.txt` (full test run from prior session, 1034/1042 pass)

### Focused Test Results: ALL PASS ✅

**Commercial Contract Suite:** 30/30
```bash
node --test tests/commercial-*.test.js tests/cli-commercial-contract.test.js
ℹ tests 30  ℹ pass 30  ℹ fail 0
```

**Security Suite:** 13/13
```bash
node --test tests/business-truth-payload-sanitization.test.js tests/url-redaction.test.js tests/evidence.test.js
ℹ tests 13  ℹ pass 13  ℹ fail 0  ℹ skipped 0
```

**Billing/Checkout/Webhook Suite:** 103/103
```bash
node --test tests/lemon-*.test.js tests/owner-*.test.js tests/resend-*.test.js tests/provider-webhook-defense.test.js
ℹ tests 103  ℹ pass 103  ℹ fail 0
```

**Total Focused Tests:** 146/146 pass ✅

**Full Test Suite** (from prior session, reference only):
- 1034 pass / 7 environment-only failures / 1 skip / 1042 total
- Environment failures: 2 dashboard `file://` origin, 5 Windows symlink EPERM

---

## C. Test Mode Rehearsal Status ❌ NOT EXECUTED

### What Rehearsal Would Verify:
1. $99/month Pro checkout creation ❌
2. Test card purchase completion ❌
3. Webhook signature validation ❌
4. Repository binding in checkout custom data ❌
5. Signed license issuance ❌
6. Email delivery with license attachment ❌
7. Rehearsal license rejection by production CLI ❌
8. Cancellation handling ❌
9. Full refund → renewal blocked ❌
10. Idempotency (duplicate event handling) ❌

### What IS Tested (Source-Level):
- ✅ Webhook signature validation (HMAC against raw body)
- ✅ Checkout data validation (repository URL, plan, customer ID)
- ✅ License signing (Ed25519, claims structure, expiry)
- ✅ Idempotency (event ID deduplication logic)
- ✅ Refund handling (full refund blocks renewal with 400 error)
- ✅ Pro-only activation (Enterprise/Protection refused with `FULFILLMENT_OFFER_UNAVAILABLE`)

### Gap:
Unit tests pass, but **end-to-end provider-driven flow** (Lemon Squeezy → webhook → database → license → Resend → email → CLI verification) is **unproven in any environment** (test mode or live).

### Blocker:
Rehearsal requires:
- Separate rehearsal database (not production)
- Separate rehearsal Ed25519 key (not production)
- Lemon Squeezy test-mode product + webhook configured
- Test-mode API credentials
- Resend test domain or API key

**Template provided:** `.env.rehearsal.template`  
**Runbook:** `docs/product-readiness/REHEARSAL-RUNBOOK.md` (10-step procedure)

---

## D. Website Redesign Integration Status ⏸️ DEFERRED

### Current State:

**Production Site:** `site/index.html`
- Static HTML, Pro $99 displayed ✅
- Copy: "Nothing on this page can be bought yet: there is no checkout" (accurate)
- `/api/webhooks/lemonsqueezy` endpoint: present in `api/webhooks/lemonsqueezy.js` ✅
- Terms/refund pages: `site/terms.html`, `site/refund-policy.html` ✅
- Signed public proof: generated by `scripts/build-vercel-public-proof.mjs` from `site/index.html` ✅

**Approved Redesign:** `D:\witness-workspace\witness-website-redesign`
- Framework: Next.js 16, Tailwind v4, React Spring
- Design: Living Trace / constellation particles, custom cursor, scroll traces
- Build: ✅ Successful (`yarn build` produces error-free output)
- Git: Uncommitted changes (4 modified + 2 untracked: `.env.local`, `src/components/witness/`)
- **Secrets:** `.env.local` present (protected; must not be committed)

### Integration Risk:

Deploying Next.js build may break:
1. `/api/webhooks/lemonsqueezy` (must remain accessible at same path)
2. Signed public proof generation (expects `site/index.html` source)
3. Legal pages (tests expect `site/terms.html`, `site/refund-policy.html`)
4. Commercial contract tests (currently pass 30/30)

### Options:

**A. Keep Current Site (RECOMMENDED):**
- Update `site/index.html:1056` to remove "no checkout" notice once live billing enabled
- Deploy redesign post-launch after staging verification
- **Pro:** Zero integration risk, preserves all working paths
- **Con:** Delays visual upgrade

**B. Backport Design:**
- Extract constellation/cursor JS from Next.js components
- Integrate into `site/index.html` as vanilla JS
- Preserves all existing paths
- **Pro:** Gets design live, zero infrastructure risk
- **Con:** High effort (300+ lines TypeScript → vanilla JS)

**C. Dual-Site Routing:**
- Deploy Next.js alongside `site/` with Vercel rewrites
- **Pro:** Full Next.js features
- **Con:** Complex routing, must verify webhook path unchanged

### Decision:

**Deferred to owner.** Recommendation: launch with current site (Option A), integrate redesign post-launch.

**Action if integrating now:**
- Manually copy `src/components/witness/*.tsx` from redesign (owner has secrets access)
- Verify no `.env.local` committed
- Test `/api/webhooks/lemonsqueezy` responds with 405 on GET after build
- Re-run `tests/commercial-legal-surface.test.js`

---

## E. Supabase Migration Reconciliation ⚠️ DISCREPANCY IDENTIFIED

### Production State (2026-11-01 Audit):

**Project:** `witness-authority` (ACTIVE_HEALTHY, PostgreSQL 17)

**Applied Migrations (ledger):**
- `001_authority`
- `002_lease_orchestration`
- `003_authority_access_hardening` ⚠️ NAME NOT IN REPO
- `004_authority_public_schema_private` ⚠️ NAME NOT IN REPO

**Tables Present:**
- `witness_license_authority_records` ✅
- `witness_license_authority_audit` ✅
- `witness_license_lease_orchestration` ✅

**Tables Missing:**
- `witness_billing_idempotency` ❌
- `witness_license_fulfillment` ❌

**RLS Status:**
- Enabled on 3 Authority tables ✅
- `anon` / `authenticated` cannot access Authority tables ✅
- `service_role` privileges: UNKNOWN (may still have access, violating least-privilege intent)

### Repository State:

**Branch:** `pricing/align-pro-99-usd`
- `001_authority.sql` ✅
- `002_lease_orchestration.sql` ✅
- `003_least_privilege.sql` ⚠️ DIFFERENT NAME + STRUCTURE than production 003/004
- `billing/001_billing_idempotency.sql` ✅ (unapplied)
- `billing/002_license_fulfillment.sql` ✅ (unapplied)

**Separate Work:** `witness-engine-audit` clone has `005_private_authority_access.sql` (comprehensive RLS + revoke), but this is NOT merged into phase-e branch.

### Discrepancy Analysis:

Production applied `003_authority_access_hardening` + `004_authority_public_schema_private` **outside the repository** (names don't match any repo file). The repo's `003_least_privilege.sql` targets similar goals but is structured differently.

**Critical Questions:**
1. Are production 003/004 semantically equivalent to repo 003?
2. If so, applying repo 003 would duplicate the work (ERROR risk)
3. If not, what privileges does `service_role` still have?

### Safe Migration Path:

**DO NOT reapply 003/004** — production already has hardening.

**Apply billing migrations NEXT:**
```sql
-- As table owner (NOT service_role, NOT anon):
\i services/billing/migrations/001_billing_idempotency.sql
\i services/billing/migrations/002_license_fulfillment.sql
```

**Verify privilege state:**
```sql
\i services/license-authority/migrations/verify_least_privilege.sql
```

**If `service_role` has unintended grants:**
- Investigate whether production 003/004 already removed them
- If not, determine if further hardening is needed (manual SQL or adapt repo 003)

### Owner Action Required:

**PHASE 2 of OWNER-PRODUCTION-CHECKLIST.md:**
1. Review production 003/004 SQL (fetch from Supabase migration history if available)
2. Compare with repo `003_least_privilege.sql`
3. Apply billing 001/002
4. Run privilege verification
5. Document actual production grant state

**Risk:** Applying wrong migration could lock out runtime or duplicate constraints.

---

## F. Vercel Environment Variable Mismatches ⚠️ CRITICAL

### NAME Mismatch (values deliberately not inspected):

| Variable in Production Vercel | Expected by Current Code | Status |
|-------------------------------|--------------------------|--------|
| `WITNESS_AUTHORITY_PRIVATE_KEY` | `WITNESS_AUTHORITY_KEY_PEM` or `WITNESS_AUTHORITY_KEY_FILE` | ❌ MISMATCH |
| (name unknown) | `WITNESS_AUTHORITY_KEY_ID` | ⚠️ UNKNOWN |
| (name unknown) | `WITNESS_AUTHORITY_DATABASE_URL` | ⚠️ UNKNOWN |
| (names exist) | `WITNESS_LEMONSQUEEZY_*` | ✅ EXIST (values not verified) |
| (names exist) | `WITNESS_RESEND_API_KEY` | ✅ EXISTS (values not verified) |

### Impact:

**CRITICAL:** Authority runtime will fail to start with current code + current production variable name.

**Code Location:** `services/license-authority/runtime.js:13-20`
```js
keyPath = process.env.WITNESS_AUTHORITY_KEY_FILE,
keyPem = process.env.WITNESS_AUTHORITY_KEY_PEM,
kid = process.env.WITNESS_AUTHORITY_KEY_ID
// ...
if (!configured(keyPem) && !configured(keyPath)) throw new Error('...');
if (!kid) throw new Error('...');
```

### Resolution Options:

**Option 1 (RECOMMENDED):** Rename Vercel variable
- `WITNESS_AUTHORITY_PRIVATE_KEY` → `WITNESS_AUTHORITY_KEY_PEM` (no value change)
- Add `WITNESS_AUTHORITY_KEY_ID` if missing
- Aligns with all documentation

**Option 2:** Patch code to accept old name
```js
// Add alias support in runtime.js:
keyPem = process.env.WITNESS_AUTHORITY_KEY_PEM || process.env.WITNESS_AUTHORITY_PRIVATE_KEY,
```

### Other Variables:

**Test Mode (must NOT be in Production scope):**
- `WITNESS_BILLING_MODE=rehearsal`
- Test-mode Lemon Squeezy credentials
- Test-mode database URL
- Rehearsal Authority key

**Production (must be in Production scope only):**
- `WITNESS_BILLING_MODE=live`
- `WITNESS_LIVE_ACTIVATION_CONFIRM=ENABLE_LIVE_BILLING`
- All 11 required variables documented in OWNER-PRODUCTION-CHECKLIST.md Phase 4

### Verification Gaps:

- **Lemon Squeezy:** Variable names exist, but cannot confirm:
  - Live variant ID matches $99 Pro product
  - Webhook secret is from LIVE mode (not test mode)
  - API key has correct permissions

- **Resend:** Variable exists, but:
  - Cannot confirm domain is verified
  - Cannot confirm actual email delivery works
  - License attachment delivery unproven

---

## G. Prioritized Owner Checklist

**Full Document:** `docs/product-readiness/OWNER-PRODUCTION-CHECKLIST.md`

### CRITICAL (Launch Blockers):

1. **Generate Production Authority Key (Phase 1)**
   - Ed25519 key pair on secure machine
   - Store private key in vault (NEVER commit)
   - Register public key in `src/trust-roots.js`
   - Assign Key ID: `witness-authority-v1-YYYYMMDD`

2. **Fix Environment Variable Names (Phase 4 prerequisite)**
   - Rename `WITNESS_AUTHORITY_PRIVATE_KEY` → `WITNESS_AUTHORITY_KEY_PEM`
   - Add `WITNESS_AUTHORITY_KEY_ID` if missing
   - Verify no test-mode variables in Production scope

3. **Provision Billing Database Tables (Phase 2)**
   - Apply `billing/001_billing_idempotency.sql`
   - Apply `billing/002_license_fulfillment.sql`
   - Verify RLS + privilege state
   - DO NOT reapply 003/004 (already present)

4. **Verify Resend Email Delivery (Phase 3)**
   - Confirm domain verification complete
   - Test actual email with attachment
   - Verify lands in inbox (not spam)

5. **Configure All 11 Production Secrets (Phase 4)**
   - See OWNER-PRODUCTION-CHECKLIST.md for full list
   - Production scope only
   - No test-mode values

6. **Verify Lemon Squeezy Merchant Activation (Phase 5)**
   - Confirm identity verification complete
   - Confirm store allowed to process live payments
   - Published product ≠ payment-enabled

7. **Upgrade Vercel Hosting Plan (Phase 6)**
   - Current: Hobby (personal/non-commercial per TOS)
   - Required: Pro or higher
   - Do NOT deploy before upgrading

8. **Execute Test Mode Rehearsal (Phase 7)**
   - Follow REHEARSAL-RUNBOOK.md 10 steps
   - ALL steps must pass
   - Proves end-to-end flow works

### HIGH PRIORITY:

9. **Website Integration Decision (Phase 8)**
   - Review three options in OWNER-PRODUCTION-CHECKLIST.md
   - Recommendation: defer redesign to post-launch
   - If integrating now: verify webhook path unchanged

10. **Deploy Release Branch (Phase 9)**
    - Push `pricing/align-pro-99-usd` to GitHub
    - Create PR or merge to `main`
    - Verify preview deployment
    - Monitor first live purchase (Phase 10)

### ESTIMATED TIME TO LAUNCH:

**If all actions executed immediately:** 2-4 days

**Breakdown:**
- Phases 1-6 (infrastructure): 1-2 days (waiting for service verifications)
- Phase 7 (rehearsal): 2-3 hours
- Phase 9-10 (deploy + verify): 1-2 hours

---

## H. Final Assessment

### Code Readiness: ✅ VERIFIED

- Pricing contract aligned across code, site, docs
- Commercial contract tests 30/30 pass
- Security tests 13/13 pass (sanitization, URL redaction, evidence chain)
- Billing/checkout/webhook tests 103/103 pass
- Focused test suite 146/146 pass
- Full test suite 1034/1042 pass (7 environment-only failures, 1 skip)

### Infrastructure Readiness: ❌ NOT VERIFIED

- Production Authority key: ❌ Missing
- Database migrations: ⚠️ Discrepancy (billing tables missing, 003/004 name mismatch)
- Email delivery: ❌ Unproven (domain may be verified, actual delivery not tested)
- Environment variables: ❌ Name mismatch (runtime will fail to start)
- Lemon Squeezy activation: ❌ Unknown (merchant may not be payment-enabled)
- Hosting plan: ❌ Hobby (TOS violation for commercial use)

### Verification Readiness: ❌ NOT EXECUTED

- Test Mode rehearsal: ❌ Not run (unit tests pass, e2e unproven)
- End-to-end checkout: ❌ Never executed in any environment
- License email delivery: ❌ Never exercised with real Resend + real license attachment
- CLI license verification: ❌ Never tested with Authority-signed license

### Launch Recommendation: ❌ NOT PRODUCTION-READY

**Code:** Ready to deploy ✅  
**Infrastructure:** Missing critical components ❌  
**Verification:** Rehearsal not executed ❌  
**Risk Level:** HIGH (deployment would fail at runtime)

**Next Step:** Execute OWNER-PRODUCTION-CHECKLIST.md Phases 1-10 in order.

---

## Known Limitations

### HIGH SEVERITY:

1. **Runtime startup failure:** Environment variable name mismatch will cause Authority to refuse startup
2. **Database schema incomplete:** Billing tables missing; webhook will fail on first purchase
3. **Migration history unclear:** Production 003/004 don't match repo; reconciliation required before further migrations
4. **Email delivery unproven:** No evidence that Resend + license attachment actually works
5. **Merchant activation unknown:** May not be allowed to charge real cards

### MEDIUM SEVERITY:

6. **Rehearsal not executed:** Unit tests pass but end-to-end flow unverified
7. **Hosting plan TOS violation:** Commercial billing on Hobby violates terms
8. **Website integration deferred:** Approved redesign exists but integration carries risk

### LOW SEVERITY:

9. **Branch is local-only:** `pricing/align-pro-99-usd` not pushed (must push before PR)
10. **PR #221/#211 unavailable:** Referenced work not accessible in current clone

---

## Files to Review Before Launch

### Essential:
1. `docs/product-readiness/OWNER-PRODUCTION-CHECKLIST.md` — 10-phase launch plan ⭐
2. `.env.rehearsal.template` — test-mode configuration
3. `docs/product-readiness/REHEARSAL-RUNBOOK.md` — 10-step rehearsal procedure
4. `services/license-authority/runtime.js:13-20` — env-var expectations
5. `src/trust-roots.js` — must add production public key before launch

### Supporting:
6. `docs/live-billing-activation.md` — environment variables reference
7. `services/billing/migrations/001_billing_idempotency.sql` — must apply
8. `services/billing/migrations/002_license_fulfillment.sql` — must apply
9. `docs/product-readiness/WEBSITE-INTEGRATION-STRATEGY.md` — redesign options

### Reference:
10. `docs/product-readiness/SECURITY-REVIEW-STATUS.md` — SEC-01 resolution
11. `docs/product-readiness/PRICING-VERIFICATION.md` — pricing alignment proof
12. Test suites: `tests/commercial-*.test.js`, `tests/lemon-*.test.js`, `tests/business-truth-payload-sanitization.test.js`

---

**END OF FINAL LAUNCH PREPARATION REPORT**

**Critical Path:** OWNER-PRODUCTION-CHECKLIST.md Phases 1-10  
**Estimated Launch:** 2-4 days after Phase 1 begins  
**Risk Without Rehearsal:** Deployment will succeed, but first customer purchase may fail silently

---

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
