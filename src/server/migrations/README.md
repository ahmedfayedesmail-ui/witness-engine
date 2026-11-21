# WITNESS Database Migrations

PostgreSQL migrations for the WITNESS hosted Authority + fulfillment runtime.

## Applying Migrations

Apply migrations in order against the `WITNESS_AUTHORITY_DATABASE_URL` database.
**Do NOT apply to production without a backup and an isolated test run first.**

```bash
psql $WITNESS_AUTHORITY_DATABASE_URL -f 001_authority.sql
psql $WITNESS_AUTHORITY_DATABASE_URL -f 002_license_fulfillment.sql
psql $WITNESS_AUTHORITY_DATABASE_URL -f 003_lease_orchestration.sql
psql $WITNESS_AUTHORITY_DATABASE_URL -f 004_billing_idempotency.sql
psql $WITNESS_AUTHORITY_DATABASE_URL -f 005_least_privilege.sql
psql $WITNESS_AUTHORITY_DATABASE_URL -f 006_owner_dashboard_sessions.sql
```

## Migration Order and Dependencies

| File | Creates | Depends On |
|------|---------|------------|
| `001_authority.sql` | `witness_licenses`, `witness_authority_audit` | None |
| `002_license_fulfillment.sql` | `witness_license_fulfillment` | None (no FK to authority) |
| `003_lease_orchestration.sql` | `witness_license_leases` | `001_authority.sql` |
| `004_billing_idempotency.sql` | `witness_billing_idempotency` | None |
| `005_least_privilege.sql` | Grants and revocations | `001–004` |
| `006_owner_dashboard_sessions.sql` | `witness_owner_dashboard_sessions`, `witness_owner_grant_consumption` | None |

## Status

**Not applied to any database.** These are preparation files only.
PostgreSQL integration testing is blocked pending an isolated test database.

## Notes

- All DDL uses `IF NOT EXISTS` guards — safe to re-apply idempotently.
- `002_license_fulfillment.sql` is self-contained: no foreign keys to the authority tables.
- Migration numbering in this repo differs from the integration repo's two separate sequences
  (authority: 001–004, billing: 001–002). Numbers here reflect the combined apply order.
