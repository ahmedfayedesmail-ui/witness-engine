# WITNESS Production Launch Checklist — Owner Actions Required

**Date:** 2026-11-01  
**Branch:** `pricing/align-pro-99-usd` at d8e810b (local-only; must be pushed)  
**Status:** Code-ready; infrastructure, keys, and verification required

---

## Prerequisites Verified

✅ **Code:** Pricing aligned (Pro $99, Enterprise $499 deferred, Protection Engine withdrawn), checkout/webhook/fulfillment paths implemented, 30/30 commercial tests pass  
✅ **Security:** Evidence sanitizer in place, URL redaction tested  
✅ **Tests:** Focused billing/checkout/webhook suites 20/20 pass locally  
❌ **Infrastructure:** Production keys, database, email, live Lemon Squeezy activation missing

---

## CRITICAL: Environment Variable Name Mismatch

**Issue:** Production Vercel has `WITNESS_AUTHORITY_PRIVATE_KEY`, but current runtime expects `WITNESS_AUTHORITY_KEY_PEM` or `WITNESS_AUTHORITY_KEY_FILE`.

**Impact:** Authority runtime will fail to start with current code + current production variable name.

**Resolution:** Either:
1. **Rename** the Vercel variable `WITNESS_AUTHORITY_PRIVATE_KEY` → `WITNESS_AUTHORITY_KEY_PEM` (no value change), OR
2. **Patch code** to accept `WITNESS_AUTHORITY_PRIVATE_KEY` as an alias (2-line change in `services/license-authority/runtime.js`)

**Recommendation:** Rename the variable (option 1) to match documented convention across all docs.

---

## PHASE 1: Generate Production Authority Key (REQUIRED)

**Status:** ❌ BLOCKED — production key custody required

### Actions:

1. **Generate Ed25519 key pair on secure machine:**
   ```bash
   # Install sodium-plus or use another Ed25519 generator
   node -e "import('@stablelib/ed25519').then(m => {
     const {generateKeyPair} = m;
     const {publicKey, secretKey} = generateKeyPair();
     const pemPrivate = '-----BEGIN PRIVATE KEY-----\\n' + Buffer.from(secretKey).toString('base64') + '\\n-----END PRIVATE KEY-----';
     const pemPublic = '-----BEGIN PUBLIC KEY-----\\n' + Buffer.from(publicKey).toString('base64') + '\\n-----END PUBLIC KEY-----';
     console.log('PRIVATE (store securely):\\n', pemPrivate);
     console.log('\\nPUBLIC (register in trust root):\\n', pemPublic);
   })"
   ```

2. **Record Key ID:**
   - Format: `witness-authority-v1-YYYYMMDD` (e.g., `witness-authority-v1-20261101`)
   - Must be unique and never reused

3. **Store private key securely:**
   - Save to 1Password/vault
   - **NEVER commit to repository**
   - Set as Vercel secret (see Phase 4)

4. **Register public key:**
   - Add to `src/trust-roots.js` → `PRODUCTION_LICENSE_PUBLIC_KEYS` array:
     ```js
     {
       kid: 'witness-authority-v1-20261101',
       publicKeyPem: '-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----'
     }
     ```
   - Commit this change to the release branch

**Verification:**
- Private key: base64-decoded is 64 bytes (32-byte seed + 32-byte public)
- Public key: base64-decoded is 32 bytes
- Key ID matches the value that will be set in `WITNESS_AUTHORITY_KEY_ID`

---

## PHASE 2: Provision Supabase Production Database (REQUIRED)

**Status:** ❌ BLOCKED — migration reconciliation required

### Known State:

Production `witness-authority` (2026-11-01 audit):
- Applied: `001_authority`, `002_lease_orchestration`, `003_authority_access_hardening`, `004_authority_public_schema_private`
- Missing: `witness_billing_idempotency`, `witness_license_fulfillment` tables
- RLS enabled on 3 Authority tables
- `anon`/`authenticated` cannot access Authority tables ✅
- `service_role` still has privileges (may violate least-privilege intent)

### Migration Discrepancy:

- **Production ledger:** `003_authority_access_hardening` + `004_authority_public_schema_private` (names not in repo)
- **Repo:** `003_least_privilege.sql` (different name, similar intent)
- **Separate work:** `005_private_authority_access.sql` exists in `witness-engine-audit` clone (not merged)

### Required Actions:

1. **Do NOT reapply 003/004** — production already has hardening applied
2. **Apply billing migrations IN ORDER:**
   ```sql
   -- As table owner:
   \i services/billing/migrations/001_billing_idempotency.sql
   \i services/billing/migrations/002_license_fulfillment.sql
   ```
3. **Verify RLS + privilege state:**
   ```sql
   -- Run as table owner:
   \i services/license-authority/migrations/verify_least_privilege.sql
   ```
4. **If `service_role` has unintended grants:** investigate whether production 003/004 already removed them, or if further hardening is needed

**Migration Order Contract:**
1. Authority 001, 002
2. Authority 003 (already applied as `003_authority_access_hardening`)
3. Billing 001, 002 (apply now)
4. Authority 004 (already applied as `004_authority_public_schema_private`)

**Connection String:**
- Set as `WITNESS_AUTHORITY_DATABASE_URL` in Vercel (Production environment only)
- Runtime must connect as **table owner** (not `service_role`, not `anon`, not `authenticated`)
- Verify the Supabase pooler is set to **Transaction mode** for Vercel edge functions

---

## PHASE 3: Configure Resend Email (REQUIRED)

**Status:** ❌ BLOCKED — domain verification + actual delivery test required

### Actions:

1. **Verify domain in Resend:**
   - Add SPF, DKIM DNS records to `witness.dev`
   - Wait for verification (usually < 24 hours)

2. **Set Vercel secrets:**
   ```
   WITNESS_RESEND_API_KEY=<Resend API key>
   WITNESS_LICENSE_EMAIL_FROM=licenses@witness.dev
   ```

3. **Test actual delivery:**
   - Use Resend dashboard "Send Test Email" feature
   - Or run a local test script with the live API key
   - Confirm email arrives in inbox (not spam)

**⚠️ Gap:** Previous report claimed Resend was "verified," but **actual license-email delivery has not been independently proven**. Do not assume email works until a test email with a license attachment succeeds.

---

## PHASE 4: Configure Vercel Secrets (REQUIRED)

**Status:** ❌ BLOCKED — variable names must be corrected first

### Production Secrets (scope: Production environment only):

```bash
# === AUTHORITY ===
WITNESS_AUTHORITY_KEY_PEM=<private key PEM from Phase 1>
WITNESS_AUTHORITY_KEY_ID=witness-authority-v1-20261101
WITNESS_AUTHORITY_DATABASE_URL=<Supabase connection string from Phase 2>

# === BILLING ===
WITNESS_BILLING_MODE=live
WITNESS_LIVE_ACTIVATION_CONFIRM=ENABLE_LIVE_BILLING

# === LEMON SQUEEZY (LIVE MODE) ===
WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET=<live webhook signing secret>
WITNESS_LEMONSQUEEZY_API_KEY=<live API key>
WITNESS_LEMONSQUEEZY_STORE_ID=<store ID>
WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID=<live Pro variant ID>

# === EMAIL ===
WITNESS_RESEND_API_KEY=<from Phase 3>
WITNESS_LICENSE_EMAIL_FROM=licenses@witness.dev
```

### CRITICAL CORRECTIONS:

- **Remove or rename** `WITNESS_AUTHORITY_PRIVATE_KEY` (if it exists) → `WITNESS_AUTHORITY_KEY_PEM`
- If `WITNESS_AUTHORITY_KEY_FILE` exists, **remove it** (Vercel has no filesystem; use `_KEY_PEM`)

### Verification:

- Count: 11 required variables for live Pro-only billing
- No test-mode variables in Production scope
- No `_KEY_FILE` (impossible on Vercel)
- `WITNESS_UNLICENSED_DEV` must NOT be set

---

## PHASE 5: Configure Lemon Squeezy Live Mode (REQUIRED)

**Status:** ❌ BLOCKED — merchant activation status unknown

### Actions:

1. **Switch to LIVE MODE** in Lemon Squeezy dashboard
2. **Verify merchant activation:**
   - Check if identity verification is complete
   - Confirm store is allowed to process live payments
   - Published product ≠ live-payments-enabled

3. **Configure Pro product:**
   - $99/month recurring
   - Product ID: `witness-pro` (or keep existing)
   - **Copy the LIVE variant ID** (not test-mode variant)

4. **Keep Enterprise Shield + Protection Engine inactive:**
   - Do NOT create live variants for deferred/withdrawn offers
   - Checkout code refuses them with `FULFILLMENT_OFFER_UNAVAILABLE`

5. **Configure live webhook:**
   - URL: `https://witness.dev/api/webhooks/lemonsqueezy` (production domain)
   - Events: `subscription_created`, `subscription_updated`, `subscription_cancelled`, `subscription_resumed`, `order_refunded`
   - Copy **LIVE signing secret** (different from test mode)

**⚠️ Verification Gap:** Last audit did not confirm merchant activation or live-payment eligibility. A Published product may still be blocked from charging real cards.

---

## PHASE 6: Hosting Plan Upgrade (REQUIRED)

**Status:** ❌ BLOCKED — owner decision required

**Current:** Vercel Hobby (personal/non-commercial use per TOS)  
**Required:** Vercel Pro or higher for commercial transactions

### Actions:

1. Review Vercel pricing: https://vercel.com/pricing
2. Upgrade team to Pro plan ($20/month per user)
3. Do NOT deploy or enable live billing before upgrading

**Risk:** Operating commercial billing on Hobby violates TOS and may result in account suspension.

---

## PHASE 7: Execute Test Mode Rehearsal (REQUIRED)

**Status:** ❌ READY TO START (after Phases 1-4 rehearsal equivalents)

### Prerequisites:

- Separate rehearsal database created
- Separate rehearsal Ed25519 key generated
- Lemon Squeezy test-mode Pro product + webhook configured
- Test-mode Resend or separate email domain

### Procedure:

Follow `docs/product-readiness/REHEARSAL-RUNBOOK.md` step-by-step (10 steps):

1. Create Pro checkout ($99 test-mode)
2. Complete purchase with test card `4242 4242 4242 4242`
3. Verify webhook signature validation
4. Verify repository binding
5. Verify signed license issuance
6. Verify email delivery with license attachment
7. Verify rehearsal license rejected by production CLI
8. Exercise cancellation
9. Exercise full refund → renewal blocked
10. Verify idempotency (replay event → 409 or silent dedupe)

**Success Criteria:** All 10 steps pass with no failures

**Local Environment:** Use `.env.rehearsal.template` as starting point

**⚠️ Gap:** Rehearsal has NOT been executed. Unit tests pass, but end-to-end provider-driven flow is unproven.

---

## PHASE 8: Website Integration Decision (RECOMMENDED)

**Status:** ❌ PENDING — approved redesign exists but is not integrated

**Current State:**
- Production `site/index.html`: static, Pro $99, "no checkout yet"
- Separate Next.js redesign: `D:\witness-workspace\witness-website-redesign`, Living Trace design, uncommitted + `.env.local` secrets

**Risk:** Deploying the Next.js build may break:
- `/api/webhooks/lemonsqueezy` (must stay accessible)
- Signed public proof generation (`scripts/build-vercel-public-proof.mjs` expects `site/index.html`)
- Terms/refund pages (`site/terms.html`, `site/refund-policy.html`)

**Options:**

**A.** Keep current `site/index.html`, update "no checkout" copy once live (safest)  
**B.** Backport design to `site/index.html` (preserves everything, high effort)  
**C.** Dual routing with Vercel rewrites (complex, staging/preview recommended first)

**Recommendation:** Launch with current site (Option A), integrate redesign post-launch after staging verification.

**Actions:**

- If launching now: update `site/index.html:1056` to remove "no checkout" notice
- If integrating first: verify `/api/webhooks/lemonsqueezy` responds with 405 on GET after Next.js build

---

## PHASE 9: Deploy Release Branch (FINAL)

**Status:** ❌ BLOCKED — all above phases required first

### Pre-Deployment Checklist:

- [ ] All Phases 1-7 complete and verified
- [ ] Vercel upgraded to Pro plan
- [ ] All 11 production secrets set in Vercel (Production scope only)
- [ ] `WITNESS_AUTHORITY_PRIVATE_KEY` removed or renamed
- [ ] Public Authority key committed to `src/trust-roots.js`
- [ ] Rehearsal 10/10 passed
- [ ] Lemon Squeezy merchant activation confirmed

### Deployment:

1. **Push local branch:**
   ```bash
   git push origin pricing/align-pro-99-usd
   ```

2. **Create pull request** to `main` (or merge directly if owner-only)

3. **Verify Vercel preview deployment:**
   - Check `/api/health` responds
   - Check `/api/webhooks/lemonsqueezy` returns 405 on GET
   - Check `https://preview-domain.vercel.app/signed-public-proof.json` exists

4. **Merge to `main`** → triggers production deployment

5. **Verify production deployment:**
   ```bash
   curl https://witness.dev/api/health
   curl https://witness.dev/api/webhooks/lemonsqueezy  # expect 405
   curl https://witness.dev/signed-public-proof.json | jq .
   ```

---

## PHASE 10: First Live Purchase Verification (CRITICAL)

**Status:** ❌ WAITING — after deployment

### Procedure:

1. **Owner creates Pro checkout** via `witness-auth console` for a test repository
2. **Complete purchase with real payment method** (owner's own card, $99 charge)
3. **Monitor Vercel logs** for webhook delivery
4. **Verify database:** subscription + license records created
5. **Verify email:** license delivered to buyer's email
6. **Verify license file:** download attachment, inspect claims
7. **Verify CLI:** `witness verify-license --license-file <path>` accepts it

**Rollback Trigger:** If any step 1-7 fails, immediately:
- Set `WITNESS_BILLING_MODE=disabled` in Vercel
- Investigate logs
- Fix + redeploy before next purchase attempt

---

## Post-Launch Monitoring (7 Days)

- [ ] Monitor webhook errors (Vercel logs)
- [ ] Monitor email delivery failures (`witness_license_fulfillment` + Resend logs)
- [ ] Review first 5 customer purchases for issues
- [ ] Verify no unexpected refund/cancellation behavior
- [ ] Confirm revenue appears in Lemon Squeezy dashboard

---

## Known Limitations & Risks

### HIGH RISK:

1. **Migration discrepancy:** Production has `003/004_authority_access_*`, repo has `003_least_privilege`. Separate `005_private_authority_access` exists but unmerged. Manual reconciliation required.

2. **Authority key name mismatch:** Production Vercel variable name incompatible with current code. Must rename variable OR patch code before deployment.

3. **No rehearsal executed:** End-to-end test-mode checkout → webhook → license → email flow unproven.

4. **Merchant activation unknown:** Cannot confirm Lemon Squeezy live payments are enabled.

### MEDIUM RISK:

5. **Email delivery unproven:** Resend domain may be verified, but no evidence of actual license attachment delivery.

6. **Website integration deferred:** Approved redesign exists but risks breaking critical paths.

### LOW RISK:

7. **Pricing tests pass:** 30/30 commercial contract tests pass locally.

8. **Checkout code ready:** Pro-only activation gate, webhook signature verification, idempotency, refund handling all implemented and tested.

---

## Final Status: NOT PRODUCTION-READY

**Code:** ✅ Ready  
**Tests:** ✅ Passing (focused suites)  
**Infrastructure:** ❌ Missing (keys, database, email, live Lemon Squeezy)  
**Verification:** ❌ Rehearsal not executed  
**Hosting:** ❌ Hobby plan (TOS violation for commercial use)

**Estimated Time to Launch:** 2-4 days (if all owner actions executed immediately)

---

**Prepared by:** Claude Sonnet 5.5  
**Date:** 2026-11-01  
**Commit:** d8e810b (local-only; must be pushed)
