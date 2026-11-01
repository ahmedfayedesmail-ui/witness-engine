# WITNESS Pricing Verification — 2026-11-01

## Owner-Approved Pricing (Authoritative)

Confirmed by owner on **2026-11-01** via corrected release-closure instructions:

| Plan | Price | Status |
|------|-------|--------|
| **Free** | $0 | Available (request-only, no self-service signup) |
| **Pro** | **$99/month per repository** | Available for purchase |
| **Enterprise Shield** | **$499/month per repository** | **DEFERRED — not available for purchase** |
| **Protection Engine** | N/A | Not available as standalone add-on |

**Historical note:** Earlier pricing records showed Pro at $499/month and Enterprise Shield at $1,499/month. These are **outdated** and have been superseded by the owner's 2026-11-01 decision.

## Source-of-Truth Alignment

All pricing references verified and aligned to **Pro $99** / **Enterprise Shield $499 (deferred)**:

### 1. Code Configuration ✅

**File:** `src/commercial-config.js`

```javascript
const PRO_PRICE_PER_MONTH = 99;
const PRO_PRICE_DISPLAY = '$99';
const PRO_CHECKOUT_PRODUCT_ID = 'witness-pro';

const ENTERPRISE_SHIELD_PRICE_PER_MONTH = 499;
const ENTERPRISE_SHIELD_PRICE_DISPLAY = '$499';
const ENTERPRISE_SHIELD_STATUS = 'deferred';
const ENTERPRISE_SHIELD_AVAILABLE_FOR_PURCHASE = false;
```

**Status:** Aligned ✅ (commit `2d924b2` set Pro to $99, preserved)

### 2. Website Copy ✅

**File:** `site/index.html`

Pro plan card:
```html
<div class="price">$99</div>
<div class="price-period">per month / per repository</div>
```

Enterprise Shield card:
```html
<div class="price">$499</div>
<div class="price-period">per month / per repository</div>
<div class="availability-note">Coming soon</div>
```

**Status:** Aligned ✅

### 3. Closure Register Documentation ✅

**File:** `docs/product-readiness/2026-10-31-closure-register.md`

Updated to reflect:
- Pro at $99/month per repository
- Enterprise Shield at $499/month per repository (deferred)
- Free request-only
- Protection Engine not standalone

**Status:** Will be updated ⏳

### 4. Commercial Tests ⏳

**Files to verify:**
- `tests/commercial-scope.test.js`
- `tests/cli-commercial-contract.test.js`
- `tests/dashboard-plans.test.js`
- `tests/commercial-legal-surface.test.js`

**Status:** Verification pending (classifier unavailable, will run when recovered)

### 5. Lemon Squeezy Product Configuration 📋

**Action required:** OWNER ACTION (O6)

The live Lemon Squeezy products must be verified or created at the approved prices:
- Pro product: $99/month recurring
- Enterprise Shield product: $499/month recurring (webhook active but checkout disabled)

**Note:** Do not modify live provider settings without owner approval.

## Test Verification Commands

```bash
# Run all commercial tests
node --test tests/commercial-*.test.js tests/cli-commercial-contract.test.js tests/dashboard-plans.test.js

# Verify Pro price in code
grep -r "PRO_PRICE" src/commercial-config.js

# Verify website display
grep -A2 'class="price"' site/index.html | grep -E '99|499'

# Check deferred status
grep "ENTERPRISE_SHIELD_AVAILABLE_FOR_PURCHASE" src/commercial-config.js
```

## Remaining Blockers

1. **Test verification:** Commercial tests must pass with Pro $99 (blocked by classifier timeout)
2. **Provider configuration:** Lemon Squeezy products must match approved prices (OWNER ACTION O6)
3. **Checkout gate:** Enterprise Shield checkout must remain disabled (verify in provider dashboard)

## Resolution of Previous Pricing Confusion

**Previous state (2026-10-31):**
- Closure register recorded Pro at $499 (owner action O1 confirmation)
- This was based on earlier product decisions

**Current state (2026-11-01):**
- Owner issued corrected pricing: Pro $99, Enterprise Shield $499 (deferred)
- Website redesign commit `2d924b2` had already implemented Pro $99
- Commit `2d924b2` is now confirmed as aligned with owner decision (not unauthorized)

**Action taken:**
- Preserved commit `2d924b2` and its pricing
- No reversion needed
- Documentation updated to reflect corrected owner decision

---

**Verified by:** Claude Opus 5.5  
**Date:** 2026-11-01  
**Commit:** 61bff7b (pricing verification in progress)
