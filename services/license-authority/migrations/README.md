# WITNESS Authority persistence migrations

This directory is the canonical migration lineage for the private WITNESS Authority PostgreSQL database.

Apply migrations in lexical order:

1. `001_authority.sql`
2. `002_lease_orchestration.sql`
3. `003_billing_idempotency.sql`
4. `004_license_fulfillment.sql`

The live billing runtime uses the same PostgreSQL connection pool as the Authority runtime, so all four persistence migrations belong to the same Authority database.

Do not maintain duplicate production schema definitions in another migration directory.

The live billing runtime verifies the required tables before returning a configured runtime and fails closed when any are missing. This check does not run migrations or mutate the database.

RLS and least-privilege database roles remain separate security gates and must be reviewed independently.
