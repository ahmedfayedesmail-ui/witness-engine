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

export const PRIVATE_AUTHORITY_API_ROLES = Object.freeze([
  'anon',
  'authenticated',
  'service_role'
]);

const PRIVATE_TABLE_PRIVILEGES = Object.freeze([
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER'
]);

const PRIVATE_SEQUENCE_PRIVILEGES = Object.freeze([
  'SELECT',
  'UPDATE',
  'USAGE'
]);

export async function inspectPrivatePersistenceAccess(pool, tables = LIVE_PERSISTENCE_TABLES) {
  if (!pool || typeof pool.query !== 'function') {
    const error = new Error('Private persistence access check requires a pg-compatible pool.');
    error.code = 'AUTHORITY_SCHEMA_POOL_INVALID';
    throw error;
  }

  const requested = [...new Set(
    (Array.isArray(tables) ? tables : [])
      .map(value => String(value || '').trim())
      .filter(value => /^[a-z_][a-z0-9_]*$/.test(value))
  )];

  if (!requested.length) {
    const error = new Error('Private persistence access check requires at least one table name.');
    error.code = 'AUTHORITY_SCHEMA_TABLES_INVALID';
    throw error;
  }

  const relationResult = await pool.query(
    "select c.relname as table_name, c.relrowsecurity as rls_enabled " +
      "from pg_class c join pg_namespace n on n.oid = c.relnamespace " +
      "where n.nspname = $1 and c.relname = any($2::text[]) and c.relkind in ('r', 'p')",
    ['public', requested]
  );
  const relations = new Map((relationResult.rows || []).map(row => [String(row.table_name), row]));
  const missingTables = requested.filter(name => !relations.has(name));
  const rlsDisabled = requested.filter(name => relations.has(name) && relations.get(name).rls_enabled !== true);

  const runtimeIdentityResult = await pool.query(
    "select current_user as current_role, " +
      "count(*) filter (where pg_get_userbyid(c.relowner) = current_user) as owned_table_count " +
      "from pg_class c join pg_namespace n on n.oid = c.relnamespace " +
      "where n.nspname = 'public' and c.relname = any($1::text[]) and c.relkind in ('r', 'p')",
    [requested]
  );
  const runtimeIdentity = (runtimeIdentityResult.rows || [])[0] || null;
  const runtimeOwnsAllTables = Boolean(runtimeIdentity) &&
    Number(runtimeIdentity.owned_table_count) === requested.length;

  const versionResult = await pool.query(
    "select current_setting('server_version_num')::integer as value"
  );
  const serverVersionNum = Number(versionResult.rows?.[0]?.value);
  const tablePrivileges = serverVersionNum >= 170000
    ? [...PRIVATE_TABLE_PRIVILEGES, 'MAINTAIN']
    : [...PRIVATE_TABLE_PRIVILEGES];

  const rolesResult = await pool.query(
    'select rolname from pg_roles where rolname = any($1::text[])',
    [PRIVATE_AUTHORITY_API_ROLES]
  );
  const presentRoles = new Set((rolesResult.rows || []).map(row => String(row.rolname)));
  const missingRoles = PRIVATE_AUTHORITY_API_ROLES.filter(role => !presentRoles.has(role));

  let tableGrants = [];
  let sequenceGrants = [];
  let functionGrants = [];
  if (!missingTables.length && !missingRoles.length) {
    const tableGrantResult = await pool.query(
      'select t.table_name, r.role_name, p.privilege_name ' +
        'from unnest($1::text[]) as t(table_name) ' +
        'cross join unnest($2::text[]) as r(role_name) ' +
        'cross join unnest($3::text[]) as p(privilege_name) ' +
        "where has_table_privilege(r.role_name, format('%I.%I', 'public', t.table_name), p.privilege_name)",
      [requested, PRIVATE_AUTHORITY_API_ROLES, tablePrivileges]
    );
    tableGrants = (tableGrantResult.rows || []).map(row => ({
      table: String(row.table_name),
      role: String(row.role_name),
      privilege: String(row.privilege_name)
    }));

    const sequenceGrantResult = await pool.query(
      'select s.relname as sequence_name, t.relname as table_name, r.role_name, p.privilege_name ' +
        'from pg_class s ' +
        'join pg_namespace sn on sn.oid = s.relnamespace ' +
        'join pg_depend d on d.classid = \'pg_class\'::regclass and d.objid = s.oid ' +
        'and d.refclassid = \'pg_class\'::regclass and d.deptype in (\'a\', \'i\') ' +
        'join pg_class t on t.oid = d.refobjid ' +
        'join pg_namespace tn on tn.oid = t.relnamespace ' +
        'cross join unnest($1::text[]) as r(role_name) ' +
        'cross join unnest($2::text[]) as p(privilege_name) ' +
        "where sn.nspname = 'public' and tn.nspname = 'public' and s.relkind = 'S' " +
        'and t.relname = any($3::text[]) ' +
        "and has_sequence_privilege(r.role_name, format('%I.%I', sn.nspname, s.relname), p.privilege_name)",
      [PRIVATE_AUTHORITY_API_ROLES, PRIVATE_SEQUENCE_PRIVILEGES, requested]
    );
    sequenceGrants = (sequenceGrantResult.rows || []).map(row => ({
      sequence: String(row.sequence_name),
      table: String(row.table_name),
      role: String(row.role_name),
      privilege: String(row.privilege_name)
    }));

    const functionGrantResult = await pool.query(
      'select p.proname as function_name, pg_get_function_identity_arguments(p.oid) as arguments, ' +
        'r.role_name from pg_proc p join pg_namespace n on n.oid = p.pronamespace ' +
        'cross join unnest($1::text[]) as r(role_name) ' +
        "where n.nspname = 'public' and p.prokind = 'f' " +
        "and has_function_privilege(r.role_name, p.oid, 'EXECUTE')",
      [PRIVATE_AUTHORITY_API_ROLES]
    );
    functionGrants = (functionGrantResult.rows || []).map(row => ({
      function: String(row.function_name) + '(' + String(row.arguments || '') + ')',
      role: String(row.role_name)
    }));
  }

  return Object.freeze({
    valid: missingTables.length === 0 && rlsDisabled.length === 0 && runtimeOwnsAllTables &&
      missingRoles.length === 0 && tableGrants.length === 0 && sequenceGrants.length === 0 && functionGrants.length === 0,
    required: Object.freeze([...requested]),
    missingTables: Object.freeze([...missingTables]),
    rlsDisabled: Object.freeze([...rlsDisabled]),
    missingRoles: Object.freeze([...missingRoles]),
    runtimeIdentity: runtimeIdentity ? Object.freeze({
      role: String(runtimeIdentity.current_role),
      ownedTableCount: Number(runtimeIdentity.owned_table_count),
      ownsAllRequiredTables: runtimeOwnsAllTables
    }) : null,
    tableGrants: Object.freeze([...tableGrants]),
    sequenceGrants: Object.freeze([...sequenceGrants]),
    functionGrants: Object.freeze([...functionGrants])
  });
}

export async function assertPrivatePersistenceAccess(pool) {
  const inspection = await inspectPrivatePersistenceAccess(pool, LIVE_PERSISTENCE_TABLES);
  if (!inspection.valid) {
    const parts = [];
    if (inspection.missingTables.length) parts.push('missing tables=' + inspection.missingTables.join(','));
    if (inspection.rlsDisabled.length) parts.push('RLS disabled=' + inspection.rlsDisabled.join(','));
    if (!inspection.runtimeIdentity || !inspection.runtimeIdentity.ownsAllRequiredTables) {
      parts.push('runtime role must own all required private tables; observed=' + String(inspection.runtimeIdentity?.role || 'unknown') + ', owned=' + String(inspection.runtimeIdentity?.ownedTableCount ?? 0));
    }
    if (inspection.missingRoles.length) parts.push('missing API roles=' + inspection.missingRoles.join(','));
    if (inspection.tableGrants.length) parts.push('API table grants=' + inspection.tableGrants.map(x => x.role + ':' + x.table + ':' + x.privilege).join(','));
    if (inspection.sequenceGrants.length) parts.push('API sequence grants=' + inspection.sequenceGrants.map(x => x.role + ':' + x.sequence + ':' + x.privilege).join(','));
    if (inspection.functionGrants.length) parts.push('API function EXECUTE grants=' + inspection.functionGrants.map(x => x.role + ':' + x.function).join(','));
    const error = new Error('WITNESS Authority API access contract is incomplete: ' + parts.join('; '));
    error.code = 'AUTHORITY_API_ACCESS_INCOMPLETE';
    error.accessInspection = inspection;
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
