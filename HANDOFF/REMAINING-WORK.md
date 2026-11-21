# REMAINING WORK — WITNESS Project

**Priority: Highest to Lowest**

---

## CRITICAL BLOCKERS

### 1. Authentication & Authorization Layer
**Status:** ❌ Not implemented  
**Files:** `src/server/auth/` (missing)  
**Impact:** Owner dashboard cannot verify users  
**External blocker:** Requires auth provider setup (OAuth, custom JWT, or similar)

### 2. Database Persistence Layer
**Status:** ❌ Not implemented  
**Files:** `src/server/repositories/` (missing), `src/server/db/` (missing)  
**Impact:** No query builders, ORM, or data access layer  
**External blocker:** Requires Prisma, TypeORM, or Drizzle setup  
**Database:** PostgreSQL migrations exist (6 migrations ready)

### 3. License Authority Implementation
**Status:** ⚠️ Schema only  
**Files:** `services/license-authority/` (migrations only)  
**Impact:** Cannot issue, activate, or revoke licenses  
**Required:** Query layer, license generation logic, activation flow

---

## HIGH PRIORITY

### 4. Lemon Squeezy Billing Integration
**Status:** ❌ Not implemented  
**Files:** `src/server/billing/lemon-squeezy.ts` (missing)  
**Impact:** Cannot process payments or generate fulfillment webhooks  
**Required:**
- Lemon Squeezy API client initialization
- Webhook handler and verification
- Fulfillment trigger on successful payment

### 5. Email Delivery Service
**Status:** ❌ Not implemented  
**Files:** `src/server/email/` (missing)  
**Impact:** Cannot send license activation, receipts, or notifications  
**Required:** Resend API integration, email templates

---

## MEDIUM PRIORITY

### 6. Test Suite Stabilization
**Status:** ⚠️ Import path issues  
**Files:** `tests/server-owner-helpers.test.js`  
**Issue:** `next/server` module not resolving in test environment  
**Action:** Fix module path or mock correctly; do not weaken tests

### 7. API Route Completion
**Status:** ⚠️ Routes exist, handlers incomplete  
**Files:**
- `src/app/api/owner/checkout/route.ts` → needs payment provider
- `src/app/api/owner/issue-license/route.ts` → needs license authority
- `src/app/api/owner/revoke-license/route.ts` → needs license authority
- `src/app/api/owner/retry-delivery/route.ts` → needs email service

### 8. Website Design Conflict
**Status:** ⚠️ 2 implementations preserved separately  
**Branches:**
- `feat/witness-website-redesign-owner-dashboard-20261121` (101 files, functional)
- `feat/living-trace-redesign-20261121` (35 files, artistic)
**Action:** Determine production target or implement feature flags for both

---

## LOWER PRIORITY

### 9. Advanced WITNESS Capabilities
**Status:** ⚠️ Framework exists, advanced features not verified  
**Features:**
- Behavioral causality (E0–E5)
- Counterfactual analysis
- Reachable invalid state detection
- Behavioral archaeology

### 10. CLI and Automation
**Status:** ❌ Not visible in current branches  
**Required:** CLI interface, scheduled runs, automation hooks

### 11. Evidence Dashboard
**Status:** ⚠️ Evidence framework exists, dashboard incomplete  
**Required:** Frontend for viewing evidence bundles, navigation, filtering

---

## EXTERNAL REQUIREMENTS (Blocked without credentials)

1. **Lemon Squeezy API key** → Enable payment processing
2. **Resend API key** → Enable email delivery
3. **Database credentials** → PostgreSQL connection
4. **Auth provider** → OAuth or custom JWT implementation
5. **Third-party scanning** → Authorization from scanned repositories

---

## TOTAL UNFINISHED ITEMS

| Category | Count | Severity |
|----------|-------|----------|
| **Critical blockers** | 3 | 🔴 High |
| **High-priority items** | 2 | 🟠 Medium-High |
| **Medium-priority** | 3 | 🟡 Medium |
| **Lower-priority** | 3 | 🔵 Low |
| **External blocks** | 5 | 🟣 Blocker |

---

## How to Prioritize

**To launch MVP:**
1. Implement auth layer
2. Implement persistence layer
3. Complete license authority
4. Integrate Lemon Squeezy
5. Fix test suite

**To reach production:**
6. Implement email service
7. Stabilize website design
8. Verify advanced capabilities
9. Build CLI/automation
10. Complete evidence dashboard

---

## Dependencies & Recommendations

- **Auth:** Recommend Clerk, Auth0, or custom JWT
- **ORM:** Recommend Prisma (matches existing migrations)
- **Email:** Recommend Resend (already referenced in code)
- **Payments:** Lemon Squeezy (already integrated route handlers)
- **Database:** PostgreSQL (migrations ready)

---

**Next step:** Read `HANDOFF/CLAUDE-ONBOARDING.md` for fresh Claude account guidance.
