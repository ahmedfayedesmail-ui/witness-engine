import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

const databaseUrl = process.env.WITNESS_AUTHORITY_DATABASE_URL;
const privateTables = [
  'witness_license_authority_records',
  'witness_license_authority_audit',
  'witness_license_lease_orchestration',
  'witness_billing_idempotency',
  'witness_license_fulfillment'
];
const apiRoles = ['anon', 'authenticated', 'service_role'];
const tablePrivileges = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
const sequencePrivileges = ['USAGE', 'SELECT', 'UPDATE'];

function assertLoopbackDatabaseUrl(value) {
  const url = new URL(value);
  assert.ok(
    ['127.0.0.1', 'localhost', '::1'].includes(url.hostname),
    'access-control integration test may only run against a loopback PostgreSQL service'
  );
}

async function ensureSupabaseRoles(pool) {
  const definitions = {
    anon: 'NOLOGIN',
    authenticated: 'NOLOGIN',
    service_role: 'NOLOGIN BYPASSRLS'
  };

  for (const [role, attributes] of Object.entries(definitions)) {
    const exists = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
    if (exists.rowCount === 0) {
      await pool.query('CREATE ROLE ' + role + ' ' + attributes);
    }
  }
}

async function applyMigration(pool, name) {
  const migration = await fs.readFile(
    path.resolve('services/license-authority/migrations/' + name),
    'utf8'
  );
  await pool.query(migration);
}

async function hasPrivilege(pool, role, table, privilege) {
  const result = await pool.query(
    'SELECT has_table_privilege($1, $2, $3) AS allowed',
    [role, 'public.' + table, privilege]
  );
  return result.rows[0].allowed;
}

test('Authority API lockdown revokes existing and default grants while private DB owner remains usable', {skip: !databaseUrl}, async () => {
  assertLoopbackDatabaseUrl(databaseUrl);
  const pool = new pg.Pool({connectionString: databaseUrl, max: 4});

  try {
    await ensureSupabaseRoles(pool);

    // Apply the canonical lineage to an isolated PostgreSQL service. Migration 001
    // may already exist because the adapter integration job runs before this test.
    await applyMigration(pool, '001_authority.sql');
    await applyMigration(pool, '002_lease_orchestration.sql');

    // Recreate the observed Supabase ACL problem in the disposable database.
    // This proves the security migration removes existing broad grants as well.
    await pool.query('GRANT ALL PRIVILEGES ON TABLE public.witness_license_authority_records, public.witness_license_authority_audit, public.witness_license_lease_orchestration TO anon, authenticated, service_role');
    await pool.query('GRANT ALL PRIVILEGES ON SEQUENCE public.witness_license_authority_audit_audit_id_seq TO anon, authenticated, service_role');
    await pool.query(`
      DO $probe$
      BEGIN
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO anon, authenticated, service_role',
          current_user
        );
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO anon, authenticated, service_role',
          current_user
        );
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role',
          current_user
        );
      END
      $probe$;
    `);
    await applyMigration(pool, '003_billing_idempotency.sql');
    await applyMigration(pool, '004_license_fulfillment.sql');
    await applyMigration(pool, '005_private_authority_access.sql');

    const rls = await pool.query(
      'SELECT c.relname AS table_name, c.relrowsecurity AS enabled FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = \'public\' AND c.relname = ANY($1::text[]) ORDER BY c.relname',
      [privateTables]
    );
    assert.deepEqual(
      rls.rows.filter(row => row.enabled).map(row => row.table_name).sort(),
      [...privateTables].sort(),
      'all Authority and billing persistence tables must enable RLS'
    );

    for (const role of apiRoles) {
      for (const table of privateTables) {
        for (const privilege of tablePrivileges) {
          assert.equal(
            await hasPrivilege(pool, role, table, privilege),
            false,
            role + ' must not have ' + privilege + ' on ' + table
          );
        }
      }
    }

    for (const role of apiRoles) {
      for (const privilege of sequencePrivileges) {
        const result = await pool.query(
          'SELECT has_sequence_privilege($1, $2, $3) AS allowed',
          [role, 'public.witness_license_authority_audit_audit_id_seq', privilege]
        );
        assert.equal(result.rows[0].allowed, false, role + ' must not have ' + privilege + ' on the Authority audit sequence');
      }
    }

    // No policy is intentionally created for these internal-only tables. Verify
    // that RLS still prevents reads/writes if a table-level grant is accidentally
    // reintroduced later.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'INSERT INTO public.witness_license_authority_records (license_id, record, lease_generation, created_at, updated_at) VALUES ($1, $2::jsonb, 0, now(), now())',
        ['rls-negative-probe-seed', JSON.stringify({licenseId: 'rls-negative-probe-seed', leaseGeneration: 0})]
      );
      await client.query('GRANT SELECT, INSERT ON TABLE public.witness_license_authority_records TO anon');
      await client.query('SET LOCAL ROLE anon');
      const deniedRead = await client.query(
        'SELECT license_id FROM public.witness_license_authority_records WHERE license_id = $1',
        ['rls-negative-probe-seed']
      );
      assert.deepEqual(deniedRead.rows, [], 'RLS without policies must hide a seeded Authority row');
      await assert.rejects(
        client.query(
          'INSERT INTO public.witness_license_authority_records (license_id, record, lease_generation, created_at, updated_at) VALUES ($1, $2::jsonb, 0, now(), now())',
          ['rls-negative-probe', JSON.stringify({licenseId: 'rls-negative-probe', leaseGeneration: 0})]
        ),
        error => error.code === '42501'
      );
      await client.query('ROLLBACK');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    // Supabase defaults previously gave future tables to API roles. Verify the
    // migration revokes those defaults for tables subsequently created by this owner.
    await pool.query('CREATE TABLE public.witness_authority_acl_probe (id integer)');
    await pool.query('CREATE SEQUENCE public.witness_authority_acl_probe_seq');
    try {
      for (const role of apiRoles) {
        for (const privilege of tablePrivileges) {
          assert.equal(
            await hasPrivilege(pool, role, 'witness_authority_acl_probe', privilege),
            false,
            role + ' must not receive default ' + privilege + ' on future public tables'
          );
        }
      }
      for (const role of apiRoles) {
        for (const privilege of sequencePrivileges) {
          const result = await pool.query(
            'SELECT has_sequence_privilege($1, $2, $3) AS allowed',
            [role, 'public.witness_authority_acl_probe_seq', privilege]
          );
          assert.equal(result.rows[0].allowed, false, role + ' must not receive default ' + privilege + ' on future public sequences');
        }
      }
    } finally {
      await pool.query('DROP TABLE IF EXISTS public.witness_authority_acl_probe');
      await pool.query('DROP SEQUENCE IF EXISTS public.witness_authority_acl_probe_seq');
    }
    // Function EXECUTE is a separate PostgREST/RPC exposure boundary. The
    // migration must suppress PostgreSQL's built-in PUBLIC default and the
    // API-role defaults recreated above.
    await pool.query(
      "CREATE FUNCTION public.witness_authority_acl_probe_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1'"
    );
    try {
      const fn = await pool.query(
        "SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
          "WHERE n.nspname = 'public' AND p.proname = $1 AND p.prokind = 'f'",
        ['witness_authority_acl_probe_fn']
      );
      assert.equal(fn.rows.length, 1, 'future function probe must exist');
      const publicExecute = await pool.query(
        `SELECT COALESCE(bool_or(a.grantee = 0 AND a.privilege_type = 'EXECUTE'), false) AS allowed
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         LEFT JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f'::"char", p.proowner))) a ON true
         WHERE n.nspname = 'public' AND p.oid = $1::oid
         GROUP BY p.oid`,
        [fn.rows[0].oid]
      );
      assert.equal(publicExecute.rows[0].allowed, false,
        'future public functions must not inherit PUBLIC EXECUTE');
      for (const role of apiRoles) {
        const access = await pool.query(
          "SELECT has_function_privilege($1, $2::oid, 'EXECUTE') AS allowed",
          [role, fn.rows[0].oid]
        );
        assert.equal(access.rows[0].allowed, false,
          'future public functions must not inherit EXECUTE for ' + role);
      }
    } finally {
      await pool.query('DROP FUNCTION IF EXISTS public.witness_authority_acl_probe_fn()');
    }



    // Function EXECUTE is a separate Data API/RPC exposure boundary. Verify
    // both PostgreSQL's built-in PUBLIC default and the seeded API-role defaults.
    await pool.query(
      "CREATE FUNCTION public.witness_authority_acl_probe_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1'"
    );
    try {
      const fn = await pool.query(
        "SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
          "WHERE n.nspname = 'public' AND p.proname = $1 AND p.prokind = 'f'",
        ['witness_authority_acl_probe_fn']
      );
      assert.equal(fn.rows.length, 1, 'future function probe must exist');
      const publicExecute = await pool.query(
        `SELECT COALESCE(bool_or(a.grantee = 0 AND a.privilege_type = 'EXECUTE'), false) AS allowed
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         LEFT JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f'::"char", p.proowner))) a ON true
         WHERE n.nspname = 'public' AND p.oid = $1::oid
         GROUP BY p.oid`,
        [fn.rows[0].oid]
      );
      assert.equal(publicExecute.rows[0].allowed, false,
        'future public functions must not inherit PUBLIC EXECUTE');
      for (const role of apiRoles) {
        const access = await pool.query(
          "SELECT has_function_privilege($1, $2::oid, 'EXECUTE') AS allowed",
          [role, fn.rows[0].oid]
        );
        assert.equal(access.rows[0].allowed, false,
          'future public functions must not inherit EXECUTE for ' + role);
      }
    } finally {
      await pool.query('DROP FUNCTION IF EXISTS public.witness_authority_acl_probe_fn()');
    }

    // The direct PostgreSQL migration/runtime identity is the owner in this
    // controlled test and must retain access; service access is not via PostgREST.
    for (const table of privateTables) {
      await pool.query('SELECT count(*) FROM public.' + table);
    }
  } finally {
    await pool.end();
  }
});

    );
    await pool.query(
      'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role'
    );

    await applyMigration(pool, '003_billing_idempotency.sql');
    await applyMigration(pool, '004_license_fulfillment.sql');
    await applyMigration(pool, '005_private_authority_access.sql');

    const rls = await pool.query(
      'SELECT c.relname AS table_name, c.relrowsecurity AS enabled FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = \'public\' AND c.relname = ANY($1::text[]) ORDER BY c.relname',
      [privateTables]
    );
    assert.deepEqual(
      rls.rows.filter(row => row.enabled).map(row => row.table_name).sort(),
      [...privateTables].sort(),
      'all Authority and billing persistence tables must enable RLS'
    );

    for (const role of apiRoles) {
      for (const table of privateTables) {
        for (const privilege of tablePrivileges) {
          assert.equal(
            await hasPrivilege(pool, role, table, privilege),
            false,
            role + ' must not have ' + privilege + ' on ' + table
          );
        }
      }
    }

    for (const role of apiRoles) {
      for (const privilege of sequencePrivileges) {
        const result = await pool.query(
          'SELECT has_sequence_privilege($1, $2, $3) AS allowed',
          [role, 'public.witness_license_authority_audit_audit_id_seq', privilege]
        );
        assert.equal(result.rows[0].allowed, false, role + ' must not have ' + privilege + ' on the Authority audit sequence');
      }
    }

    // No policy is intentionally created for these internal-only tables. Verify
    // that RLS still prevents reads/writes if a table-level grant is accidentally
    // reintroduced later.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'INSERT INTO public.witness_license_authority_records (license_id, record, lease_generation, created_at, updated_at) VALUES ($1, $2::jsonb, 0, now(), now())',
        ['rls-negative-probe-seed', JSON.stringify({licenseId: 'rls-negative-probe-seed', leaseGeneration: 0})]
      );
      await client.query('GRANT SELECT, INSERT ON TABLE public.witness_license_authority_records TO anon');
      await client.query('SET LOCAL ROLE anon');
      const deniedRead = await client.query(
        'SELECT license_id FROM public.witness_license_authority_records WHERE license_id = $1',
        ['rls-negative-probe-seed']
      );
      assert.deepEqual(deniedRead.rows, [], 'RLS without policies must hide a seeded Authority row');
      await assert.rejects(
        client.query(
          'INSERT INTO public.witness_license_authority_records (license_id, record, lease_generation, created_at, updated_at) VALUES ($1, $2::jsonb, 0, now(), now())',
          ['rls-negative-probe', JSON.stringify({licenseId: 'rls-negative-probe', leaseGeneration: 0})]
        ),
        error => error.code === '42501'
      );
      await client.query('ROLLBACK');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    // Supabase defaults previously gave future tables to API roles. Verify the
    // migration revokes those defaults for tables subsequently created by this owner.
    await pool.query('CREATE TABLE public.witness_authority_acl_probe (id integer)');
    await pool.query('CREATE SEQUENCE public.witness_authority_acl_probe_seq');
    try {
      for (const role of apiRoles) {
        for (const privilege of tablePrivileges) {
          assert.equal(
            await hasPrivilege(pool, role, 'witness_authority_acl_probe', privilege),
            false,
            role + ' must not receive default ' + privilege + ' on future public tables'
          );
        }
      }
      for (const role of apiRoles) {
        for (const privilege of sequencePrivileges) {
          const result = await pool.query(
            'SELECT has_sequence_privilege($1, $2, $3) AS allowed',
            [role, 'public.witness_authority_acl_probe_seq', privilege]
          );
          assert.equal(result.rows[0].allowed, false, role + ' must not receive default ' + privilege + ' on future public sequences');
        }
      }
    } finally {
      await pool.query('DROP TABLE IF EXISTS public.witness_authority_acl_probe');
      await pool.query('DROP SEQUENCE IF EXISTS public.witness_authority_acl_probe_seq');
    }

    // The direct PostgreSQL migration/runtime identity is the owner in this
    // controlled test and must retain access; service access is not via PostgREST.
    for (const table of privateTables) {
      await pool.query('SELECT count(*) FROM public.' + table);
    }
  } finally {
    await pool.end();
  }
});
