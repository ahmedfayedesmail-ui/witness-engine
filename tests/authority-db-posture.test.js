import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AUTHORITY_DB_POSTURE_TABLES,
  inspectAuthorityDatabasePosture,
  assertAuthorityDatabasePosture
} from '../services/license-authority/db-posture.js';

function createFakePool({
  expectedRole = 'witness_authority',
  currentUser = expectedRole,
  currentRole = expectedRole,
  bypassRls = false,
  rlsEnabled = true,
  owner = true,
  currentPrivileges = {select:true, insert:true, update:true, delete:true},
  publicDml = false,
  anonymousPrivileges = {}
} = {}) {
  const roles = new Set([expectedRole, 'anon', 'authenticated']);
  return {
    async query(sql, params = []) {
      if (sql.includes('current_user as current_user')) {
        return {
          rows: [{
            current_user: currentUser,
            current_role: currentRole,
            current_user_bypass_rls: bypassRls
          }]
        };
      }
      if (sql.startsWith('select rolname from pg_roles')) {
        return {rows: params[0].filter(role => roles.has(role)).map(rolname => ({rolname}))};
      }
      if (sql.includes('from pg_class c') && sql.includes('c.relname = any')) {
        return {
          rows: AUTHORITY_DB_POSTURE_TABLES.map(table_name => ({
            table_name,
            rls_enabled: rlsEnabled,
            current_user_is_owner: owner,
            current_select: currentPrivileges.select,
            current_insert: currentPrivileges.insert,
            current_update: currentPrivileges.update,
            current_delete: currentPrivileges.delete,
            public_dml: publicDml
          }))
        };
      }
      if (sql.includes('select exists(select 1 from pg_roles')) {
        return {rows:[{exists:roles.has(params[0])}]};
      }
      if (sql.includes('has_table_privilege')) {
        const role = params[0];
        const table = params[1];
        const configured = anonymousPrivileges[role]?.[table] || {};
        return {
          rows: [{
            select_priv: Boolean(configured.select),
            insert_priv: Boolean(configured.insert),
            update_priv: Boolean(configured.update),
            delete_priv: Boolean(configured.delete)
          }]
        };
      }
      throw new Error('Unexpected posture query: ' + sql);
    }
  };
}

test('Authority DB posture passes only for expected role with protected tables', async () => {
  const inspection = await inspectAuthorityDatabasePosture(
    createFakePool(),
    {expectedRole:'witness_authority'}
  );
  assert.equal(inspection.valid, true);
  assert.equal(inspection.identityMatch, true);
  assert.equal(inspection.currentUserBypassRls, false);
  assert.deepEqual(inspection.tables.map(table => table.table), AUTHORITY_DB_POSTURE_TABLES);
});

test('Authority DB posture fails closed on role mismatch', async () => {
  await assert.rejects(
    assertAuthorityDatabasePosture(
      createFakePool({currentUser:'unexpected_role',currentRole:'unexpected_role'}),
      {expectedRole:'witness_authority'}
    ),
    error => error.code === 'AUTHORITY_DB_POSTURE_UNSAFE'
  );
});

test('Authority DB posture fails closed when RLS is disabled', async () => {
  await assert.rejects(
    assertAuthorityDatabasePosture(
      createFakePool({rlsEnabled:false}),
      {expectedRole:'witness_authority'}
    ),
    error => error.code === 'AUTHORITY_DB_POSTURE_UNSAFE'
  );
});

test('Authority DB posture fails closed when PUBLIC has DML privileges', async () => {
  await assert.rejects(
    assertAuthorityDatabasePosture(
      createFakePool({publicDml:true}),
      {expectedRole:'witness_authority'}
    ),
    error => error.code === 'AUTHORITY_DB_POSTURE_UNSAFE'
  );
});

test('Authority DB posture fails closed when anonymous role retains mutation privileges', async () => {
  const privileges = {};
  for (const table of AUTHORITY_DB_POSTURE_TABLES) {
    privileges.anon = privileges.anon || {};
    privileges.anon[table] = {insert:true};
  }
  await assert.rejects(
    assertAuthorityDatabasePosture(
      createFakePool({anonymousPrivileges:privileges}),
      {expectedRole:'witness_authority'}
    ),
    error => error.code === 'AUTHORITY_DB_POSTURE_UNSAFE'
  );
});

test('Authority DB posture requires runtime privileges and owner/bypass path', async () => {
  await assert.rejects(
    assertAuthorityDatabasePosture(
      createFakePool({currentPrivileges:{select:true,insert:false,update:true,delete:true}}),
      {expectedRole:'witness_authority'}
    ),
    error => error.code === 'AUTHORITY_DB_POSTURE_UNSAFE'
  );

  const bypass = await inspectAuthorityDatabasePosture(
    createFakePool({owner:false,bypassRls:true}),
    {expectedRole:'witness_authority'}
  );
  assert.equal(bypass.valid, true);
});
