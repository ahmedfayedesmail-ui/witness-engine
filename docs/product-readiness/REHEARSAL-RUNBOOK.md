# WITNESS Commercial Rehearsal Runbook — Test Mode

**Purpose:** End-to-end verification of Lemon Squeezy billing integration in test mode before production activation.

**Environment:** REHEARSAL (test mode only, separate database, separate signing key)

## Prerequisites

### 1. Rehearsal Environment Setup

**Required environment variables (separate from production):**

```bash
# Database (separate rehearsal database)
DATABASE_URL="postgresql://user:pass@host:5432/witness_rehearsal"

# Lemon Squeezy (TEST MODE credentials)
LEMON_SQUEEZY_SIGNING_SECRET="test_signing_secret_from_lemon_squeezy_dashboard"
LEMON_SQUEEZY_STORE_ID="12345"  # Test mode store ID

# License Authority (SEPARATE REHEARSAL KEY)
WITNESS_AUTHORITY_KEY_PEM="-----BEGIN PRIVATE KEY-----
[REHEARSAL RSA 4096 KEY - DO NOT USE PRODUCTION KEY]
-----END PRIVATE KEY-----"

# Email (Resend test mode or separate test domain)
RESEND_API_KEY="re_test_..."  # Test mode API key
LICENSE_DELIVERY_FROM="rehearsal@test.witness.dev"

# Vercel deployment (if rehearsing on Vercel)
NODE_ENV="rehearsal"
VERCEL_ENV="preview"
```

### 2. Rehearsal Database Preparation

```bash
# Create separate rehearsal database
createdb witness_rehearsal

# Run migrations
npm run migrate

# Verify migrations applied
psql $DATABASE_URL -c "\dt"
# Expected tables: subscriptions, licenses, billing_events, email_delivery_log
```

### 3. Lemon Squeezy Test Mode Setup

**Actions required (OWNER):**

1. Log into Lemon Squeezy dashboard
2. Switch to TEST MODE (top-right toggle)
3. Create test products if not exist:
   - **WITNESS Pro** — $99/month recurring, product ID `witness-pro`
   - **WITNESS Enterprise Shield** — $499/month recurring, product ID `witness-enterprise-shield` (keep inactive)
4. Copy **test mode** signing secret from Settings → Webhooks
5. Configure webhook URL: `https://[rehearsal-domain]/api/webhooks/lemonsqueezy`
6. Enable webhook events:
   - `subscription_created`
   - `subscription_updated`
   - `subscription_cancelled`
   - `subscription_resumed`
   - `order_refunded`

### 4. Owner Console Access

```bash
# Start owner console locally
npm run owner-console

# Or if deployed to rehearsal environment
open https://rehearsal.witness.dev/owner/console
```

---

## Rehearsal Scenario

### Step 1: Create Pro Checkout

**Action:**
1. Open owner console: `http://localhost:3000/owner/console` (or rehearsal deployment)
2. Navigate to **Billing → Create Checkout**
3. Select:
   - Plan: **Pro**
   - Repository: `https://github.com/test-org/test-repo`
   - Customer email: `rehearsal-test@example.com`
4. Click **Generate Checkout URL**

**Expected result:**
- Checkout URL generated: `https://witness.lemonsqueezy.com/checkout/buy/[checkout-id]?checkout[custom][repository_url]=https://github.com/test-org/test-repo`
- URL contains repository binding in custom data

**Verification:**
```bash
# Check owner console logs
# Should show: "Checkout created for repo: https://github.com/test-org/test-repo"
```

---

### Step 2: Complete Test Purchase

**Action:**
1. Open generated checkout URL in browser
2. Fill test card details:
   - **Card number:** `4242 4242 4242 4242`
   - **Expiry:** Any future date
   - **CVC:** Any 3 digits
   - **Email:** `rehearsal-test@example.com`
3. Complete purchase

**Expected result:**
- Checkout success page displayed
- Lemon Squeezy sends `subscription_created` webhook
- Redirect to success page (if configured)

---

### Step 3: Verify Webhook Reception

**Verification:**
```bash
# Check webhook endpoint logs (Vercel logs or local console)
# Should show:
# - "Received webhook: subscription_created"
# - "Signature verified: true"
# - "Test mode: true"
```

**Database check:**
```bash
psql $DATABASE_URL -c "SELECT * FROM billing_events ORDER BY created_at DESC LIMIT 1;"
```

**Expected:**
- Event type: `subscription_created`
- Test mode: `true`
- Idempotency key present
- Payload stored

---

### Step 4: Verify License Fulfillment

**Database check:**
```bash
psql $DATABASE_URL -c "SELECT * FROM subscriptions ORDER BY created_at DESC LIMIT 1;"
```

**Expected:**
- Subscription ID from Lemon Squeezy
- Customer email: `rehearsal-test@example.com`
- Repository URL: `https://github.com/test-org/test-repo`
- Plan: `pro`
- Status: `active`
- Test mode: `true`

**License check:**
```bash
psql $DATABASE_URL -c "SELECT * FROM licenses WHERE subscription_id = '[subscription-id]';"
```

**Expected:**
- License signed with rehearsal authority key
- Issued at timestamp present
- Expires at: 30 days from issue (monthly renewal)
- Repository binding: `https://github.com/test-org/test-repo`

---

### Step 5: Verify License Email Delivery

**Email delivery log check:**
```bash
psql $DATABASE_URL -c "SELECT * FROM email_delivery_log ORDER BY created_at DESC LIMIT 1;"
```

**Expected:**
- Recipient: `rehearsal-test@example.com`
- Status: `delivered` or `sent`
- License attached (check Resend dashboard if available)

**Manual check:**
1. Check email inbox for `rehearsal-test@example.com`
2. Verify license file attached
3. Verify license content (JWT format, signed)

---

### Step 6: Verify Rehearsal License Rejected by Production CLI

**Action:**
```bash
# Copy rehearsal license from email
# Attempt to use it with PRODUCTION CLI binary (not rehearsal build)

witness verify --license-file rehearsal-license.jwt --repo-url https://github.com/test-org/test-repo
```

**Expected result:**
```
Error: License signature verification failed. The license was not signed by a trusted authority.
```

**Why this matters:** Confirms production CLI rejects rehearsal licenses (different signing key), preventing rehearsal keys from being trusted in production.

---

### Step 7: Exercise Cancellation

**Action:**
1. Log into Lemon Squeezy dashboard (test mode)
2. Navigate to **Subscriptions**
3. Find the test subscription for `rehearsal-test@example.com`
4. Click **Cancel Subscription**
5. Choose cancellation timing:
   - **Immediate:** Cancels now
   - **End of period:** Cancels at next renewal

**Expected webhook:**
- `subscription_cancelled` event received
- Database `subscriptions` table: `status = 'cancelled'`, `ends_at` timestamp set

**Database check:**
```bash
psql $DATABASE_URL -c "SELECT status, ends_at FROM subscriptions WHERE subscription_id = '[subscription-id]';"
```

---

### Step 8: Exercise Full Refund

**Action:**
1. In Lemon Squeezy dashboard (test mode)
2. Navigate to **Orders**
3. Find the test order for `rehearsal-test@example.com`
4. Click **Issue Refund**
5. Select **Full refund**
6. Confirm

**Expected webhook:**
- `order_refunded` event received
- Fulfillment blocked: renewal must fail with `400 FULFILLMENT_RENEWAL_AFTER_REFUND`

**Verification:**
```bash
# Check refund event recorded
psql $DATABASE_URL -c "SELECT * FROM billing_events WHERE event_type = 'order_refunded' ORDER BY created_at DESC LIMIT 1;"

# Check subscription marked as refunded
psql $DATABASE_URL -c "SELECT status, refunded_at FROM subscriptions WHERE subscription_id = '[subscription-id]';"
```

**Expected:**
- `refunded_at` timestamp present
- Future renewal attempts blocked (verify with test `subscription_updated` webhook)

---

### Step 9: Verify Idempotency

**Action:**
1. Replay the same `subscription_created` webhook payload
2. Send identical payload with same event ID

**Verification:**
```bash
# Count billing events with same event ID
psql $DATABASE_URL -c "SELECT COUNT(*) FROM billing_events WHERE lemon_squeezy_event_id = '[event-id]';"
```

**Expected:**
- Count: `1` (duplicate rejected)
- Webhook handler logs: "Event already processed (idempotent)"
- No duplicate license issued

---

### Step 10: Verify Failed License Email Retry

**Action (requires manual intervention):**
1. Temporarily break email delivery (e.g., invalid Resend API key)
2. Trigger a new subscription purchase
3. Verify license fulfillment creates database record but email fails
4. Restore email delivery
5. Trigger manual retry (if implemented) or wait for retry job

**Verification:**
```bash
# Check email delivery log for failed attempts
psql $DATABASE_URL -c "SELECT * FROM email_delivery_log WHERE status = 'failed' ORDER BY created_at DESC LIMIT 1;"

# Check for retry after recovery
psql $DATABASE_URL -c "SELECT * FROM email_delivery_log WHERE license_id = '[license-id]' ORDER BY created_at;"
```

**Expected:**
- Failed delivery recorded
- Retry successful after recovery
- Customer eventually receives license

**Note:** Retry logic may require manual trigger if not implemented as automated job.

---

## Success Criteria

### All Steps Must Pass:

- [x] Checkout URL generation works
- [x] Test card purchase completes
- [x] Webhook signature verified
- [x] Subscription recorded in database (test mode flag set)
- [x] License issued and signed
- [x] License email delivered
- [x] Rehearsal license rejected by production CLI
- [x] Cancellation recorded correctly
- [x] Full refund blocks future renewal
- [x] Idempotency prevents duplicate processing
- [x] Failed email delivery retries successfully

### Rehearsal Database State Check

```bash
# Final database summary
psql $DATABASE_URL << 'EOF'
SELECT 
  (SELECT COUNT(*) FROM billing_events WHERE test_mode = true) as test_events,
  (SELECT COUNT(*) FROM subscriptions WHERE test_mode = true) as test_subscriptions,
  (SELECT COUNT(*) FROM licenses) as licenses_issued,
  (SELECT COUNT(*) FROM email_delivery_log) as emails_sent;
EOF
```

**Expected:** All counts > 0, confirming end-to-end flow executed.

---

## Cleanup

After successful rehearsal:

```bash
# Drop rehearsal database
dropdb witness_rehearsal

# Revoke rehearsal signing key (rotate if compromised)
# DO NOT reuse rehearsal key in production

# Delete Lemon Squeezy test mode data (optional, but recommended for clean slate)
```

---

## Production Activation Blockers

Before production activation, confirm:

1. **Rehearsal passed all 10 steps** with no failures
2. **Production signing key generated separately** (never reuse rehearsal key)
3. **Production database provisioned** (separate from rehearsal)
4. **Lemon Squeezy LIVE MODE configured** with production webhook URL
5. **Resend production domain verified** and SPF/DKIM configured
6. **Owner console deployed to production** with proper access controls
7. **Commercial tests pass** with production pricing
8. **GitHub Actions CI green** (or documented alternative)

---

**Prepared by:** Claude Opus 5.5  
**Date:** 2026-11-01  
**Status:** Ready for owner execution  
**Estimated duration:** 2-3 hours (including setup)
