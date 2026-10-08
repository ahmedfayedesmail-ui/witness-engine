# WITNESS Authority persistence migrations

This directory is the canonical migration lineage for the private WITNESS Authority PostgreSQL database.

Apply migrations in lexical order:

1. `001_authority.sql`
2. `002_lease_orchestration.sql`
3. `003_billing_idempotency.sql`
4. `004_license_fulfillment.sql`
5. `005_authority_api_lockdown.sql`
6. `006_private_checkout_state.sql`

The live billing runtime uses the same PostgreSQL connection pool as the Authority runtime, so all four persistence migrations belong to the same Authority database.

Do not maintain duplicate production schema definitions in another migration directory.

The production deployment process must verify the required schema before enabling live billing.
