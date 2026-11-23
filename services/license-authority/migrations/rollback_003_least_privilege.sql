-- Rollback for 003_least_privilege.sql. Disables row level security only.
-- It deliberately does not restore privileges for PUBLIC, anon or authenticated: those were the
-- broad grants the migration removed. Re-grant only to a named role that needs access.

BEGIN;

ALTER TABLE witness_license_authority_records DISABLE ROW LEVEL SECURITY;
ALTER TABLE witness_license_authority_audit DISABLE ROW LEVEL SECURITY;
ALTER TABLE witness_license_lease_orchestration DISABLE ROW LEVEL SECURITY;
ALTER TABLE witness_billing_idempotency DISABLE ROW LEVEL SECURITY;
ALTER TABLE witness_license_fulfillment DISABLE ROW LEVEL SECURITY;

COMMIT;
