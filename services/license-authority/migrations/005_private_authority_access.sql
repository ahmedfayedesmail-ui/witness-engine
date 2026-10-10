-- WITNESS private Authority Data API lockdown v1
-- Authority persistence is accessed through the private PostgreSQL runtime.
-- PostgREST roles must not read or mutate Authority or billing persistence.
-- No RLS policies are intentionally created: API roles have no table grants.
-- The trusted direct-DB runtime/table owner remains able to operate these tables.

BEGIN;

DO $witness$
DECLARE
  owner_name text;
BEGIN
  FOREACH owner_name IN ARRAY ARRAY[current_user, 'postgres'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = owner_name) THEN
      EXECUTE format(
        'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL PRIVILEGES ON TABLES FROM PUBLIC, anon, authenticated, service_role',
        owner_name
      );
      EXECUTE format(
        'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL PRIVILEGES ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role',
        owner_name
      );
    END IF;
  END LOOP;
END
$witness$;

ALTER TABLE public.witness_license_authority_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.witness_license_authority_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.witness_license_lease_orchestration ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.witness_billing_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.witness_license_fulfillment ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.witness_license_authority_records
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public.witness_license_authority_audit
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public.witness_license_lease_orchestration
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public.witness_billing_idempotency
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL PRIVILEGES ON TABLE public.witness_license_fulfillment
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL PRIVILEGES ON SEQUENCE public.witness_license_authority_audit_audit_id_seq
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
