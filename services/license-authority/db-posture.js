import {
  AUTHORITY_PERSISTENCE_TABLES,
  BILLING_PERSISTENCE_TABLES
} from './schema-contract.js';

export const AUTHORITY_DB_POSTURE_TABLES = Object.freeze([
  ...AUTHORITY_PERSISTENCE_TABLES,
  ...BILLING_PERSISTENCE_TABLES
]);

const SAFE_ROLE_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;

function fail(code, message, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  throw error;
}

function assertRoleName(role, field = 'expectedRole') {
  if (typeof role !== 'string' || !SAFE_ROLE_PATTERN.test(role.trim())) {
    fail(
      'AUTHORITY_DB_ROLE_INVALID',
      'Authority database expected role must be a lowercase PostgreSQL identifier.',
      {field}
    );
  }
  return role.trim();
}

function assertPool(pool) {
  if (!pool || typeof pool.query !== 'function') {
    fail('AUTHORITY_DB_POSTURE_POOL_INVALID', 'Authority database posture check requires a pg-compatible pool.');
  }
  return pool;
}

async function inspectRoles(pool, names) {
  const result = await pool.query(
    'select rolname from pg_roles where rolname = any($1::text[])',
    [names]
  );
  return new Set((result.rows || []).map(row => String(row.rolname)));
}

async function inspectConnection(pool) {
  const result = await pool.query(
    `select
       current_user as current_user,
       current_role as current_role,
       coalesce((select rolbypassrls from pg_roles where rolname = current_user), false) as current_user_bypass_rls`
  );
  const row = result.rows?.[0];
  if (!row?.current_user || !row?.current_role) {
    fail('AUTHORITY_DB_POSTURE_UNAVAILABLE', 'Authority database connection role could not be determined.');
  }
  return {
    currentUser: String(row.current_user),
    currentRole: String(row.current_role),
    currentUserBypassRls: Boolean(row.current_user_bypass_rls)
  };
}

async function inspectTables(pool, {currentUser, anonymousRoles}) {
  const result = await pool.query(
    `select
       c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       (c.relowner = (select oid from pg_roles where rolname = $1)) as current_user_is_owner,
       has_table_privilege($1, format('public.%I', c.relname), 'SELECT') as current_select,
       has_table_privilege($1, format('public.%I', c.relname), 'INSERT') as current_insert,
       has_table_privilege($1, format('public.%I', c.relname), 'UPDATE') as current_update,
       has_table_privilege($1, format('public.%I', c.relname), 'DELETE') as current_delete,
       coalesce(bool_or(
         a.grantee = 0
         and a.privilege_type in ('SELECT','INSERT','UPDATE','DELETE')
       ), false) as public_dml
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     left join lateral aclexplode(
       coalesce(c.relacl, acldefault('r', c.relowner))
     ) a on true
     where n.nspname = 'public'
       and c.relkind = 'r'
       and c.relname = any($2::text[])
     group by c.relname, c.relrowsecurity, c.relowner
     order by c.relname`,
    [currentUser, AUTHORITY_DB_POSTURE_TABLES]
  );

  const byName = new Map(
    (result.rows || []).map(row => [String(row.table_name), row])
  );

  const missing = AUTHORITY_DB_POSTURE_TABLES.filter(name => !byName.has(name));
  if (missing.length) {
    fail(
      'AUTHORITY_DB_POSTURE_SCHEMA_INCOMPLETE',
      'Authority database posture check is missing required tables.',
      {missingTables: missing}
    );
  }

  const tables = AUTHORITY_DB_POSTURE_TABLES.map(name => {
    const row = byName.get(name);
    const anonymous = Object.create(null);
    for (const role of anonymousRoles) {
      anonymous[role] = {
        exists: false,
        select: false,
        insert: false,
        update: false,
        delete: false
      };
    }
    return {
      table: name,
      rlsEnabled: Boolean(row.rls_enabled),
      currentUserIsOwner: Boolean(row.current_user_is_owner),
      currentPrivileges: {
        select: Boolean(row.current_select),
        insert: Boolean(row.current_insert),
        update: Boolean(row.current_update),
        delete: Boolean(row.current_delete)
      },
      publicDml: Boolean(row.public_dml),
      anonymous
    };
  });

  if (anonymousRoles.length) {
    for (const role of anonymousRoles) {
      const existsResult = await pool.query(
        'select exists(select 1 from pg_roles where rolname = $1) as exists',
        [role]
      );
      if (!existsResult.rows?.[0]?.exists) continue;
      for (const table of tables) {
        const result = await pool.query(
          `select
             has_table_privilege($1, format('public.%I', $2::text), 'SELECT') as select_priv,
             has_table_privilege($1, format('public.%I', $2::text), 'INSERT') as insert_priv,
             has_table_privilege($1, format('public.%I', $2::text), 'UPDATE') as update_priv,
             has_table_privilege($1, format('public.%I', $2::text), 'DELETE') as delete_priv`,
          [role, table.table]
        );
        const row = result.rows?.[0] || {};
        table.anonymous[role] = {
          exists: true,
          select: Boolean(row.select_priv),
          insert: Boolean(row.insert_priv),
          update: Boolean(row.update_priv),
          delete: Boolean(row.delete_priv)
        };
      }
    }
  }

  return tables;
}

export async function inspectAuthorityDatabasePosture(
  pool,
  {expectedRole, anonymousRoles = ['anon', 'authenticated']} = {}
) {
  assertPool(pool);
  const expected = assertRoleName(expectedRole);
  const roles = [...new Set(
    (Array.isArray(anonymousRoles) ? anonymousRoles : [])
      .map(value => String(value || '').trim())
      .filter(value => SAFE_ROLE_PATTERN.test(value))
  )];

  const [connection, roleSet] = await Promise.all([
    inspectConnection(pool),
    inspectRoles(pool, [expected, ...roles])
  ]);

  const tables = await inspectTables(pool, {
    currentUser: connection.currentUser,
    anonymousRoles: roles
  });

  const expectedRoleExists = roleSet.has(expected);
  const identityMatch =
    connection.currentUser === expected &&
    connection.currentRole === expected;

  const tablesValid = tables.every(table =>
    table.rlsEnabled &&
    (connection.currentUserBypassRls || table.currentUserIsOwner) &&
    table.currentPrivileges.select &&
    table.currentPrivileges.insert &&
    table.currentPrivileges.update &&
    table.currentPrivileges.delete &&
    !table.publicDml &&
    roles.every(role => {
      const posture = table.anonymous[role];
      return !posture.exists ||
        (!posture.select && !posture.insert && !posture.update && !posture.delete);
    })
  );

  return Object.freeze({
    valid: expectedRoleExists && identityMatch && tablesValid,
    expectedRole: expected,
    expectedRoleExists,
    currentUser: connection.currentUser,
    currentRole: connection.currentRole,
    currentUserBypassRls: connection.currentUserBypassRls,
    identityMatch,
    tables: Object.freeze(tables.map(table => Object.freeze({
      ...table,
      currentPrivileges: Object.freeze(table.currentPrivileges),
      anonymous: Object.freeze(Object.fromEntries(
        Object.entries(table.anonymous).map(([role, value]) => [role, Object.freeze(value)])
      ))
    })))
  });
}

export async function assertAuthorityDatabasePosture(
  pool,
  options = {}
) {
  let inspection;
  try {
    inspection = await inspectAuthorityDatabasePosture(pool, options);
  } catch (error) {
    if (error?.code?.startsWith('AUTHORITY_DB_POSTURE_')) throw error;
    fail(
      'AUTHORITY_DB_POSTURE_UNAVAILABLE',
      'Authority database security posture could not be verified.',
      {cause: String(error?.message || error || 'unknown').slice(0, 400)}
    );
  }

  if (!inspection.valid) {
    fail(
      'AUTHORITY_DB_POSTURE_UNSAFE',
      'Authority database role or privilege posture is unsafe for live billing.',
      {
        expectedRole: inspection.expectedRole,
        currentUser: inspection.currentUser,
        currentRole: inspection.currentRole,
        expectedRoleExists: inspection.expectedRoleExists,
        identityMatch: inspection.identityMatch,
        invalidTables: inspection.tables
          .filter(table =>
            !table.rlsEnabled ||
            !table.currentPrivileges.select ||
            !table.currentPrivileges.insert ||
            !table.currentPrivileges.update ||
            !table.currentPrivileges.delete ||
            table.publicDml ||
            Object.values(table.anonymous).some(role =>
              role.exists && (role.select || role.insert || role.update || role.delete)
            )
          )
          .map(table => table.table)
      }
    );
  }

  return inspection;
}
