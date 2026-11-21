# PostgreSQL Integration Tests - Setup Documentation

## Overview
Owner Dashboard and License Authority require PostgreSQL integration tests to verify:
- Grant consumption and replay prevention
- Session lifecycle and expiry
- License issuance and activation
- Fulfillment record persistence
- Checkout preparation and rollback
- Audit trail durability

## Test Database Requirements
- Isolated PostgreSQL instance (NOT production)
- Fresh schema per test run
- Migrations applied from `migrations/` directory
- Connection via `TEST_DATABASE_URL` environment variable

## Migration Files Required
Located in project migrations directory:
- Schema for `witness_license_grants`
- Schema for `witness_owner_sessions`
- Schema for `witness_license_activations`
- Schema for `witness_license_fulfillment`
- Schema for `witness_audit_log`

## Test Status: BLOCKED
**Reason:** No isolated PostgreSQL instance available in current environment

**What's Needed:**
1. Docker PostgreSQL container OR cloud test database
2. `TEST_DATABASE_URL` environment variable
3. Test runner integration (Jest/Vitest)
4. Migration runner for test setup/teardown

## Manual Verification Steps (When Blocked)
1. Verify migration syntax
2. Review transaction boundaries in code
3. Confirm unique constraints match replay prevention logic
4. Check index definitions for query patterns
5. Validate connection pool configuration

## Code Readiness
All database interactions use:
- ✅ Parameterized queries (no SQL injection risk)
- ✅ Type-safe interfaces (`PostgresFulfillmentStore`, `OwnerSessionStore`)
- ✅ Transaction support via `pool.query()` and store contracts
- ✅ Proper error handling with specific error codes

## Next Steps
When PostgreSQL test instance becomes available:
1. Set `TEST_DATABASE_URL=postgresql://...`
2. Run migration script against test DB
3. Execute integration test suite
4. Verify ACID properties of critical operations
5. Test concurrent grant consumption (race conditions)
6. Verify session expiry cleanup
7. Test audit log write durability
