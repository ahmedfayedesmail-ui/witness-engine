-- WITNESS Authority least privilege v1
-- Private Authority database. Apply after 001_authority.sql, 002_lease_orchestration.sql,
-- billing/001_billing_idempotency.sql and billing/002_license_fulfillment.sql, as the role
-- that owns the tables. WITNESS, CI and the CLI never execute this automatically.
--
-- Access model: only the Authority runtime reads or writes these tables, through a server-side
-- connection (WITNESS_AUTHORITY_DATABASE_URL). No client role (PUBLIC, and on Supabase anon and
-- authenticated) needs any access. So:
-- - privileges for PUBLIC, anon and authenticated are revoked;
-- - row level security is enabled with no policies, which denies every role that is not the
--   table owner and has no BYPASSRLS, even if a broad grant is added again later.
-- The runtime must connect as the table owner (or a role with BYPASSRLS). RLS is not FORCEd,
-- so the owner keeps working. Check with verify_least_privilege.sql before and after applying.
-- Rollback: rollback_003_least_privilege.sql.

BEGIN;

-- Fail closed on schema drift (AUD-F-011): every table must exist before anything changes.
DO $$
DECLARE
  missing text[];
BEGIN
  SELECT array_agg(t) INTO missing
  FROM unnest(ARRAY[
    'witness_license_authority_records',
    'witness_license_authority_audit',
    'witness_license_lease_orchestration',
    'witness_billing_idempotency',
    'witness_license_fulfillment'
  ]) AS t
  WHERE to_regclass(t) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Authority schema drift: missing tables %. Apply the earlier migrations first.', missing;
  END IF;
END
$$;

ALTER TABLE witness_license_authority_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE witness_license_authority_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE witness_license_lease_orchestration ENABLE ROW LEVEL SECURITY;
ALTER TABLE witness_billing_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE witness_license_fulfillment ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  witness_license_authority_records,
  witness_license_authority_audit,
  witness_license_lease_orchestration,
  witness_billing_idempotency,
  witness_license_fulfillment
FROM PUBLIC;

-- anon and authenticated exist on Supabase; other databases may not have them. The audit
-- identity sequence is looked up rather than named, so a renamed sequence is still covered.
DO $$
DECLARE
  client_role text;
  audit_sequence text := pg_get_serial_sequence('witness_license_authority_audit', 'audit_id');
BEGIN
  IF audit_sequence IS NULL THEN
    RAISE EXCEPTION 'Authority schema drift: witness_license_authority_audit.audit_id has no identity sequence.';
  END IF;
  EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', audit_sequence);
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE witness_license_authority_records, witness_license_authority_audit, witness_license_lease_orchestration, witness_billing_idempotency, witness_license_fulfillment FROM %I', client_role);
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM %I', audit_sequence, client_role);
    END IF;
  END LOOP;
END
$$;

COMMIT;
