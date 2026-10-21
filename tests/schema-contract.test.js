import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AUTHORITY_PERSISTENCE_TABLES,
  LIVE_PERSISTENCE_TABLES,
  PRIVATE_AUTHORITY_API_ROLES,
  inspectPersistenceSchema,
  assertLivePersistenceSchema,
  inspectPrivatePersistenceAccess,
  assertPrivatePersistenceAccess
} from '../services/license-authority/schema-contract.js';

function schemaPool(tableNames) {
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

function accessPool({
  tableNames = LIVE_PERSISTENCE_TABLES,
  rlsDisabled = [],
  roles = PRIVATE_AUTHORITY_API_ROLES,
  runtimeRoleIsNotOwner = false,
  serverVersionNum = 160016,
  tableGrants = [],
  sequenceGrants = [],
  functionGrants = []
} = {}) {
  const present = new Set(tableNames);
  return {
    runtimeRoleIsNotOwner,
    async query(sql, params) {
      if (sql.includes('information_schema.tables')) {
        return {rows: params[1].filter(name => present.has(name)).map(table_name => ({table_name}))};
      }
      if (sql.includes('c.relrowsecurity')) {
        return {rows: params[1].filter(name => present.has(name)).map(table_name => ({
          table_name,
          rls_enabled: !rlsDisabled.includes(table_name)
        }))};
      }
      if (sql.includes('count(*) filter')) {
        const owns = !this.runtimeRoleIsNotOwner;
        return {rows: [{current_role:'postgres', owned_table_count: owns ? params[0].length : params[0].length - 1}]};
      }
      if (sql.includes("server_version_num")) {
        return {rows:[{value:String(serverVersionNum)}]};
      }
      if (sql.includes('from pg_roles')) {
        return {rows: params[0].filter(rolname => roles.includes(rolname)).map(rolname => ({rolname}))};
      }
      if (sql.includes('has_table_privilege')) {
        return {rows: tableGrants.map(item => ({
          table_name: item.table,
          role_name: item.role,
          privilege_name: item.privilege
        }))};
      }
      if (sql.includes('has_sequence_privilege')) {
        return {rows: sequenceGrants.map(item => ({
          sequence_name: item.sequence,
          table_name: item.table,
          role_name: item.role,
          privilege_name: item.privilege
        }))};
      }
      if (sql.includes('has_function_privilege')) {
        return {rows: functionGrants.map(item => ({
          function_name: item.function,
          arguments: '',
          role_name: item.role
        }))};
      }
      throw new Error('Unexpected schema contract query: ' + sql);
    }
  };
}

test('live persistence schema contract requires all Authority and billing tables', async () => {
  const inspection = await inspectPersistenceSchema(schemaPool(LIVE_PERSISTENCE_TABLES));
  assert.equal(inspection.valid, true);
  assert.deepEqual(inspection.missing, []);
  assert.deepEqual(inspection.required, LIVE_PERSISTENCE_TABLES);
});

test('live persistence startup gate identifies missing billing persistence tables', async () => {
  const pool = schemaPool(AUTHORITY_PERSISTENCE_TABLES);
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

test('private persistence access accepts enabled RLS and zero Data API table/sequence grants', async () => {
  const inspection = await inspectPrivatePersistenceAccess(accessPool());
  assert.equal(inspection.valid, true);
  assert.deepEqual(inspection.rlsDisabled, []);
  assert.deepEqual(inspection.missingRoles, []);
  assert.deepEqual(inspection.tableGrants, []);
  assert.deepEqual(inspection.sequenceGrants, []);
  assert.deepEqual(inspection.functionGrants, []);
});

test('private persistence access fails closed when RLS is disabled and API grants remain', async () => {
  const pool = accessPool({
    rlsDisabled: ['witness_license_authority_records'],
    tableGrants: [{table:'witness_license_authority_records',role:'anon',privilege:'SELECT'}],
    sequenceGrants: [{sequence:'witness_license_authority_audit_audit_id_seq',table:'witness_license_authority_audit',role:'service_role',privilege:'USAGE'}]
  });
  await assert.rejects(
    () => assertPrivatePersistenceAccess(pool),
    error => {
      assert.equal(error.code, 'AUTHORITY_API_ACCESS_INCOMPLETE');
      assert.deepEqual(error.accessInspection.rlsDisabled, ['witness_license_authority_records']);
      assert.equal(error.accessInspection.tableGrants.length, 1);
      assert.equal(error.accessInspection.sequenceGrants.length, 1);
      return true;
    }
  );
});

test('private persistence access remains compatible with PostgreSQL 16 where MAINTAIN does not exist', async () => {
  const inspection = await inspectPrivatePersistenceAccess(accessPool({serverVersionNum:160016}));
  assert.equal(inspection.valid, true);
});

test('private persistence access fails closed when the runtime role does not own the private tables', async () => {
  const pool = accessPool({runtimeRoleIsNotOwner:true});
  await assert.rejects(
    () => assertPrivatePersistenceAccess(pool),
    error => {
      assert.equal(error.code, 'AUTHORITY_API_ACCESS_INCOMPLETE');
      assert.equal(error.accessInspection.runtimeIdentity.ownsAllRequiredTables, false);
      return true;
    }
  );
});

test('private persistence access fails closed when an API role can execute a public function', async () => {
  const pool = accessPool({
    functionGrants: [{function:'private_authority_mutator()',role:'anon'}]
  });
  await assert.rejects(
    () => assertPrivatePersistenceAccess(pool),
    error => {
      assert.equal(error.code, 'AUTHORITY_API_ACCESS_INCOMPLETE');
      assert.deepEqual(error.accessInspection.functionGrants, [{
        function:'private_authority_mutator()',
        role:'anon'
      }]);
      return true;
    }
  );
});

test('private persistence access detects PostgreSQL 17 MAINTAIN grants', async () => {
  const pool = accessPool({
    serverVersionNum:170011,
    tableGrants: [{table:'witness_license_authority_records',role:'anon',privilege:'MAINTAIN'}]
  });
  await assert.rejects(
    () => assertPrivatePersistenceAccess(pool),
    error => {
      assert.equal(error.code, 'AUTHORITY_API_ACCESS_INCOMPLETE');
      assert.deepEqual(error.accessInspection.tableGrants, [{
        table:'witness_license_authority_records',
        role:'anon',
        privilege:'MAINTAIN'
      }]);
      return true;
    }
  );
});

test('private persistence access fails closed when a required Supabase API role is absent', async () => {
  const pool = accessPool({roles:['anon','authenticated']});
  await assert.rejects(
    () => assertPrivatePersistenceAccess(pool),
    error => {
      assert.equal(error.code, 'AUTHORITY_API_ACCESS_INCOMPLETE');
      assert.deepEqual(error.accessInspection.missingRoles, ['service_role']);
      return true;
    }
  );
});

test('schema inspection rejects invalid pool and empty table contract', async () => {
  await assert.rejects(
    () => inspectPersistenceSchema(null),
    error => error.code === 'AUTHORITY_SCHEMA_POOL_INVALID'
  );
  await assert.rejects(
    () => inspectPersistenceSchema(schemaPool([]), ['not a table name']),
    error => error.code === 'AUTHORITY_SCHEMA_TABLES_INVALID'
  );
});
