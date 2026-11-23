import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

// Live-database check for 003_least_privilege.sql (handoff §9.2). Runs only with
// WITNESS_AUTHORITY_DATABASE_URL pointing at a disposable database whose user owns the tables.
// Never point this at the production Authority database.

const databaseUrl = process.env.WITNESS_AUTHORITY_DATABASE_URL;
const ORDERED = [
  'services/license-authority/migrations/001_authority.sql',
  'services/license-authority/migrations/002_lease_orchestration.sql',
  'services/billing/migrations/001_billing_idempotency.sql',
  'services/billing/migrations/002_license_fulfillment.sql',
  'services/license-authority/migrations/003_least_privilege.sql'
];

test('003 enables RLS without policies, removes client privileges and keeps the owner working', {skip: !databaseUrl}, async () => {
  const pool = new pg.Pool({connectionString: databaseUrl, max: 2});
  try {
    for (const file of ORDERED) await pool.query(await fs.readFile(path.resolve(file), 'utf8'));
    const verify = await pool.query(await fs.readFile(path.resolve('services/license-authority/migrations/verify_least_privilege.sql'), 'utf8'));
    const rows = (Array.isArray(verify) ? verify[0] : verify).rows;
    assert.equal(rows.length, 5);
    for (const row of rows) {
      assert.equal(row.rls_enabled, true, row.table_name);
      assert.equal(row.rls_forced, false, row.table_name);
      assert.equal(Number(row.policies), 0, row.table_name);
      assert.deepEqual(row.client_privileges, [], row.table_name);
    }
    // The owning role still reads and writes (RLS is not forced).
    await pool.query("INSERT INTO witness_billing_idempotency (idempotency_key, event_id, event_hash, provider, status, created_at, updated_at) VALUES ('lp_probe', 'lp_evt', 'lp_hash', 'test', 'processing', now(), now()) ON CONFLICT DO NOTHING");
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM witness_billing_idempotency WHERE idempotency_key = 'lp_probe'")).rows[0].n, 1);
    await pool.query("DELETE FROM witness_billing_idempotency WHERE idempotency_key = 'lp_probe'");
    // Re-applying is safe.
    await pool.query(await fs.readFile(path.resolve(ORDERED[4]), 'utf8'));
  } finally {
    await pool.end();
  }
});
