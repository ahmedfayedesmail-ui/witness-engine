-- WITNESS private Authority Data API lockdown v1
-- Apply only after migrations 001-004 are present.
-- The private tables are accessed through the direct PostgreSQL runtime, not PostgREST.
-- RLS is enabled without FORCE; the verified table owner remains the backend access path.
-- This migration is not run automatically by WITNESS.

BEGIN;

DO $witness$
DECLARE
  owner_name text;
  owner_oid oid;
  missing_tables text[];
  mismatched_tables text[];
  missing_roles text[];
  required_tables CONSTANT text[] := ARRAY[
    'witness_license_authority_records',
    'witness_license_authority_audit',
    'witness_license_lease_orchestration',
    'witness_billing_idempotency',
    'witness_license_fulfillment'
  ];
  api_roles CONSTANT text[] := ARRAY['anon', 'authenticated', 'service_role'];
BEGIN
  SELECT pg_get_userbyid(c.relowner), c.relowner
    INTO owner_name, owner_oid
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'witness_license_authority_records'
    AND c.relkind IN ('r', 'p');

  IF owner_name IS NULL THEN
    RAISE EXCEPTION
      'AUTHORITY_API_LOCKDOWN_SCHEMA_MISSING: witness_license_authority_records does not exist';
  END IF;

  IF current_user <> owner_name THEN
    RAISE EXCEPTION
      'AUTHORITY_API_LOCKDOWN_EXECUTOR_UNSAFE: migration executor must be the Authority table owner; current_user=% owner=%',
      current_user, owner_name;
  END IF;

  SELECT array_agg(required.table_name ORDER BY required.table_name)
    INTO missing_tables
  FROM unnest(required_tables) AS required(table_name)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = required.table_name
      AND c.relkind IN ('r', 'p')
  );

  IF missing_tables IS NOT NULL THEN
    RAISE EXCEPTION
      'AUTHORITY_API_LOCKDOWN_SCHEMA_INCOMPLETE: migrations 001-004 must be present; missing=%',
      array_to_string(missing_tables, ',');
  END IF;

  SELECT array_agg(c.relname ORDER BY c.relname)
    INTO mismatched_tables
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = ANY(required_tables)
    AND c.relkind IN ('r', 'p')
    AND c.relowner <> owner_oid;

  IF mismatched_tables IS NOT NULL THEN
    RAISE EXCEPTION
      'AUTHORITY_API_LOCKDOWN_OWNER_MISMATCH: all five private tables must share the Authority table owner; mismatched=%',
      array_to_string(mismatched_tables, ',');
  END IF;

  SELECT array_agg(role_name ORDER BY role_name)
    INTO missing_roles
  FROM unnest(api_roles) AS expected(role_name)
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = expected.role_name);

  IF missing_roles IS NOT NULL THEN
    RAISE EXCEPTION
      'AUTHORITY_API_LOCKDOWN_ROLES_MISSING: expected Supabase Data API roles are absent: %',
      array_to_string(missing_roles, ',');
  END IF;

  -- Fail closed if global default table/sequence grants exist. A schema-local
  -- REVOKE cannot undo a global ACL, so an unexpected global grant needs a
  -- separate, reviewed remediation rather than being silently masked here.
  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    LEFT JOIN pg_roles r ON r.oid = a.grantee
    WHERE d.defaclrole = owner_oid
      AND d.defaclnamespace = 0
      AND d.defaclobjtype IN ('r', 'S')
      AND (a.grantee = 0 OR r.rolname = ANY(api_roles))
      AND (
        (d.defaclobjtype = 'r' AND a.privilege_type = ANY(
          ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']::text[]
        ))
        OR
        (d.defaclobjtype = 'S' AND a.privilege_type = ANY(
          ARRAY['SELECT','UPDATE','USAGE']::text[]
        ))
      )
  ) THEN
    RAISE EXCEPTION
      'AUTHORITY_API_LOCKDOWN_GLOBAL_DEFAULT_ACL_UNSAFE: remove unsafe global table/sequence grants before rollout';
  END IF;

  -- An explicit global default EXECUTE grant to API roles cannot be undone by
  -- a schema-local REVOKE. Require a separately reviewed cleanup rather than
  -- silently modifying privileges across every schema.
  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    JOIN pg_roles r ON r.oid = a.grantee
    WHERE d.defaclrole = owner_oid
      AND d.defaclnamespace = 0
      AND d.defaclobjtype = 'f'
      AND r.rolname = ANY(api_roles)
      AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION
      'AUTHORITY_API_LOCKDOWN_GLOBAL_FUNCTION_ACL_UNSAFE: remove global default EXECUTE grants for API roles before rollout';
  END IF;

  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL PRIVILEGES ON TABLES FROM PUBLIC, anon, authenticated, service_role',
    owner_name
  );
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL PRIVILEGES ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role',
    owner_name
  );
  -- PostgreSQL grants EXECUTE to PUBLIC on new functions by default. Remove
  -- that global default for this owner, then remove schema-local API-role
  -- function grants without changing privileges on existing functions elsewhere.
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC',
    owner_name
  );
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role',
    owner_name
  );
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

DO $witness$
DECLARE
  sequence_record record;
BEGIN
  FOR sequence_record IN
    SELECT DISTINCT
      sequence_namespace.nspname AS sequence_schema,
      sequence_relation.relname AS sequence_name
    FROM pg_class AS sequence_relation
    JOIN pg_namespace AS sequence_namespace
      ON sequence_namespace.oid = sequence_relation.relnamespace
    JOIN pg_depend AS dependency
      ON dependency.classid = 'pg_class'::regclass
     AND dependency.objid = sequence_relation.oid
     AND dependency.refclassid = 'pg_class'::regclass
     AND dependency.deptype IN ('a', 'i')
    JOIN pg_class AS table_relation
      ON table_relation.oid = dependency.refobjid
    JOIN pg_namespace AS table_namespace
      ON table_namespace.oid = table_relation.relnamespace
    WHERE sequence_relation.relkind = 'S'
      AND sequence_namespace.nspname = 'public'
      AND table_namespace.nspname = 'public'
      AND table_relation.relname = ANY (ARRAY[
        'witness_license_authority_records',
        'witness_license_authority_audit',
        'witness_license_lease_orchestration',
        'witness_billing_idempotency',
        'witness_license_fulfillment'
      ])
  LOOP
    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON SEQUENCE %I.%I FROM PUBLIC, anon, authenticated, service_role',
      sequence_record.sequence_schema, sequence_record.sequence_name
    );
  END LOOP;
END
$witness$;

COMMIT;
