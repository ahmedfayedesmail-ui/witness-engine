-- Retired. This file was an earlier draft of the Authority schema and drifted from the
-- migrations: its audit key was `id` while the store orders by `audit_id`, and it lacked the
-- license-id and length constraints. Applying it would create tables the store cannot use.
--
-- The schema of record is the ordered migration set:
--   services/license-authority/migrations/001_authority.sql
--   services/license-authority/migrations/002_lease_orchestration.sql
--   services/billing/migrations/001_billing_idempotency.sql
--   services/billing/migrations/002_license_fulfillment.sql
--   services/license-authority/migrations/003_least_privilege.sql
--
-- Running this file fails on purpose so the old definition cannot be applied by mistake.

DO $$
BEGIN
  RAISE EXCEPTION 'postgres-schema.sql is retired; apply services/license-authority/migrations/ in order instead.';
END
$$;
