import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { assertAuthorityDatabasePosture } from '../services/license-authority/db-posture.js';
import { verifyAuthorityDatabaseForPreflight } from '../services/billing/authority-preflight.js';

const adminUrl = process.env.WITNESS_AUTHORITY_ADMIN_DATABASE_URL;

async function readMigration(name) {
  return fs.readFile(
    path.resolve('services/license-authority/migrations', name),
    'utf8'
  );
}

async function roleExists(client, role) {
  const result = await client.query(
    'select exists (select 1 from pg_roles where rolname = $1) as exists',
    [role]
  );
  return result.rows[0].exists;
}

async function dropRole(client, role) {
  if (await roleExists(client, role)) {
    await client.query('reassign owned by "' + role + '" to current_user');
    await client.query('drop owned by "' + role + '"');
    await client.query('drop role "' + role + '"');
  }
}

async function ensureRoleExists(client, role, rolesCreated) {
  if (await roleExists(client, role)) return;
  await client.query('create role "' + role + '" nologin');
  rolesCreated.push(role);
}

async function assertFutureDefaultPrivilegesAreLocked(pool, dataApiRoles) {
  const tableName = 'witness_authority_future_acl_probe';
  const sequenceName = tableName + '_id_seq';
  const functionName = 'witness_authority_future_acl_probe_fn';
  await pool.query('drop table if exists public.' + tableName + ' cascade');
  await pool.query('drop function if exists public.' + functionName + '()');
  try {
    // This object is created AFTER migration 005. It must not inherit grants
    // from the pre-existing owner-specific default ACL configuration.
    await pool.query('create table public.' + tableName + ' (id bigserial primary key)');
    const version = await pool.query("select current_setting('server_version_num')::int as value");
    const tablePrivileges = ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'];
    if (Number(version.rows[0].value) >= 170000) tablePrivileges.push('MAINTAIN');

    const publicTable = await pool.query(
      `select coalesce(bool_or(
         a.grantee = 0 and a.privilege_type = any($2::text[])
       ), false) as value
       from pg_class t
       join pg_namespace n on n.oid = t.relnamespace
       left join lateral aclexplode(coalesce(t.relacl, acldefault('r'::"char", t.relowner))) a on true
       where n.nspname='public' and t.relname=$1
       group by t.relname`,
      [tableName, tablePrivileges]
    );
    assert.equal(publicTable.rows[0].value, false,
      'a future public table must not inherit PUBLIC privileges');

    for (const role of dataApiRoles) {
      for (const privilege of tablePrivileges) {
        const access = await pool.query(
          'select has_table_privilege($1, format(\'public.%I\', $2::text), $3) as value',
          [role, tableName, privilege]
        );
        assert.equal(access.rows[0].value, false,
          'a future public table must not inherit ' + role + ' ' + privilege);
      }
      for (const privilege of ['SELECT','UPDATE','USAGE']) {
        const access = await pool.query(
          'select has_sequence_privilege($1, format(\'public.%I\', $2::text), $3) as value',
          [role, sequenceName, privilege]
        );
        assert.equal(access.rows[0].value, false,
          'a future public sequence must not inherit ' + role + ' ' + privilege);
      }
    }

    const publicSequence = await pool.query(
      `select coalesce(bool_or(
         a.grantee = 0 and a.privilege_type = any($2::text[])
       ), false) as value
       from pg_class s
       join pg_namespace n on n.oid = s.relnamespace
       left join lateral aclexplode(coalesce(s.relacl, acldefault('S'::"char", s.relowner))) a on true
       where n.nspname='public' and s.relname=$1
       group by s.relname`,
      [sequenceName, ['SELECT','UPDATE','USAGE']]
    );
    assert.equal(publicSequence.rows[0].value, false,
      'a future public sequence must not inherit PUBLIC privileges');

    await pool.query(
      "create function public." + functionName + "() returns integer language sql as 'select 1'"
    );
    const functionRows = await pool.query(
      'select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace '
        + 'where n.nspname = \'public\' and p.proname = $1 '
        + 'and pg_get_function_identity_arguments(p.oid) = \'\'',
      [functionName]
    );
    assert.equal(functionRows.rows.length, 1, 'the future function probe must exist');
    const functionOid = functionRows.rows[0].oid;
    const publicFunction = await pool.query(
      `select coalesce(bool_or(
         a.grantee = 0 and a.privilege_type = 'EXECUTE'
       ), false) as value
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       left join lateral aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a on true
       where n.nspname='public' and p.oid=$1::oid
       group by p.oid`,
      [functionOid]
    );
    assert.equal(publicFunction.rows[0].value, false,
      'a future public function must not inherit PUBLIC EXECUTE');
    for (const role of dataApiRoles) {
      const access = await pool.query(
        'select has_function_privilege($1, format(\'public.%I()\', $2::text), \'EXECUTE\') as value',
        [role, functionName]
      );
      assert.equal(access.rows[0].value, false,
        'a future public function must not inherit EXECUTE for ' + role);
    }
  } finally {
    await pool.query('drop function if exists public.' + functionName + '()').catch(() => {});
    await pool.query('drop table if exists public.' + tableName + ' cascade');
  }
}

test('Authority RLS rollout denies Data API roles while preserving privileged owner/service paths', {skip: !adminUrl}, async () => {
  const pool = new pg.Pool({connectionString: adminUrl, max: 8});
  const publicRoles = ['anon', 'authenticated'];
  const runtimeRole = 'witness_runtime_rls_test';
  const serviceRole = 'witness_service_rls_test';
  const rolesCreated = [];

  try {
    for (const role of publicRoles) {
      await ensureRoleExists(pool, role, rolesCreated);
    }
    for (const role of [runtimeRole, serviceRole]) {
      if (await roleExists(pool, role)) {
        throw new Error('Refusing to modify pre-existing Authority RLS test role: ' + role);
      }
      await ensureRoleExists(pool, role, rolesCreated);
    }
    await pool.query('alter role "' + runtimeRole + '" nologin');
    await pool.query('alter role "' + serviceRole + '" nologin bypassrls');

    // Reproduce the live Supabase defaults so migration 005 must revoke them.
    await pool.query("alter default privileges for role postgres in schema public grant all privileges on tables to PUBLIC, anon, authenticated");
    await pool.query("alter default privileges for role postgres in schema public grant all privileges on sequences to PUBLIC, anon, authenticated");

    await pool.query("alter default privileges for role postgres grant execute on functions to PUBLIC");
    await pool.query("alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated");

    for (const migration of [
      '001_authority.sql',
      '002_lease_orchestration.sql',
      '003_billing_idempotency.sql',
      '004_license_fulfillment.sql'
    ]) {
      await pool.query(await readMigration(migration));
    }

    const tables = [
      'witness_license_authority_records',
      'witness_license_authority_audit',
      'witness_license_lease_orchestration',
      'witness_billing_idempotency',
      'witness_license_fulfillment'
    ];

    for (const table of tables) {
      // Seed all Data API grants first so the migration test proves they are
      // actually revoked, including TRUNCATE/REFERENCES/TRIGGER/PG17 MAINTAIN.
      await pool.query('grant all privileges on table ' + table + ' to anon, authenticated');
      await pool.query('grant select, insert, update, delete on table ' + table + ' to "' + runtimeRole + '", "' + serviceRole + '"');
    }
    // Sequence privileges are separate from table ACLs and are not protected by RLS.
    await pool.query(
      'grant select, update, usage on sequence public.witness_license_authority_audit_audit_id_seq to anon, authenticated'
    );

    await pool.query(await readMigration('005_authority_api_lockdown.sql'));
    await assertFutureDefaultPrivilegesAreLocked(pool, publicRoles);
    await pool.query(
      "delete from witness_license_authority_records where license_id = 'lic_rls_probe'"
    );

    for (const table of tables) {
      for (const role of [...publicRoles, runtimeRole]) {
        const serverVersion = await pool.query('select current_setting(\'server_version_num\')::int as value');
        const operations = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
        if (Number(serverVersion.rows[0].value) >= 170000) operations.push('MAINTAIN');
        for (const operation of operations) {
          const privilege = await pool.query(
            'select has_table_privilege($1, $2, $3) as value',
            [role, table, operation]
          );
          const runtimeDml = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'].includes(operation);
          const expectedGrant = role === runtimeRole && runtimeDml;
          assert.equal(
            privilege.rows[0].value,
            expectedGrant,
            table + ': ' + role + ' ' + operation + ' privilege does not match least-privilege contract'
          );
        }
      }

      const rls = await pool.query(
        'select relrowsecurity as enabled, relforcerowsecurity as forced from pg_class where oid=$1::regclass',
        [table]
      );
      assert.equal(rls.rows[0].enabled, true, table + ': RLS must be enabled');
      assert.equal(rls.rows[0].forced, false, table + ': FORCE RLS must remain disabled for current owner runtime compatibility');
    }

    const sequenceRows = await pool.query(
      `select sequence_relation.relname as sequence_name
       from pg_class sequence_relation
       join pg_namespace sequence_namespace on sequence_namespace.oid = sequence_relation.relnamespace
       join pg_depend dependency on dependency.classid = 'pg_class'::regclass
        and dependency.objid = sequence_relation.oid
        and dependency.refclassid = 'pg_class'::regclass
        and dependency.deptype in ('a', 'i')
       join pg_class table_relation on table_relation.oid = dependency.refobjid
       join pg_namespace table_namespace on table_namespace.oid = table_relation.relnamespace
       where sequence_relation.relkind = 'S'
         and sequence_namespace.nspname='public'
         and table_namespace.nspname='public'
         and table_relation.relname = any($1::text[])
       order by sequence_relation.relname`,
      [tables]
    );
    assert.ok(sequenceRows.rows.some(row =>
      row.sequence_name === 'witness_license_authority_audit_audit_id_seq'
    ), 'Authority audit identity sequence must be discovered');
    for (const sequence of sequenceRows.rows) {
      for (const role of publicRoles) {
        for (const privilege of ['SELECT', 'UPDATE', 'USAGE']) {
          const access = await pool.query(
            'select has_sequence_privilege($1, format(\'public.%I\', $2::text), $3) as value',
            [role, sequence.sequence_name, privilege]
          );
          assert.equal(access.rows[0].value, false,
            sequence.sequence_name + ': ' + role + ' must not retain sequence ' + privilege);
        }
      }
      const publicAccess = await pool.query(
        `select coalesce(bool_or(
           a.grantee = 0 and a.privilege_type = any($2::text[])
         ), false) as value
         from pg_class s
         join pg_namespace n on n.oid=s.relnamespace
         left join lateral aclexplode(coalesce(s.relacl, acldefault('S'::"char", s.relowner))) a on true
         where n.nspname='public' and s.relname=$1
         group by s.relname`,
        [sequence.sequence_name, ['SELECT','UPDATE','USAGE']]
      );
      assert.equal(publicAccess.rows[0].value, false,
        sequence.sequence_name + ': PUBLIC sequence grants must be revoked');
    }

    await pool.query(
      `insert into witness_license_authority_records
       (license_id, record, lease_generation, created_at, updated_at)
       values ($1, $2::jsonb, 0, now(), now())`,
      ['lic_rls_probe', JSON.stringify({
        licenseId: 'lic_rls_probe',
        leaseGeneration: 0
      })]
    );

    await pool.query(
      'grant select, insert, update, delete on all tables in schema public to "' + runtimeRole + '"'
    );
    await pool.query(
      'grant usage, select on sequence public.witness_license_authority_audit_audit_id_seq to "' + serviceRole + '"'
    );

    const runtimeClient = await new pg.Client({connectionString: adminUrl});
    await runtimeClient.connect();
    try {
      await runtimeClient.query('set role "' + runtimeRole + '"');
      const hidden = await runtimeClient.query(
        'select count(*)::int as count from witness_license_authority_records'
      );
      assert.equal(hidden.rows[0].count, 0, 'non-bypass runtime role must not see Authority rows under RLS');

      await assert.rejects(
        runtimeClient.query(
          `insert into witness_license_authority_records
           (license_id, record, lease_generation, created_at, updated_at)
           values ('lic_rls_runtime_insert', '{"licenseId":"lic_rls_runtime_insert","leaseGeneration":0}'::jsonb, 0, now(), now())`
        ),
        /row-level security|permission denied/i
      );
    } finally {
      await runtimeClient.end();
    }

    const serviceClient = new pg.Client({connectionString: adminUrl});
    await serviceClient.connect();
    try {
      await serviceClient.query('set role "' + serviceRole + '"');
      await pool.query('grant select on table witness_license_authority_records to PUBLIC');
      await assert.rejects(
        assertAuthorityDatabasePosture(serviceClient, { expectedRole: serviceRole }),
        error => error?.code === 'AUTHORITY_DB_POSTURE_UNSAFE'
      );
      await assert.rejects(
        verifyAuthorityDatabaseForPreflight({
          pool: serviceClient,
          expectedRole: serviceRole
        }),
        error => error?.code === 'AUTHORITY_DB_POSTURE_UNSAFE'
      );
      await pool.query('revoke all on table witness_license_authority_records from PUBLIC');

      const posture = await assertAuthorityDatabasePosture(serviceClient, {
        expectedRole: serviceRole
      });
      assert.equal(posture.valid, true, 'BYPASSRLS service role must satisfy live Authority DB posture');
      assert.equal(posture.currentUser, serviceRole);
      assert.equal(posture.currentRole, serviceRole);
      assert.equal(posture.currentUserBypassRls, true);
      const preflight = await verifyAuthorityDatabaseForPreflight({
        pool: serviceClient,
        expectedRole: serviceRole
      });
      assert.equal(preflight.reachable, true);
      assert.equal(preflight.schema.valid, true);
      assert.equal(preflight.posture.valid, true);
      assert.equal(preflight.posture.expectedRole, serviceRole);
      assert.equal(preflight.posture.currentUser, serviceRole);


      const visible = await serviceClient.query(
        'select count(*)::int as count from witness_license_authority_records where license_id=$1',
        ['lic_rls_probe']
      );
      assert.equal(visible.rows[0].count, 1, 'BYPASSRLS service path must retain privileged access');
    } finally {
      await serviceClient.end();
    }

    const ownerVisible = await pool.query(
      'select count(*)::int as count from witness_license_authority_records where license_id=$1',
      ['lic_rls_probe']
    );
    assert.equal(ownerVisible.rows[0].count, 1, 'Authority owner path must remain operational');
  } finally {
    await pool.query(
      "delete from witness_license_authority_records where license_id = 'lic_rls_probe'"
    ).catch(() => {});
    await pool.query('rollback').catch(() => {});
    for (const role of rolesCreated.reverse()) {
      await dropRole(pool, role).catch(() => {});
    }
    await pool.end();
  }
});

test('Authority lockdown revokes PUBLIC table and sequence grants even when anon role is absent', {skip: !adminUrl}, async () => {
  const pool = new pg.Pool({connectionString: adminUrl, max: 4});
  const roles = ['anon', 'authenticated'];
  try {
    // This test requires a fresh disposable PostgreSQL database. Never drop
    // Supabase Data API roles that already exist in the target database.
    for (const role of roles) {
      if (await roleExists(pool, role)) {
        throw new Error('Expected absent Data API role in fresh RLS test database; refusing to drop existing role: ' + role);
      }
    }
    for (const migration of [
      '001_authority.sql',
      '002_lease_orchestration.sql',
      '003_billing_idempotency.sql',
      '004_license_fulfillment.sql'
    ]) {
      await pool.query(await readMigration(migration));
    }
    await pool.query('grant all privileges on table witness_license_authority_records to PUBLIC');
    await pool.query('grant all privileges on sequence public.witness_license_authority_audit_audit_id_seq to PUBLIC');
    await pool.query(await readMigration('005_authority_api_lockdown.sql'));

    const publicTablePrivilege = await pool.query(
      `select coalesce(bool_or(
         a.grantee = 0 and a.privilege_type = any($2::text[])
       ), false) as value
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       left join lateral aclexplode(coalesce(c.relacl, acldefault('r'::"char", c.relowner))) a on true
       where n.nspname = 'public' and c.relname = $1
       group by c.relname`,
      ['witness_license_authority_records', ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']]
    );
    assert.equal(publicTablePrivilege.rows[0].value, false,
      'PUBLIC table privileges must be revoked even if anon role does not exist');

    const publicSequencePrivilege = await pool.query(
      `select coalesce(bool_or(
         a.grantee = 0 and a.privilege_type = any($2::text[])
       ), false) as value
       from pg_class s
       join pg_namespace n on n.oid = s.relnamespace
       left join lateral aclexplode(coalesce(s.relacl, acldefault('S'::"char", s.relowner))) a on true
       where n.nspname = 'public' and s.relname = $1
       group by s.relname`,
      ['witness_license_authority_audit_audit_id_seq', ['SELECT','UPDATE','USAGE']]
    );
    assert.equal(publicSequencePrivilege.rows[0].value, false,
      'PUBLIC sequence privileges must be revoked even if anon role does not exist');
  } finally {
    await pool.query('revoke all on table witness_license_authority_records from PUBLIC').catch(() => {});
    await pool.query('revoke all on sequence public.witness_license_authority_audit_audit_id_seq from PUBLIC').catch(() => {});
    await pool.end();
  }
});


test('Authority lockdown refuses unsafe global table/sequence/function defaults', {skip: !adminUrl}, async () => {
  const pool = new pg.Pool({connectionString: adminUrl, max: 4});
  const rolesCreated = [];
  const probes = [
    {
      grant: 'alter default privileges for role postgres grant select on tables to PUBLIC',
      revoke: 'alter default privileges for role postgres revoke select on tables from PUBLIC'
    },
    {
      grant: 'alter default privileges for role postgres grant usage on sequences to PUBLIC',
      revoke: 'alter default privileges for role postgres revoke usage on sequences from PUBLIC'
    },
    {
      // This one is global rather than schema-specific and must be rejected
      // because the rollout deliberately avoids silently widening the change.
      grant: 'alter default privileges for role postgres grant execute on functions to anon',
      revoke: 'alter default privileges for role postgres revoke execute on functions from anon'
    }
  ];
  try {
    // Keep this test independently runnable instead of relying on another test's setup.
    await ensureRoleExists(pool, 'anon', rolesCreated);
    for (const migration of [
      '001_authority.sql',
      '002_lease_orchestration.sql',
      '003_billing_idempotency.sql',
      '004_license_fulfillment.sql'
    ]) {
      await pool.query(await readMigration(migration));
    }

    for (const probe of probes) {
      await pool.query(probe.grant);
      await assert.rejects(
        pool.query(await readMigration('005_authority_api_lockdown.sql')),
        /AUTHORITY_RLS_ROLLOUT_GLOBAL_DEFAULT_ACL_UNSAFE/
      );
      await pool.query('rollback').catch(() => {});
      await pool.query(probe.revoke);
    }
  } finally {
    await pool.query('rollback').catch(() => {});
    for (const probe of probes) {
      await pool.query(probe.revoke).catch(() => {});
    }
    for (const role of rolesCreated.reverse()) {
      await dropRole(pool, role).catch(() => {});
    }
    await pool.end();
  }
});


test('Authority lockdown fails closed on global function EXECUTE grants to Data API roles', {skip: !adminUrl}, async () => {
  const pool = new pg.Pool({connectionString: adminUrl, max: 4});
  const rolesCreated = [];
  try {
    await ensureRoleExists(pool, 'authenticated', rolesCreated);
    for (const migration of [
      '001_authority.sql',
      '002_lease_orchestration.sql',
      '003_billing_idempotency.sql',
      '004_license_fulfillment.sql'
    ]) {
      await pool.query(await readMigration(migration));
    }
    await pool.query('alter default privileges for role postgres grant execute on functions to authenticated');
    await assert.rejects(
      pool.query(await readMigration('005_authority_api_lockdown.sql')),
      /AUTHORITY_RLS_ROLLOUT_GLOBAL_DEFAULT_ACL_UNSAFE/
    );
  } finally {
    await pool.query('rollback').catch(() => {});
    await pool.query('alter default privileges for role postgres revoke execute on functions from authenticated').catch(() => {});
    for (const role of rolesCreated.reverse()) {
      await dropRole(pool, role).catch(() => {});
    }
    await pool.end();
  }
});
