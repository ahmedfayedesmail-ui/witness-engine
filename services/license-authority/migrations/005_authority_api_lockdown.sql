-- WITNESS Authority Data API lockdown + RLS v1
-- Rollout gate: apply only after migrations 001-004 are present.
-- This migration is intentionally fail-closed for a non-owner/non-BYPASSRLS executor.
-- It does NOT grant public API access. Authority tables remain private infrastructure.

BEGIN;

DO $$
DECLARE
  owner_name text;
  bypass_rls boolean;
BEGIN
  SELECT pg_get_userbyid(c.relowner)
    INTO owner_name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'witness_license_authority_records';

  SELECT COALESCE(rolbypassrls, false)
    INTO bypass_rls
  FROM pg_roles
  WHERE rolname = current_user;

  IF owner_name IS NULL THEN
    RAISE EXCEPTION 'AUTHORITY_RLS_ROLLOUT_SCHEMA_MISSING: witness_license_authority_records does not exist';
  END IF;

  IF current_user <> owner_name AND NOT bypass_rls THEN
    RAISE EXCEPTION
      'AUTHORITY_RLS_ROLLOUT_EXECUTOR_UNSAFE: migration executor must own Authority tables or have BYPASSRLS; current_user=% owner=%',
      current_user, owner_name;
  END IF;
END
$$;

ALTER TABLE public.witness_license_authority_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.witness_license_authority_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.witness_license_lease_orchestration ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.witness_billing_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.witness_license_fulfillment ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'witness_license_authority_records',
    'witness_license_authority_audit',
    'witness_license_lease_orchestration',
    'witness_billing_idempotency',
    'witness_license_fulfillment'
  ]
  LOOP
    IF EXISTS (
      SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = table_name
    ) THEN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', table_name);
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', table_name);
      END IF;
    END IF;
  END LOOP;
END
$$;

COMMIT;
