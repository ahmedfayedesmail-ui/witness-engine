export const AUTHORITY_PERSISTENCE_TABLES = Object.freeze([
  'witness_license_authority_records',
  'witness_license_authority_audit',
  'witness_license_lease_orchestration'
]);

export const BILLING_PERSISTENCE_TABLES = Object.freeze([
  'witness_billing_idempotency',
  'witness_license_fulfillment'
]);

export const LIVE_PERSISTENCE_TABLES = Object.freeze([
  ...AUTHORITY_PERSISTENCE_TABLES,
  ...BILLING_PERSISTENCE_TABLES
]);

export async function inspectPersistenceSchema(pool, tables = LIVE_PERSISTENCE_TABLES) {
  if (!pool || typeof pool.query !== 'function') {
    const error = new Error('Persistence schema check requires a pg-compatible pool.');
    error.code = 'AUTHORITY_SCHEMA_POOL_INVALID';
    throw error;
  }

  const requested = [...new Set(
    (Array.isArray(tables) ? tables : [])
      .map(value => String(value || '').trim())
      .filter(value => /^[a-z_][a-z0-9_]*$/.test(value))
  )];

  if (!requested.length) {
    const error = new Error('Persistence schema check requires at least one table name.');
    error.code = 'AUTHORITY_SCHEMA_TABLES_INVALID';
    throw error;
  }

  const result = await pool.query(
    'select table_name from information_schema.tables where table_schema = $1 and table_name = any($2::text[])',
    ['public', requested]
  );
  const present = new Set((result.rows || []).map(row => String(row.table_name)));
  const missing = requested.filter(name => !present.has(name));
  return Object.freeze({
    valid: missing.length === 0,
    required: Object.freeze([...requested]),
    missing: Object.freeze([...missing]),
    present: Object.freeze(requested.filter(name => present.has(name)))
  });
}

export async function assertLivePersistenceSchema(pool) {
  const inspection = await inspectPersistenceSchema(pool, LIVE_PERSISTENCE_TABLES);
  if (!inspection.valid) {
    const error = new Error('WITNESS Authority schema is incomplete. Missing tables: ' + inspection.missing.join(', '));
    error.code = 'AUTHORITY_SCHEMA_INCOMPLETE';
    error.missingTables = inspection.missing;
    throw error;
  }
  return inspection;
}

export async function assertAuthorityPersistenceSchema(pool) {
  const inspection = await inspectPersistenceSchema(pool, AUTHORITY_PERSISTENCE_TABLES);
  if (!inspection.valid) {
    const error = new Error('WITNESS Authority schema is incomplete. Missing tables: ' + inspection.missing.join(', '));
    error.code = 'AUTHORITY_SCHEMA_INCOMPLETE';
    error.missingTables = inspection.missing;
    throw error;
  }
  return inspection;
}
