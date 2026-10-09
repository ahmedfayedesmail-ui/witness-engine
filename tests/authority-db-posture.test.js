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
  serverVersionNum = 170011,
  currentPrivileges = {select:true, insert:true, update:true, delete:true, truncate:false, references:false, trigger:false, maintain:false},
  publicDml = false,
  anonymousPrivileges = {},
  currentSequencePrivileges = {usage:true, update:true},
  publicSequencePrivileges = false,
  anonymousSequencePrivileges = {},
  defaultPrivilegeEntries = [],
  globalFunctionDefaultAcl = true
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
      if (sql.includes("current_setting('server_version_num')")) {
        return {rows:[{server_version_num:serverVersionNum}]};
      }
      if (sql.startsWith('select rolname from pg_roles')) {
        return {rows: params[0].filter(role => roles.has(role)).map(rolname => ({rolname}))};
      }
      if (sql.includes('from pg_class c') && sql.includes('c.relname = any')) {
        return {
          rows: AUTHORITY_DB_POSTURE_TABLES.map(table_name => ({
            table_name,
            owner_role: expectedRole,
            rls_enabled: rlsEnabled,
            current_user_is_owner: owner,
            ...Object.fromEntries(Object.entries(currentPrivileges).map(([privilege, granted]) => [
              'current_' + privilege, granted
            ])),
            public_privileges: publicDml
          }))
        };
      }
      if (sql.includes('from pg_default_acl d') && sql.includes('where d.defaclnamespace = 0')) {
        return {rows:globalFunctionDefaultAcl ? [{owner_role:expectedRole}] : []};
      }
      if (sql.includes('from pg_default_acl d')) {
        return {rows:defaultPrivilegeEntries.map(entry => ({
          schema_name:'public',
          ...entry
        }))};
      }
      if (sql.includes('from pg_class sequence_relation') && sql.includes('pg_depend')) {
        return {rows:[{
          sequence_name:'witness_license_authority_audit_audit_id_seq',
          table_name:'witness_license_authority_audit',
          current_usage:currentSequencePrivileges.usage,
          current_update:currentSequencePrivileges.update,
          public_privileges:publicSequencePrivileges
        }]};
      }
      if (sql.includes('select exists(select 1 from pg_roles')) {
        return {rows:[{exists:roles.has(params[0])}]};
      }
      if (sql.includes('has_table_privilege')) {
        const role = params[0];
        const table = params[1];
        const configured = anonymousPrivileges[role]?.[table] || {};
        return {rows:[Object.fromEntries(
          ['select','insert','update','delete','truncate','references','trigger','maintain'].map(privilege => [
            privilege + '_priv', Boolean(configured[privilege])
          ])
        )]};
      }
      if (sql.includes('has_sequence_privilege')) {
        const role = params[0];
        const sequence = params[1];
        const configured = anonymousSequencePrivileges[role]?.[sequence] || {};
        return {rows:[{
          select_priv:Boolean(configured.select),
          update_priv:Boolean(configured.update),
          usage_priv:Boolean(configured.usage)
        }]};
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

test('Authority DB posture fails closed when anonymous role retains TRUNCATE', async () => {
  const privileges = {};
  for (const table of AUTHORITY_DB_POSTURE_TABLES) {
    privileges.anon = privileges.anon || {};
    privileges.anon[table] = {truncate:true};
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

test('Authority DB posture fails closed when PUBLIC retains a sequence privilege', async () => {
  await assert.rejects(
    assertAuthorityDatabasePosture(
      createFakePool({publicSequencePrivileges:true}),
      {expectedRole:'witness_authority'}
    ),
    error => error.code === 'AUTHORITY_DB_POSTURE_UNSAFE'
  );
});

test('Authority DB posture fails closed when anon retains identity-sequence UPDATE', async () => {
  await assert.rejects(
    assertAuthorityDatabasePosture(
      createFakePool({
        anonymousSequencePrivileges: {
          anon: {
            witness_license_authority_audit_audit_id_seq: {update:true}
          }
        }
      }),
      {expectedRole:'witness_authority'}
    ),
    error => error.code === 'AUTHORITY_DB_POSTURE_UNSAFE'
  );
});

test('Authority DB posture checks PostgreSQL 17 MAINTAIN grants and remains compatible with PostgreSQL 16', async () => {
  await assert.rejects(
    assertAuthorityDatabasePosture(
      createFakePool({
        anonymousPrivileges: {
          anon: {
            witness_license_authority_records: {maintain:true}
          }
        }
      }),
      {expectedRole:'witness_authority'}
    ),
    error => error.code === 'AUTHORITY_DB_POSTURE_UNSAFE'
  );

  const pg16 = await inspectAuthorityDatabasePosture(
    createFakePool({serverVersionNum:160009}),
    {expectedRole:'witness_authority'}
  );
  assert.equal(pg16.valid, true);
});

test('Authority DB posture fails closed on PUBLIC, anon, or authenticated default object grants', async () => {
  const inspection = await inspectAuthorityDatabasePosture(
    createFakePool({
      defaultPrivilegeEntries: [
        {owner_role:'witness_authority', object_type:'r', grantee:'PUBLIC', privilege_type:'TRUNCATE'},
        {owner_role:'witness_authority', object_type:'S', grantee:'anon', privilege_type:'USAGE'},
        {owner_role:'witness_authority', object_type:'r', grantee:'authenticated', privilege_type:'MAINTAIN'},
        {owner_role:'witness_authority', object_type:'f', grantee:'anon', privilege_type:'EXECUTE'},
        {owner_role:'witness_authority', schema_name:'<global>', object_type:'f', grantee:'authenticated', privilege_type:'EXECUTE'},
        {owner_role:'witness_authority', schema_name:'<global>', object_type:'r', grantee:'anon', privilege_type:'SELECT'},
        {owner_role:'witness_authority', schema_name:'<global>', object_type:'S', grantee:'PUBLIC', privilege_type:'USAGE'}
      ]
    }),
    {expectedRole:'witness_authority'}
  );
  assert.equal(inspection.defaultPrivilegesValid, false);
  assert.equal(inspection.valid, false);
  await assert.rejects(
    assertAuthorityDatabasePosture(
      createFakePool({
        defaultPrivilegeEntries: [
          {owner_role:'witness_authority', object_type:'r', grantee:'PUBLIC', privilege_type:'TRUNCATE'}
        ]
      }),
      {expectedRole:'witness_authority'}
    ),
    error => error.code === 'AUTHORITY_DB_POSTURE_UNSAFE' &&
      error.invalidDefaultPrivileges.includes('witness_authority:r:PUBLIC:TRUNCATE')
  );
});

test('Authority DB posture preserves server-side service_role default grants', async () => {
  const inspection = await inspectAuthorityDatabasePosture(
    createFakePool({
      defaultPrivilegeEntries: [
        {owner_role:'witness_authority', object_type:'r', grantee:'service_role', privilege_type:'SELECT'},
        {owner_role:'witness_authority', object_type:'S', grantee:'service_role', privilege_type:'USAGE'}
      ]
    }),
    {expectedRole:'witness_authority'}
  );
  assert.equal(inspection.defaultPrivilegesValid, true);
  assert.equal(inspection.valid, true);
  assert.deepEqual(inspection.defaultPrivilegeFindings, []);
});

test('Authority DB posture fails closed when the global function EXECUTE default is not overridden', async () => {
  await assert.rejects(
    assertAuthorityDatabasePosture(
      createFakePool({globalFunctionDefaultAcl:false}),
      {expectedRole:'witness_authority'}
    ),
    error => error.code === 'AUTHORITY_DB_POSTURE_UNSAFE' &&
      error.invalidDefaultPrivileges.some(item => item.includes('GLOBAL_FUNCTION_DEFAULT_NOT_OVERRIDDEN'))
  );
});
