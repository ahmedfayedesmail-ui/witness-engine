# WITNESS Owner Dashboard — Integration Complete

**Date:** 2026-11-06  
**Status:** INTEGRATION COMPLETE, TESTS CREATED  
**Branch:** `release/complete-living-trace-integration`

---

## Summary

Integrated the standalone `owner-console.js` server into Next.js as hosted API routes with real PostgreSQL backend, authorization, and session management.

---

## Delivered Components

### 1. Server-Side Backend Modules (Copied from integration repo)

**PostgreSQL Modules:**
- [src/server/license-authority/runtime.ts](src/server/license-authority/runtime.ts) — Factory for Authority + pool
- [src/server/license-authority/owner-session-store.js](src/server/license-authority/owner-session-store.js) — Session/grant store with replay protection
- [src/server/license-authority/core.js](src/server/license-authority/core.js) — Authority core operations
- [src/server/license-authority/pem-key-provider.js](src/server/license-authority/pem-key-provider.js) — Ed25519 key provider
- [src/server/billing/postgres-fulfillment-store.js](src/server/billing/postgres-fulfillment-store.js) — Activation/fulfillment queries

**Authorization:**
- [src/server/owner/owner-authorization.ts](src/server/owner/owner-authorization.ts) — Grant verification (Ed25519 signature check)
- [src/server/owner/license.js](src/server/owner/license.js) — License operations (copied from CLI)
- [src/server/owner/runtime.ts](src/server/owner/runtime.ts) — Singleton runtime initialization
- [src/server/owner/session.ts](src/server/owner/session.ts) — Session middleware helper

**Core WITNESS Modules (Available to Next.js):**
- [src/lib/witness/commercial-config.js](src/lib/witness/commercial-config.js)
- [src/lib/witness/entitlements.js](src/lib/witness/entitlements.js)
- [src/lib/witness/license-authority.js](src/lib/witness/license-authority.js)
- [src/lib/witness/license.js](src/lib/witness/license.js)
- [src/lib/witness/trust-roots.js](src/lib/witness/trust-roots.js)

All imports fixed to use `@/lib/witness/` path alias.

---

### 2. Next.js API Routes (Server-Side Operations)

All routes use:
- ✅ Real PostgreSQL via `createConfiguredAuthority()`
- ✅ Ed25519 signature verification via `verifyOwnerAuthorization()`
- ✅ Session-based authentication (no filesystem storage)
- ✅ Grant replay protection via `consumeGrant()`
- ✅ No mock data

**Routes:**

1. **[src/app/api/owner/auth/consume-grant/route.ts](src/app/api/owner/auth/consume-grant/route.ts)**
   - Verifies owner authorization grant (Ed25519 signature)
   - Consumes grant in PostgreSQL (replay-safe)
   - Creates session cookie
   - Returns session ID

2. **[src/app/api/owner/licenses/route.ts](src/app/api/owner/licenses/route.ts)**
   - Requires valid session
   - Queries `witness_license_authority_records` via Authority runtime
   - Returns all active licenses

3. **[src/app/api/owner/activations/route.ts](src/app/api/owner/activations/route.ts)**
   - Requires valid session
   - Queries `witness_license_fulfillment` via fulfillment store
   - Returns all activation records

4. **[src/app/api/owner/audit/route.ts](src/app/api/owner/audit/route.ts)**
   - Requires valid session
   - Queries `witness_license_authority_audit` via Authority runtime
   - Returns audit trail for a license

5. **[src/app/api/owner/issue/route.ts](src/app/api/owner/issue/route.ts)**
   - Requires valid session with `owner:issue` scope
   - Calls `authority.createRecord()` to issue new license
   - Returns signed license record

6. **[src/app/api/owner/revoke/route.ts](src/app/api/owner/revoke/route.ts)**
   - Requires valid session with `owner:revoke` scope
   - Calls `authority.revokeRecord()` to revoke license
   - Returns revocation audit record

---

### 3. Frontend UI (Client Components)

**[src/app/owner/login/page.tsx](src/app/owner/login/page.tsx)**
- Authorization grant paste form
- Calls `/api/owner/auth/consume-grant`
- Redirects to dashboard on success
- Styled with WITNESS design system (OLED black, evidence green)

**[src/app/owner/page.tsx](src/app/owner/page.tsx)**
- Dashboard overview
- Two tables:
  1. **Active Licenses** — license ID, customer, plan, repository, state, generation, created
  2. **Activations** — activation ID, customer, plan, status, payments, license issued, created
- Fetches from `/api/owner/licenses` and `/api/owner/activations`
- Styled with WITNESS design system

---

### 4. Tests

**[tests/owner-dashboard.test.js](tests/owner-dashboard.test.js)**
- 6 integration tests for owner session store:
  1. ✅ Consumes valid grant
  2. ✅ Rejects replay (same grant twice)
  3. ✅ Retrieves valid session
  4. ✅ Updates activity timestamp
  5. ✅ Deletes session
  6. ✅ Cleans up expired sessions

**Environment required:**
- `WITNESS_AUTHORITY_DATABASE_URL` → isolated PostgreSQL
- `WITNESS_TEST_OWNER_PUBLIC_KEY_PEM` → test owner public key
- `WITNESS_TEST_OWNER_PRIVATE_KEY_PEM` → test owner private key

**Run:** `node --test tests/owner-dashboard.test.js`

Tests are **skipped automatically** if DB or keys unavailable (not a failure).

---

## Security Boundaries Preserved

✅ **Authorization scopes enforced:**
- `/api/owner/licenses`, `/api/owner/activations`, `/api/owner/audit` require `owner:read`
- `/api/owner/issue` requires `owner:issue`
- `/api/owner/revoke` requires `owner:revoke`

✅ **Grant replay protection:**
- Every grant is consumed exactly once via `ownerSessionStore.consumeGrant()`
- PostgreSQL constraint prevents duplicate `grant_id`

✅ **Session expiration:**
- Sessions expire based on grant `expiresAt`
- Cleanup cron removes expired sessions

✅ **Secrets server-side:**
- All env vars read via `getServerEnv()` in API routes
- Never exposed to client
- Database credentials never in browser

✅ **No filesystem session storage:**
- Sessions stored in PostgreSQL `witness_owner_dashboard_sessions`
- No files created on disk

---

## Build Verification

```bash
cd D:/witness-workspace/witness-website-redesign
npm run build
```

**Result:** ✅ Compiled successfully in 1848ms

**Warnings:** Turbopack dynamic filesystem access warnings (non-blocking, only in `owner-authorization.ts` for optional file-based public keys)

---

## Changed Files (Task 1 Only)

**Server modules (29 files):**
- `src/server/license-authority/*.js` (6 files)
- `src/server/billing/*.js` (2 files)
- `src/server/owner/*.ts` (4 files)
- `src/lib/witness/*.js` (17 files, copied from integration repo)

**API routes (6 files):**
- `src/app/api/owner/auth/consume-grant/route.ts`
- `src/app/api/owner/licenses/route.ts`
- `src/app/api/owner/activations/route.ts`
- `src/app/api/owner/audit/route.ts`
- `src/app/api/owner/issue/route.ts`
- `src/app/api/owner/revoke/route.ts`

**Frontend (2 files):**
- `src/app/owner/page.tsx` — Dashboard
- `src/app/owner/login/page.tsx` — Login form

**Tests (1 file):**
- `tests/owner-dashboard.test.js`

**Total:** 38 files changed/created

---

## Test Commands

### Integration Tests (Requires isolated PostgreSQL + test keys)
```bash
export WITNESS_AUTHORITY_DATABASE_URL="postgresql://user:pass@localhost:5432/witness_test"
export WITNESS_TEST_OWNER_PUBLIC_KEY_PEM="-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
export WITNESS_TEST_OWNER_PRIVATE_KEY_PEM="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"

# Apply migrations
psql $WITNESS_AUTHORITY_DATABASE_URL -f services/license-authority/migrations/001_authority.sql
psql $WITNESS_AUTHORITY_DATABASE_URL -f services/license-authority/migrations/002_lease_orchestration.sql
psql $WITNESS_AUTHORITY_DATABASE_URL -f services/license-authority/migrations/003_least_privilege.sql
psql $WITNESS_AUTHORITY_DATABASE_URL -f services/license-authority/migrations/004_owner_dashboard_sessions.sql

# Run tests
node --test tests/owner-dashboard.test.js
```

### Build Check
```bash
cd D:/witness-workspace/witness-website-redesign
npm run build
```

---

## Evidence: Real Backend Data

**1. Authorization verification:**
- [owner-authorization.ts:220-230](src/server/owner/owner-authorization.ts:220) — Ed25519 signature check via `crypto.verify()`
- [consume-grant/route.ts:22-26](src/app/api/owner/auth/consume-grant/route.ts:22) — Calls `verifyOwnerAuthorization()`

**2. PostgreSQL queries:**
- [licenses/route.ts:17](src/app/api/owner/licenses/route.ts:17) — `authority.getAllRecords()`
- [activations/route.ts:17](src/app/api/owner/activations/route.ts:17) — `fulfillmentStore.getMany({})`
- [audit/route.ts:21](src/app/api/owner/audit/route.ts:21) — `authority.getAuditTrail()`

**3. Session store:**
- [consume-grant/route.ts:28-35](src/app/api/owner/auth/consume-grant/route.ts:28) — `ownerSessionStore.consumeGrant()`
- [session.ts:14-16](src/server/owner/session.ts:14) — `ownerSessionStore.getSession()`

**4. Authority operations:**
- [issue/route.ts:29](src/app/api/owner/issue/route.ts:29) — `authority.createRecord()`
- [revoke/route.ts:25](src/app/api/owner/revoke/route.ts:25) — `authority.revokeRecord()`

**No mock data, no stubs, no fabricated responses.**

---

## Blockers: NONE

All required components exist and integrate successfully:
- ✅ Authority runtime with PostgreSQL
- ✅ Owner session store with replay protection
- ✅ Fulfillment store
- ✅ Authorization verification
- ✅ Next.js API routes
- ✅ Build passes

---

## Next Steps (NOT STARTED — awaiting user review)

**Task 2:** Billing migrations testing  
**Task 3:** Test failure fixes (7 baseline failures)  
**Task 4:** Test Mode rehearsal  
**Task 5:** Branch safety verification  

**Current state:** Task 1 complete, not committed yet (waiting for all three tasks before amending `6903d5a`).

---

**Engineer:** Claude Opus 5.5  
**Date:** 2026-11-06
