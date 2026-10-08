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

test('Authority RLS rollout denies Data API roles while preserving privileged owner/service paths', {skip: !adminUrl}, async () => {
  const pool = new pg.Pool({connectionString: adminUrl, max: 8});
  const publicRoles = ['anon', 'authenticated'];
  const runtimeRole = 'witness_runtime_rls_test';
  const serviceRole = 'witness_service_rls_test';
  const rolesCreated = [];

  try {
    for (const role of [...publicRoles, runtimeRole, serviceRole]) {
      await dropRole(pool, role);
      await pool.query('create role "' + role + '"');
      rolesCreated.push(role);
    }
    await pool.query('alter role "' + runtimeRole + '" nologin');
    await pool.query('alter role "' + serviceRole + '" nologin bypassrls');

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
      await pool.query('grant select, insert, update, delete on table ' + table + ' to anon, authenticated, "' + runtimeRole + '", "' + serviceRole + '"');
    }

    await pool.query(await readMigration('005_authority_api_lockdown.sql'));
    await pool.query(
      "delete from witness_license_authority_records where license_id = 'lic_rls_probe'"
    );

    for (const table of tables) {
      for (const role of [...publicRoles, runtimeRole]) {
        for (const operation of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
          const privilege = await pool.query(
            'select has_table_privilege($1, $2, $3) as value',
            [role, table, operation]
          );
          if (role === runtimeRole) {
            assert.equal(
              privilege.rows[0].value,
              true,
              table + ': runtime role must retain its direct table grant before RLS enforcement'
            );
          } else {
            assert.equal(
              privilege.rows[0].value,
              false,
              table + ': ' + role + ' ' + operation + ' must be revoked'
            );
          }
        }
      }

      const rls = await pool.query(
        'select relrowsecurity as enabled, relforcerowsecurity as forced from pg_class where oid=$1::regclass',
        [table]
      );
      assert.equal(rls.rows[0].enabled, true, table + ': RLS must be enabled');
      assert.equal(rls.rows[0].forced, false, table + ': FORCE RLS must remain disabled for current owner runtime compatibility');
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
      const preflight = await verifyAuthorityDatabaseForPreflight({
        pool: serviceClient,
        expectedRole: serviceRole
      });
      assert.equal(posture.valid, true, 'BYPASSRLS service role must satisfy live Authority DB posture');
      assert.equal(posture.currentUser, serviceRole);
      assert.equal(posture.currentRole, serviceRole);
      assert.equal(posture.currentUserBypassRls, true);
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

test('Authority lockdown revokes PUBLIC even when anon role is absent', {skip: !adminUrl}, async () => {
  const pool = new pg.Pool({connectionString: adminUrl, max: 4});
  const roles = ['anon', 'authenticated'];
  try {
    for (const role of roles) {
      await dropRole(pool, role);
    }

    for (const migration of [
      '001_authority.sql',
      '002_lease_orchestration.sql',
      '003_billing_idempotency.sql',
      '004_license_fulfillment.sql'
    ]) {
      await pool.query(await readMigration(migration));
    }

    await pool.query('grant select on table witness_license_authority_records to PUBLIC');
    await pool.query(await readMigration('005_authority_api_lockdown.sql'));

    const publicPrivilege = await pool.query(
      `select coalesce(bool_or(
         a.grantee = 0 and a.privilege_type = 'SELECT'
       ), false) as value
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       left join lateral aclexplode(c.relacl) a on true
       where n.nspname = 'public'
         and c.relname = $1
       group by c.relname`,
      ['witness_license_authority_records']
    );
    assert.equal(
      publicPrivilege.rows[0].value,
      false,
      'PUBLIC SELECT must be revoked even when anon role does not exist'
    );
  } finally {
    await pool.query('revoke all on table witness_license_authority_records from PUBLIC').catch(() => {});
    await pool.end();
  }
});
