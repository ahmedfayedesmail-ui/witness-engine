import {
  AUTHORITY_PERSISTENCE_TABLES,
  BILLING_PERSISTENCE_TABLES
} from './schema-contract.js';

export const AUTHORITY_DB_POSTURE_TABLES = Object.freeze([
  ...AUTHORITY_PERSISTENCE_TABLES,
  ...BILLING_PERSISTENCE_TABLES
]);

const SAFE_ROLE_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;
const TABLE_PRIVILEGES = Object.freeze([
  'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'
]);
const PUBLIC_TABLE_PRIVILEGES = Object.freeze([...TABLE_PRIVILEGES, 'MAINTAIN']);
const SEQUENCE_PRIVILEGES = Object.freeze(['SELECT', 'UPDATE', 'USAGE']);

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

async function inspectTables(pool, {currentUser, anonymousRoles, serverVersionNum}) {
  // PostgreSQL 17 added MAINTAIN. Only query privileges supported by this server.
  const tablePrivileges = serverVersionNum >= 170000
    ? [...TABLE_PRIVILEGES, 'MAINTAIN']
    : [...TABLE_PRIVILEGES];
  const privilegeColumns = tablePrivileges.map(privilege =>
    'has_table_privilege($1, format(\'public.%I\', c.relname), \''
      + privilege + '\') as current_' + privilege.toLowerCase()
  ).join(', ');
  const result = await pool.query(
    'select c.relname as table_name, pg_get_userbyid(c.relowner) as owner_role, '
      + 'c.relrowsecurity as rls_enabled, '
      + '(c.relowner = (select oid from pg_roles where rolname = $1)) as current_user_is_owner, '
      + privilegeColumns + ', '
      + 'coalesce(bool_or(a.grantee = 0 and a.privilege_type = ANY($3::text[])), false) as public_privileges '
      + 'from pg_class c join pg_namespace n on n.oid = c.relnamespace '
      + 'left join lateral aclexplode(coalesce(c.relacl, acldefault(\'r\'::"char", c.relowner))) a on true '
      + 'where n.nspname = \'public\' and c.relkind in (\'r\', \'p\') '
      + 'and c.relname = any($2::text[]) '
      + 'group by c.relname, c.relrowsecurity, c.relowner '
      + 'order by c.relname',
    [currentUser, AUTHORITY_DB_POSTURE_TABLES, PUBLIC_TABLE_PRIVILEGES]
  );

  const byName = new Map((result.rows || []).map(row => [String(row.table_name), row]));
  const missing = AUTHORITY_DB_POSTURE_TABLES.filter(name => !byName.has(name));
  if (missing.length) {
    fail('AUTHORITY_DB_POSTURE_SCHEMA_INCOMPLETE',
      'Authority database posture is missing required tables.',
      {missingTables: missing});
  }

  const tables = AUTHORITY_DB_POSTURE_TABLES.map(name => {
    const row = byName.get(name);
    const ownerRole = String(row.owner_role || '').trim();
    if (!SAFE_ROLE_PATTERN.test(ownerRole)) {
      fail('AUTHORITY_DB_POSTURE_OWNER_UNAVAILABLE',
        'Authority table owner could not be determined.',
        {table: name});
    }
    const anonymous = Object.create(null);
    for (const role of anonymousRoles) {
      anonymous[role] = Object.fromEntries(
        tablePrivileges.map(privilege => [privilege.toLowerCase(), false])
      );
      anonymous[role].exists = false;
    }
    const currentPrivileges = Object.fromEntries(
      tablePrivileges.map(privilege => [
        privilege.toLowerCase(), Boolean(row['current_' + privilege.toLowerCase()])
      ])
    );
    return {
      table: name,
      ownerRole,
      rlsEnabled: Boolean(row.rls_enabled),
      currentUserIsOwner: Boolean(row.current_user_is_owner),
      currentPrivileges,
      publicPrivileges: Boolean(row.public_privileges),
      anonymous
    };
  });

  for (const role of anonymousRoles) {
    const existsResult = await pool.query(
      'select exists(select 1 from pg_roles where rolname = $1) as exists',
      [role]
    );
    if (!existsResult.rows?.[0]?.exists) continue;
    for (const table of tables) {
      const privilegeColumns = tablePrivileges.map(privilege =>
        'has_table_privilege($1, format(\'public.%I\', $2::text), \''
          + privilege + '\') as ' + privilege.toLowerCase() + '_priv'
      ).join(', ');
      const result = await pool.query('select ' + privilegeColumns, [role, table.table]);
      const row = result.rows?.[0] || {};
      table.anonymous[role] = {
        exists: true,
        ...Object.fromEntries(tablePrivileges.map(privilege => [
          privilege.toLowerCase(), Boolean(row[privilege.toLowerCase() + '_priv'])
        ]))
      };
    }
  }
  return tables;
}

async function inspectSequences(pool, {currentUser, anonymousRoles, roleSet}) {
  const result = await pool.query(
    'select sequence_relation.relname as sequence_name, table_relation.relname as table_name, '
      + 'has_sequence_privilege($1, format(\'public.%I\', sequence_relation.relname), \'USAGE\') as current_usage, '
      + 'has_sequence_privilege($1, format(\'public.%I\', sequence_relation.relname), \'UPDATE\') as current_update, '
      + 'coalesce(bool_or(a.grantee = 0 and a.privilege_type = ANY($2::text[])), false) as public_privileges '
      + 'from pg_class sequence_relation '
      + 'join pg_namespace sequence_namespace on sequence_namespace.oid = sequence_relation.relnamespace '
      + 'join pg_depend dependency on dependency.classid = \'pg_class\'::regclass '
      + 'and dependency.objid = sequence_relation.oid and dependency.refclassid = \'pg_class\'::regclass '
      + 'and dependency.deptype in (\'a\', \'i\') '
      + 'join pg_class table_relation on table_relation.oid = dependency.refobjid '
      + 'join pg_namespace table_namespace on table_namespace.oid = table_relation.relnamespace '
      + 'left join lateral aclexplode(coalesce(sequence_relation.relacl, acldefault(\'S\'::"char", sequence_relation.relowner))) a on true '
      + 'where sequence_relation.relkind = \'S\' and sequence_namespace.nspname = \'public\' '
      + 'and table_namespace.nspname = \'public\' and table_relation.relname = any($3::text[]) '
      + 'group by sequence_relation.relname, sequence_relation.relowner, table_relation.relname '
      + 'order by sequence_relation.relname',
    [currentUser, SEQUENCE_PRIVILEGES, AUTHORITY_DB_POSTURE_TABLES]
  );

  const sequences = (result.rows || []).map(row => ({
    sequence: String(row.sequence_name),
    table: String(row.table_name),
    currentCanNextValue: Boolean(row.current_usage) || Boolean(row.current_update),
    publicPrivileges: Boolean(row.public_privileges),
    anonymous: Object.create(null)
  }));
  if (!sequences.some(sequence => sequence.table === 'witness_license_authority_audit')) {
    fail('AUTHORITY_DB_POSTURE_SEQUENCE_INCOMPLETE',
      'Authority database posture is missing the audit identity sequence.',
      {missingSequenceForTable: 'witness_license_authority_audit'});
  }
  for (const role of anonymousRoles) {
    const roleExists = roleSet.has(role);
    for (const sequence of sequences) {
      if (!roleExists) {
        sequence.anonymous[role] = {exists:false, select:false, update:false, usage:false};
        continue;
      }
      const columns = SEQUENCE_PRIVILEGES.map(privilege =>
        'has_sequence_privilege($1, format(\'public.%I\', $2::text), \''
          + privilege + '\') as ' + privilege.toLowerCase() + '_priv'
      ).join(', ');
      const privilegeResult = await pool.query(
        'select ' + columns, [role, sequence.sequence]
      );
      const row = privilegeResult.rows?.[0] || {};
      sequence.anonymous[role] = {
        exists: true,
        select: Boolean(row.select_priv),
        update: Boolean(row.update_priv),
        usage: Boolean(row.usage_priv)
      };
    }
  }
  return sequences;
}

async function inspectDefaultPrivileges(pool, ownerRoles) {
  const owners = [...new Set(
    ownerRoles.map(value => String(value || '').trim()).filter(value => SAFE_ROLE_PATTERN.test(value))
  )];
  if (!owners.length) {
    fail('AUTHORITY_DB_POSTURE_OWNER_UNAVAILABLE',
      'Authority table owners could not be determined for default privilege inspection.');
  }

  const [result, globalFunctionDefaults] = await Promise.all([
    pool.query(
      `select pg_get_userbyid(d.defaclrole) as owner_role,
         coalesce(n.nspname, '<global>') as schema_name,
         d.defaclobjtype::text as object_type,
         case when a.grantee = 0 then 'PUBLIC' else r.rolname end as grantee,
         a.privilege_type
       from pg_default_acl d
       left join pg_namespace n on n.oid = d.defaclnamespace
       cross join lateral aclexplode(d.defaclacl) a
       left join pg_roles r on r.oid = a.grantee
       where pg_get_userbyid(d.defaclrole) = any($1::text[])
         and (
           (n.nspname = 'public' and d.defaclobjtype in ('r', 'S', 'f'))
           or (d.defaclnamespace = 0 and d.defaclobjtype in ('r', 'S', 'f'))
         )
       order by owner_role, schema_name, object_type, grantee, a.privilege_type`,
      [owners]
    ),
    // Test the catalog row directly: a valid global override may have an empty
    // ACL array, in which case aclexplode() returns no rows for that override.
    pool.query(
      `select pg_get_userbyid(d.defaclrole) as owner_role
       from pg_default_acl d
       where d.defaclnamespace = 0
         and d.defaclobjtype = 'f'
         and pg_get_userbyid(d.defaclrole) = any($1::text[])`,
      [owners]
    )
  ]);

  const rows = result.rows || [];
  const globalFunctionOverrides = new Set(
    (globalFunctionDefaults.rows || []).map(row => String(row.owner_role))
  );
  const findings = [];

  // PostgreSQL's built-in PUBLIC EXECUTE default is global. If there is no
  // global function ACL override for an owner, future functions remain public.
  for (const ownerRole of owners) {
    if (!globalFunctionOverrides.has(ownerRole)) {
      findings.push(Object.freeze({
        ownerRole,
        schemaName: '<global>',
        objectType: 'f',
        grantee: 'PUBLIC',
        privilege: 'EXECUTE',
        reason: 'GLOBAL_FUNCTION_DEFAULT_NOT_OVERRIDDEN'
      }));
    }
  }

  const exposedRoles = new Set(['PUBLIC', 'anon', 'authenticated']);
  for (const row of rows) {
    const schemaName = String(row.schema_name);
    const objectType = String(row.object_type);
    const grantee = String(row.grantee);
    const privilege = String(row.privilege_type).toUpperCase();
    if (!exposedRoles.has(grantee)) continue;

    const tablePrivilege = objectType === 'r' &&
      (schemaName === 'public' || schemaName === '<global>') &&
      ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'].includes(privilege);
    const sequencePrivilege = objectType === 'S' &&
      (schemaName === 'public' || schemaName === '<global>') &&
      ['SELECT','UPDATE','USAGE'].includes(privilege);
    const publicSchemaFunctionPrivilege = objectType === 'f' && schemaName === 'public' &&
      privilege === 'EXECUTE';
    const globalFunctionPrivilege = objectType === 'f' && schemaName === '<global>' &&
      privilege === 'EXECUTE';

    if (tablePrivilege || sequencePrivilege || publicSchemaFunctionPrivilege || globalFunctionPrivilege) {
      findings.push(Object.freeze({
        ownerRole: String(row.owner_role),
        schemaName,
        objectType,
        grantee,
        privilege
      }));
    }
  }

  return Object.freeze({
    valid: findings.length === 0,
    findings: Object.freeze(findings)
  });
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

  const [connection, roleSet, versionResult] = await Promise.all([
    inspectConnection(pool),
    inspectRoles(pool, [expected, ...roles]),
    pool.query('select current_setting(\'server_version_num\')::int as server_version_num')
  ]);
  const serverVersionNum = Number(versionResult.rows?.[0]?.server_version_num);
  if (!Number.isInteger(serverVersionNum) || serverVersionNum < 10000) {
    fail('AUTHORITY_DB_POSTURE_UNAVAILABLE', 'Authority database server version could not be determined.');
  }

  const tables = await inspectTables(pool, {
    currentUser: connection.currentUser, anonymousRoles: roles, serverVersionNum
  });
  const sequences = await inspectSequences(pool, {
    currentUser: connection.currentUser, anonymousRoles: roles, roleSet
  });
  const defaultPrivileges = await inspectDefaultPrivileges(
    pool,
    [...new Set(tables.map(table => table.ownerRole))]
  );
  const expectedRoleExists = roleSet.has(expected);
  const identityMatch =
    connection.currentUser === expected && connection.currentRole === expected;

  const tablesValid = tables.every(table =>
    table.rlsEnabled &&
    (connection.currentUserBypassRls || table.currentUserIsOwner) &&
    ['select', 'insert', 'update', 'delete'].every(privilege => table.currentPrivileges[privilege]) &&
    !table.publicPrivileges &&
    roles.every(role => {
      const grants = table.anonymous[role];
      return !grants.exists || Object.entries(grants).every(([privilege, granted]) =>
        privilege === 'exists' || !granted
      );
    })
  );
  const sequencesValid = sequences.every(sequence =>
    sequence.currentCanNextValue &&
    !sequence.publicPrivileges &&
    roles.every(role => {
      const grants = sequence.anonymous[role];
      return !grants.exists || (!grants.select && !grants.update && !grants.usage);
    })
  );

  return Object.freeze({
    valid: expectedRoleExists && identityMatch && tablesValid && sequencesValid && defaultPrivileges.valid,
    expectedRole: expected, expectedRoleExists,
    defaultPrivilegesValid: defaultPrivileges.valid,
    defaultPrivilegeFindings: Object.freeze([...defaultPrivileges.findings]),
    currentUser: connection.currentUser, currentRole: connection.currentRole,
    currentUserBypassRls: connection.currentUserBypassRls, identityMatch,
    tables: Object.freeze(tables.map(table => Object.freeze({
      ...table,
      currentPrivileges: Object.freeze(table.currentPrivileges),
      anonymous: Object.freeze(Object.fromEntries(
        Object.entries(table.anonymous).map(([role, value]) => [role, Object.freeze(value)])
      ))
    }))),
    sequences: Object.freeze(sequences.map(sequence => Object.freeze({
      ...sequence,
      anonymous: Object.freeze(Object.fromEntries(
        Object.entries(sequence.anonymous).map(([role, value]) => [role, Object.freeze(value)])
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
        defaultPrivilegesValid: inspection.defaultPrivilegesValid,
        invalidDefaultPrivileges: inspection.defaultPrivilegeFindings.map(item =>
          item.ownerRole + ':' + item.objectType + ':' + item.grantee + ':' + item.privilege
            + (item.reason ? ':' + item.reason : '')
        ),
        invalidTables: inspection.tables
          .filter(table =>
            !table.rlsEnabled ||
            ['select', 'insert', 'update', 'delete'].some(privilege => !table.currentPrivileges[privilege]) ||
            table.publicPrivileges ||
            Object.values(table.anonymous).some(grants =>
              grants.exists && Object.entries(grants).some(([privilege, granted]) =>
                privilege !== 'exists' && granted
              )
            )
          )
          .map(table => table.table),
        invalidSequences: inspection.sequences
          .filter(sequence =>
            !sequence.currentCanNextValue || sequence.publicPrivileges ||
            Object.values(sequence.anonymous).some(grants =>
              grants.exists && (grants.select || grants.update || grants.usage)
            )
          )
          .map(sequence => sequence.sequence)
      }
    );
  }

  return inspection;
}
