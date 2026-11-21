import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Phase J (handoff §9.2, AUD-F-011): the Authority database migrations must leave every table
// with row level security on, no client policies and no client privileges, and the schema of
// record must be the migration set. Static checks: there is no PostgreSQL on this machine, so
// the SQL is not executed here (see tests/postgres-*.integration.mjs for live-database runs).

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = [
  'services/license-authority/migrations/001_authority.sql',
  'services/license-authority/migrations/002_lease_orchestration.sql',
  'services/billing/migrations/001_billing_idempotency.sql',
  'services/billing/migrations/002_license_fulfillment.sql',
  'services/license-authority/migrations/003_least_privilege.sql'
];
const read = (file) => fs.readFile(path.join(ROOT, file), 'utf8');
const sqlOnly = (text) => text.replace(/--[^\n]*/g, '');

async function createdTables() {
  const tables = new Set();
  for (const file of MIGRATIONS) {
    for (const match of sqlOnly(await read(file)).matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/gi)) tables.add(match[1]);
  }
  return [...tables].sort();
}

test('every Authority and billing table gets RLS and loses client privileges', async () => {
  const tables = await createdTables();
  assert.deepEqual(tables, ['witness_billing_idempotency', 'witness_license_authority_audit', 'witness_license_authority_records', 'witness_license_fulfillment', 'witness_license_lease_orchestration']);
  const sql = sqlOnly(await read('services/license-authority/migrations/003_least_privilege.sql'));
  const revoke = sql.match(/REVOKE ALL ON TABLE([\s\S]*?)FROM PUBLIC;/);
  assert.ok(revoke, 'no REVOKE ... FROM PUBLIC');
  const clientRevoke = sql.match(/REVOKE ALL ON TABLE ([^']*?) FROM %I/);
  assert.ok(clientRevoke, 'no REVOKE for anon/authenticated');
  for (const table of tables) {
    assert.match(sql, new RegExp(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`), table + ' RLS');
    assert.ok(revoke[1].includes(table), table + ' PUBLIC revoke');
    assert.ok(clientRevoke[1].includes(table), table + ' client revoke');
    // The drift preflight must cover the table too.
    assert.ok(sql.includes(`'${table}'`), table + ' preflight');
  }
  assert.match(sql, /ARRAY\['anon', 'authenticated'\]/);
  assert.match(sql, /RAISE EXCEPTION 'Authority schema drift: missing tables/);
  assert.match(sql, /REVOKE ALL ON SEQUENCE %s FROM PUBLIC/);
});

test('no migration grants client access or adds an allow policy', async () => {
  for (const file of MIGRATIONS) {
    const sql = sqlOnly(await read(file));
    assert.doesNotMatch(sql, /\bGRANT\b/i, file);
    assert.doesNotMatch(sql, /\bCREATE POLICY\b/i, file);
    // FORCE would lock out the owning runtime role.
    assert.doesNotMatch(sql, /FORCE ROW LEVEL SECURITY/i, file);
    assert.doesNotMatch(sql, /DISABLE ROW LEVEL SECURITY/i, file);
  }
});

test('the rollback disables RLS on the same tables and restores no grants', async () => {
  const tables = await createdTables();
  const sql = sqlOnly(await read('services/license-authority/migrations/rollback_003_least_privilege.sql'));
  for (const table of tables) assert.match(sql, new RegExp(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY;`), table);
  assert.doesNotMatch(sql, /\bGRANT\b/i);
});

test('the verification query is read-only and reports RLS, policies and client grants', async () => {
  const tables = await createdTables();
  const sql = sqlOnly(await read('services/license-authority/migrations/verify_least_privilege.sql'));
  assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE|TRUNCATE)\b/i);
  for (const column of ['relrowsecurity', 'pg_policies', 'role_table_grants', 'rolbypassrls']) assert.ok(sql.includes(column), column);
  for (const table of tables) assert.ok(sql.includes(`'${table}'`), table);
});

test('the retired legacy schema cannot be applied and the store matches the migrations', async () => {
  const legacy = sqlOnly(await read('services/license-authority/postgres-schema.sql'));
  assert.doesNotMatch(legacy, /CREATE TABLE/i);
  assert.match(legacy, /RAISE EXCEPTION 'postgres-schema\.sql is retired/);
  // The store orders audit rows by audit_id, which only the migration defines.
  const store = await read('services/license-authority/postgres-store.js');
  assert.match(store, /ORDER BY audit_id/);
  assert.match(sqlOnly(await read('services/license-authority/migrations/001_authority.sql')), /audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY/);
  const docs = await read('docs/authority-hardened-adapters.md');
  assert.doesNotMatch(docs, /schema definition lives in services\/license-authority\/postgres-schema\.sql/);
});
