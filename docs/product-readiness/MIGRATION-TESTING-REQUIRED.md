# WITNESS Database Migration Testing — Owner Action Required

**Date:** 2026-11-01  
**Status:** MIGRATIONS PREPARED, TESTING BLOCKED (no database credentials)

---

## Migration Files Ready

### Billing Idempotency
**File:** `services/billing/migrations/001_billing_idempotency.sql`

**Tables:**
- `witness_billing_idempotency` — Lemon Squeezy webhook deduplication
  - PK: `idempotency_key`
  - Unique: `(event_id, event_hash)`
  - Status check: `processing | processed | failed`

### License Fulfillment
**File:** `services/billing/migrations/002_license_fulfillment.sql`

**Tables:**
- `witness_license_fulfillment` — Activation records
  - PK: `activation_id`
  - Unique: `license_id`
  - Status check: `prepared | fulfilled | delivered | cancelled`

### License Authority
**Files:**
- `services/license-authority/migrations/001_authority.sql`
- `services/license-authority/migrations/002_lease_orchestration.sql`
- `services/license-authority/migrations/003_least_privilege.sql`

---

## Testing Protocol (Owner Must Execute)

### Prerequisites
1. Isolated PostgreSQL instance (NOT production)
2. Supabase connection string: `postgresql://user:pass@host:5432/witness_rehearsal`
3. `psql` or Supabase Studio access

### Test Steps

**Step 1:** Create test database
```bash
createdb witness_rehearsal
```

**Step 2:** Run migrations in order
```bash
psql $DATABASE_URL -f services/license-authority/migrations/001_authority.sql
psql $DATABASE_URL -f services/license-authority/migrations/002_lease_orchestration.sql
psql $DATABASE_URL -f services/license-authority/migrations/003_least_privilege.sql
psql $DATABASE_URL -f services/billing/migrations/001_billing_idempotency.sql
psql $DATABASE_URL -f services/billing/migrations/002_license_fulfillment.sql
```

**Step 3:** Verify tables exist
```sql
\dt witness_*
```

**Expected output:**
- `witness_license_authority_records`
- `witness_license_authority_audit`
- `witness_license_lease_orchestration`
- `witness_billing_idempotency`
- `witness_license_fulfillment`

**Step 4:** Test idempotency constraint
```sql
INSERT INTO witness_billing_idempotency
  (idempotency_key, event_id, event_hash, provider, status, created_at, updated_at)
VALUES
  ('test-1', 'evt_123', 'hash_abc', 'lemonsqueezy', 'processed', NOW(), NOW());

-- This should FAIL (duplicate idempotency_key)
INSERT INTO witness_billing_idempotency
  (idempotency_key, event_id, event_hash, provider, status, created_at, updated_at)
VALUES
  ('test-1', 'evt_456', 'hash_xyz', 'lemonsqueezy', 'processed', NOW(), NOW());
```

**Expected:** Second insert rejected with `duplicate key value violates unique constraint`

**Step 5:** Test fulfillment unique constraint
```sql
INSERT INTO witness_license_fulfillment
  (activation_id, license_id, customer_id, plan, repo_url, status, record, created_at, updated_at)
VALUES
  ('act_1', 'lic_test', 'cust_1', 'pro', 'https://github.com/test/repo', 'fulfilled', '{}', NOW(), NOW());

-- This should FAIL (duplicate license_id)
INSERT INTO witness_license_fulfillment
  (activation_id, license_id, customer_id, plan, repo_url, status, record, created_at, updated_at)
VALUES
  ('act_2', 'lic_test', 'cust_1', 'pro', 'https://github.com/test/repo', 'fulfilled', '{}', NOW(), NOW());
```

**Expected:** Second insert rejected with `duplicate key value`

**Step 6:** Test CHECK constraints
```sql
-- This should FAIL (invalid status)
INSERT INTO witness_billing_idempotency
  (idempotency_key, event_id, event_hash, provider, status, created_at, updated_at)
VALUES
  ('test-invalid', 'evt_789', 'hash_bad', 'lemonsqueezy', 'unknown', NOW(), NOW());
```

**Expected:** Insert rejected with `violates check constraint`

**Step 7:** Cleanup
```bash
dropdb witness_rehearsal
```

---

## Status: BLOCKED

**Reason:** No PostgreSQL credentials available in this environment

**Required for production:**
- Execute all 7 test steps above
- Verify all constraints work as designed
- Capture full test output
- Document any failures

**Once testing complete:**
- Update this document with test results
- Mark MIGRATION-TESTING as ✅ COMPLETE in launch checklist
- Proceed with O7 (provision production database)

---

**DO NOT apply these migrations to production without completing isolated testing first.**
