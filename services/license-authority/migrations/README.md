# WITNESS Authority persistence migrations

This directory is the canonical migration lineage for the private WITNESS Authority PostgreSQL database.

Apply migrations in lexical order:

1. `001_authority.sql`
2. `002_lease_orchestration.sql`
3. `003_billing_idempotency.sql`
4. `004_license_fulfillment.sql`
5. `005_private_authority_access.sql`

The live billing runtime uses the same PostgreSQL connection pool as the Authority runtime, so all five persistence migrations belong to the same Authority database.

Do not maintain duplicate production schema definitions in another migration directory.

The live billing runtime verifies the required tables before returning a configured runtime and fails closed when any are missing. This check does not run migrations or mutate the database.

Migration 005 enables RLS on all five tables, revokes table and sequence privileges from PUBLIC, anon, authenticated, and service_role, and removes the table owner's matching schema-local default table/sequence grants. It intentionally creates no RLS policies: the tables are private persistence accessed by the trusted direct PostgreSQL runtime, not PostgREST. It also revokes default EXECUTE on future functions from PUBLIC for the table owner (a global default-privilege change), removes schema-local API-role function EXECUTE defaults, and fails closed on unsafe global table/sequence grants or explicit global function EXECUTE defaults for API roles. This broader function-default change is deliberate so newly created public functions do not silently become RPC-callable by default.

Before production rollout, independently verify that the deployed WITNESS database connection uses the same trusted table-owner identity and that no separate platform-managed ACL remains in scope. In the inspected Supabase project, schema-local defaults for both postgres and supabase_admin were broad; this migration can change only defaults owned by the confirmed table owner. It does not modify supabase_admin defaults, force RLS, or mutate production by itself.
