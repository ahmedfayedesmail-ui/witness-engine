-- WITNESS Authority least privilege check. Read-only: run before and after
-- 003_least_privilege.sql. Every row should show rls_enabled = true, policies = 0 and
-- client_privileges empty. owner should be the role the Authority runtime connects as.

SELECT
  c.relname AS table_name,
  pg_get_userbyid(c.relowner) AS owner,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced,
  (SELECT count(*) FROM pg_policies p WHERE p.tablename = c.relname) AS policies,
  ARRAY(
    SELECT DISTINCT g.grantee || ':' || g.privilege_type
    FROM information_schema.role_table_grants g
    WHERE g.table_name = c.relname AND g.grantee IN ('PUBLIC', 'anon', 'authenticated')
    ORDER BY 1
  ) AS client_privileges
FROM pg_class c
WHERE c.relkind = 'r' AND c.relname IN (
  'witness_license_authority_records',
  'witness_license_authority_audit',
  'witness_license_lease_orchestration',
  'witness_billing_idempotency',
  'witness_license_fulfillment'
)
ORDER BY c.relname;

SELECT current_user AS connected_as, rolbypassrls AS bypasses_rls
FROM pg_roles WHERE rolname = current_user;
