import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AUTHORITY_PERSISTENCE_TABLES,
  LIVE_PERSISTENCE_TABLES,
  inspectPersistenceSchema,
  assertLivePersistenceSchema
} from '../services/license-authority/schema-contract.js';

function fakePool(tableNames) {
  const present = new Set(tableNames);
  return {
    async query(sql, params) {
      assert.match(sql, /information_schema\.tables/);
      assert.equal(params[0], 'public');
      return {
        rows: params[1].filter(name => present.has(name)).map(table_name => ({table_name}))
      };
    }
  };
}

test('live persistence schema contract requires all Authority and billing tables', async () => {
  const inspection = await inspectPersistenceSchema(fakePool(LIVE_PERSISTENCE_TABLES));
  assert.equal(inspection.valid, true);
  assert.deepEqual(inspection.missing, []);
  assert.deepEqual(inspection.required, LIVE_PERSISTENCE_TABLES);
});

test('live persistence startup fails closed when billing persistence tables are missing', async () => {
  const pool = fakePool(AUTHORITY_PERSISTENCE_TABLES);
  await assert.rejects(
    () => assertLivePersistenceSchema(pool),
    error => {
      assert.equal(error.code, 'AUTHORITY_SCHEMA_INCOMPLETE');
      assert.deepEqual(error.missingTables, [
        'witness_billing_idempotency',
        'witness_license_fulfillment'
      ]);
      return true;
    }
  );
});
