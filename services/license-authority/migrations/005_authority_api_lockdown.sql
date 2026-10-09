-- WITNESS Authority Data API lockdown + RLS v1
-- Rollout gate: apply only after migrations 001-004 are present.
-- Only the confirmed table owner may apply this migration.
-- Authority tables are private infrastructure and are not granted to Data API roles.
-- The global function EXECUTE default is revoked for this owner because PostgreSQL's
-- built-in PUBLIC grant cannot be undone by a per-schema default ACL. Existing functions
-- are unchanged; future functions created by this owner in any schema are affected.

BEGIN;

DO $$
DECLARE
  owner_name text;
  missing_tables text[];
  mismatched_tables text[];
  required_tables CONSTANT text[] := ARRAY[
    'witness_license_authority_records',
    'witness_license_authority_audit',
    'witness_license_lease_orchestration',
    'witness_billing_idempotency',
    'witness_license_fulfillment'
  ];
BEGIN
  SELECT pg_get_userbyid(c.relowner)
    INTO owner_name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'witness_license_authority_records';

  IF owner_name IS NULL THEN
    RAISE EXCEPTION
      'AUTHORITY_RLS_ROLLOUT_SCHEMA_MISSING: witness_license_authority_records does not exist';
  END IF;

  IF current_user <> owner_name THEN
    RAISE EXCEPTION
      'AUTHORITY_RLS_ROLLOUT_EXECUTOR_UNSAFE: migration executor must be the Authority table owner; current_user=% owner=%',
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
      'AUTHORITY_RLS_ROLLOUT_SCHEMA_INCOMPLETE: required migrations 001-004 must be present; missing=%',
      array_to_string(missing_tables, ',');
  END IF;

  SELECT array_agg(c.relname ORDER BY c.relname)
    INTO mismatched_tables
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = ANY(required_tables)
    AND c.relkind IN ('r', 'p')
    AND pg_get_userbyid(c.relowner) <> owner_name;

  IF mismatched_tables IS NOT NULL THEN
    RAISE EXCEPTION
      'AUTHORITY_RLS_ROLLOUT_OWNER_MISMATCH: all Authority/Billing tables must share their expected owner; mismatched=%',
      array_to_string(mismatched_tables, ',');
  END IF;

  -- Per-schema REVOKE cannot undo a global default grant. Fail closed rather
  -- than silently applying a public-only lockdown over global table/sequence grants.
  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    LEFT JOIN pg_roles r ON r.oid = a.grantee
    WHERE d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = owner_name)
      AND d.defaclnamespace = 0
      AND (
        (
          d.defaclobjtype IN ('r', 'S')
          AND (a.grantee = 0 OR r.rolname IN ('anon', 'authenticated'))
          AND (
            (d.defaclobjtype = 'r' AND a.privilege_type = ANY(
              ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']::text[]
            ))
            OR
            (d.defaclobjtype = 'S' AND a.privilege_type = ANY(
              ARRAY['SELECT','UPDATE','USAGE']::text[]
            ))
          )
        )
        OR
        (
          d.defaclobjtype = 'f'
          AND r.rolname IN ('anon', 'authenticated')
          AND a.privilege_type = 'EXECUTE'
        )
      )
  ) THEN
    RAISE EXCEPTION
      'AUTHORITY_RLS_ROLLOUT_GLOBAL_DEFAULT_ACL_UNSAFE: remove unsafe global table/sequence grants and anon/authenticated function EXECUTE grants before rollout';
  END IF;

  -- Existing Supabase default ACLs grant newly-created public tables/sequences
  -- to Data API roles. Remove only PUBLIC/anon/authenticated defaults for the
  -- Authority object's owner; retain the separate backend service_role defaults.
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL PRIVILEGES ON TABLES FROM PUBLIC',
    owner_name
  );
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL PRIVILEGES ON SEQUENCES FROM PUBLIC',
    owner_name
  );

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL PRIVILEGES ON TABLES FROM anon',
      owner_name
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL PRIVILEGES ON SEQUENCES FROM anon',
      owner_name
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon',
      owner_name
    );
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL PRIVILEGES ON TABLES FROM authenticated',
      owner_name
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL PRIVILEGES ON SEQUENCES FROM authenticated',
      owner_name
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM authenticated',
      owner_name
    );
  END IF;

  -- PUBLIC's built-in default EXECUTE grant is global, so a per-schema REVOKE
  -- cannot remove it. Limit the global change to defaults for this owner role.
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC',
    owner_name
  );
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
  sequence_record record;
  protected_tables CONSTANT text[] := ARRAY[
    'witness_license_authority_records',
    'witness_license_authority_audit',
    'witness_license_lease_orchestration',
    'witness_billing_idempotency',
    'witness_license_fulfillment'
  ];
BEGIN
  FOREACH table_name IN ARRAY protected_tables
  LOOP
    -- Revoke PUBLIC independently of whether anon/authenticated roles exist.
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', table_name);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', table_name);
    END IF;
  END LOOP;

  -- RLS does not protect sequences. Lock down every serial/identity sequence
  -- owned by an Authority/Billing table as a separate privilege boundary.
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
      AND table_relation.relname = ANY (protected_tables)
  LOOP
    EXECUTE format(
      'REVOKE ALL ON SEQUENCE %I.%I FROM PUBLIC',
      sequence_record.sequence_schema, sequence_record.sequence_name
    );
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format(
        'REVOKE ALL ON SEQUENCE %I.%I FROM anon',
        sequence_record.sequence_schema, sequence_record.sequence_name
      );
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format(
        'REVOKE ALL ON SEQUENCE %I.%I FROM authenticated',
        sequence_record.sequence_schema, sequence_record.sequence_name
      );
    END IF;
  END LOOP;
END
$$;

COMMIT;
