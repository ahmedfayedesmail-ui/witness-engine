# WITNESS Authority persistence migrations

This directory is the canonical migration lineage for the private WITNESS Authority PostgreSQL database.

Apply migrations in lexical order:

1. `001_authority.sql`
2. `002_lease_orchestration.sql`
3. `003_billing_idempotency.sql`
4. `004_license_fulfillment.sql`
5. `005_private_authority_access.sql`

The live billing runtime uses the same PostgreSQL connection pool as the Authority runtime, so all four persistence migrations and the fifth access-control migration belong to the same Authority database.

Do not maintain duplicate production schema definitions in another migration directory.

The production deployment process must verify the required schema before enabling live billing.

## Access-control contract

The Authority and billing tables are private service persistence, not application-facing PostgREST resources. Migration 005 enables RLS on all five tables, intentionally creates no RLS policies, revokes table privileges from `PUBLIC`, `anon`, `authenticated`, and `service_role`, removes default table and sequence grants for the migration owner (including `postgres` when present), and revokes access to the Authority audit identity sequence. The backend continues to access these tables through the trusted direct PostgreSQL connection as the table owner; this must be validated before production rollout.

Migrations 003 and 004 immediately enable RLS and revoke Data API grants in the same transaction that creates the billing tables. Production migrations must be run in a controlled window; do not enable/advertise the Data API for these tables before the complete secured lineage is applied and verified. Never resolve this finding by enabling RLS without verifying grants, default privileges, and the direct-service access path.
