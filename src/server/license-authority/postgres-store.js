
import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';
import { assertPersistenceBoundary } from './boundaries.js';

export const POSTGRES_AUTHORITY_PERSISTENCE_ADAPTER = 'witness-license-authority-postgres-adapter.v1';
export const POSTGRES_AUTHORITY_RECORD_TABLE = 'witness_license_authority_records';
export const POSTGRES_AUTHORITY_AUDIT_TABLE = 'witness_license_authority_audit';

const GET_LICENSE_SQL =
  'SELECT record FROM ' + POSTGRES_AUTHORITY_RECORD_TABLE + ' WHERE license_id = $1';

const LOCK_LICENSE_SQL =
  'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))';

const PUT_LICENSE_SQL = [
  'INSERT INTO ' + POSTGRES_AUTHORITY_RECORD_TABLE + ' AS target',
  '  (license_id, record, lease_generation, created_at, updated_at)',
  'VALUES ($1, $2::jsonb, $3, $4::timestamptz, $5::timestamptz)',
  'ON CONFLICT (license_id) DO UPDATE',
  'SET record = EXCLUDED.record,',
  '    lease_generation = EXCLUDED.lease_generation,',
  '    updated_at = EXCLUDED.updated_at',
  'WHERE target.lease_generation <= EXCLUDED.lease_generation',
  'RETURNING record'
].join('\n');

const APPEND_AUDIT_SQL = [
  'INSERT INTO ' + POSTGRES_AUTHORITY_AUDIT_TABLE,
  '  (license_id, event, previous_state, state, changed_at, metadata, entry)',
  'VALUES ($1, $2, $3, $4, $5::timestamptz, $6::jsonb, $7::jsonb)',
  'RETURNING entry'
].join('\n');

const LEASE_OPERATION_TABLE = 'witness_license_lease_orchestration';
const GET_LEASE_OPERATION_SQL = [
  'SELECT operation_key AS "operationKey",',
  '       license_id AS "licenseId",',
  '       event,',
  '       status,',
  '       authority_state AS "authorityState",',
  '       lease,',
  '       metadata,',
  '       created_at AS "createdAt",',
  '       updated_at AS "updatedAt"',
  'FROM ' + LEASE_OPERATION_TABLE,
  'WHERE operation_key = $1'
].join('\n');

const PUT_LEASE_OPERATION_SQL = [
  'INSERT INTO ' + LEASE_OPERATION_TABLE,
  '  (operation_key, license_id, event, status, authority_state, lease, metadata, created_at, updated_at)',
  'VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::timestamptz, $9::timestamptz)',
  'ON CONFLICT (operation_key) DO UPDATE',
  'SET license_id = EXCLUDED.license_id,',
  '    event = EXCLUDED.event,',
  '    status = EXCLUDED.status,',
  '    authority_state = EXCLUDED.authority_state,',
  '    lease = EXCLUDED.lease,',
  '    metadata = EXCLUDED.metadata,',
  '    updated_at = EXCLUDED.updated_at',
  'RETURNING operation_key AS "operationKey", license_id AS "licenseId", event, status,',
  '          authority_state AS "authorityState", lease, metadata,',
  '          created_at AS "createdAt", updated_at AS "updatedAt"'
].join('\n');

const LOCK_OPERATION_SQL = 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))';
const LOCK_OWNER_AUTH_SQL = 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))';
const GET_OWNER_AUTH_USE_SQL = [
  'SELECT entry',
  'FROM ' + POSTGRES_AUTHORITY_AUDIT_TABLE,
  "WHERE event = 'owner.authorization.used' AND metadata->>'grantId' = $1",
  'ORDER BY audit_id',
  'LIMIT 1'
].join('\n');

// Read-only views for the owner console: the most recent records and audit entries, bounded.
const LIST_LICENSES_SQL = [
  'SELECT record FROM ' + POSTGRES_AUTHORITY_RECORD_TABLE,
  'ORDER BY updated_at DESC, license_id',
  'LIMIT $1'
].join('\n');

const LIST_AUDIT_SQL = [
  'SELECT entry FROM (',
  '  SELECT audit_id, entry FROM ' + POSTGRES_AUTHORITY_AUDIT_TABLE,
  '  ORDER BY audit_id DESC',
  '  LIMIT $1',
  ') AS recent',
  'ORDER BY audit_id'
].join('\n');

const MAX_LIST_ROWS = 500;

function boundedLimit(limit, fallback) {
  return Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, MAX_LIST_ROWS) : fallback;
}

function isObject(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new LicenseAuthorityError('AUTHORITY_ADAPTER_INPUT_INVALID', name + ' must be an object.');
  }
}

function assertLicenseId(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) {
    throw new LicenseAuthorityError(
      'AUTHORITY_ADAPTER_LICENSE_ID_INVALID',
      'Authority persistence licenseId must be a non-empty string of at most 256 characters.'
    );
  }
  return value;
}

function assertIsoTimestamp(value, name) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new LicenseAuthorityError(
      'AUTHORITY_ADAPTER_TIMESTAMP_INVALID',
      'Authority persistence ' + name + ' must be a valid ISO-8601 timestamp.'
    );
  }
  return value;
}

function validateRecord(record) {
  isObject(record, 'record');
  assertLicenseId(record.licenseId);
  if (!Number.isSafeInteger(record.leaseGeneration) || record.leaseGeneration < 0) {
    throw new LicenseAuthorityError(
      'AUTHORITY_ADAPTER_GENERATION_INVALID',
      'Authority persistence leaseGeneration must be a non-negative safe integer.'
    );
  }
  assertIsoTimestamp(record.createdAt, 'createdAt');
  assertIsoTimestamp(record.updatedAt, 'updatedAt');
  return record;
}

function validateAudit(entry) {
  isObject(entry, 'audit entry');
  assertLicenseId(entry.licenseId);
  if (typeof entry.event !== 'string' || !entry.event.trim() || entry.event.length > 128) {
    throw new LicenseAuthorityError('AUTHORITY_ADAPTER_AUDIT_INVALID', 'Audit event must be a non-empty string.');
  }
  if (typeof entry.state !== 'string' || !entry.state.trim() || entry.state.length > 64) {
    throw new LicenseAuthorityError('AUTHORITY_ADAPTER_AUDIT_INVALID', 'Audit state must be a non-empty string.');
  }
  if (entry.previousState !== null && entry.previousState !== undefined &&
      (typeof entry.previousState !== 'string' || entry.previousState.length > 64)) {
    throw new LicenseAuthorityError('AUTHORITY_ADAPTER_AUDIT_INVALID', 'Audit previousState must be null or a bounded string.');
  }
  assertIsoTimestamp(entry.changedAt, 'changedAt');
  if (entry.metadata !== undefined && (entry.metadata === null || typeof entry.metadata !== 'object' || Array.isArray(entry.metadata))) {
    throw new LicenseAuthorityError('AUTHORITY_ADAPTER_AUDIT_INVALID', 'Audit metadata must be an object.');
  }
  return entry;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertPgPool(pool) {
  if (!pool || typeof pool !== 'object' ||
      typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new LicenseAuthorityError(
      'AUTHORITY_PG_POOL_INVALID',
      'PostgreSQL authority persistence requires a pg-compatible pool with query() and connect().'
    );
  }
  return pool;
}

function createTransactionApi(client) {
  const lockedLicenseIds = new Set();

  const lockLicense = async (licenseId) => {
    assertLicenseId(licenseId);
    if (lockedLicenseIds.has(licenseId)) return;
    await client.query(LOCK_LICENSE_SQL, [licenseId]);
    lockedLicenseIds.add(licenseId);
  };

  return Object.freeze({
    async getLicense(licenseId) {
      await lockLicense(licenseId);
      const result = await client.query(GET_LICENSE_SQL, [licenseId]);
      return result.rows[0]?.record ? clone(result.rows[0].record) : null;
    },

    async putLicense(record) {
      validateRecord(record);
      await lockLicense(record.licenseId);
      const result = await client.query(PUT_LICENSE_SQL, [
        record.licenseId,
        JSON.stringify(record),
        record.leaseGeneration,
        record.createdAt,
        record.updatedAt
      ]);
      if (result.rowCount === 0) {
        const current = await client.query(GET_LICENSE_SQL, [record.licenseId]);
        const currentRecord = current.rows[0]?.record || null;
        throw new LicenseAuthorityError(
          'AUTHORITY_ADAPTER_STALE_GENERATION',
          'Authority persistence rejected a lease generation that would move backwards.',
          {licenseId: record.licenseId, currentGeneration: currentRecord?.leaseGeneration, requestedGeneration: record.leaseGeneration}
        );
      }
      return clone(result.rows[0]?.record || record);
    },

    async appendAudit(entry) {
      validateAudit(entry);
      await lockLicense(entry.licenseId);
      const result = await client.query(APPEND_AUDIT_SQL, [
        entry.licenseId,
        entry.event,
        entry.previousState ?? null,
        entry.state,
        entry.changedAt,
        JSON.stringify(entry.metadata || {}),
        JSON.stringify(entry)
      ]);
      return clone(result.rows[0]?.entry || entry);
    },

    async lockLeaseOperation(operationKey) {
      await client.query(LOCK_OPERATION_SQL, [operationKey]);
    },

    async getLeaseOperation(operationKey) {
      const result = await client.query(GET_LEASE_OPERATION_SQL + ' FOR UPDATE', [operationKey]);
      return result.rows[0] ? clone(result.rows[0]) : null;
    },

    async lockOwnerAuthorization(grantId) {
      if (typeof grantId !== 'string' || !grantId.trim()) {
        throw new LicenseAuthorityError('AUTHORITY_ADAPTER_INPUT_INVALID', 'Owner authorization grantId must be a non-empty string.');
      }
      await client.query(LOCK_OWNER_AUTH_SQL, ['owner-authorization:' + grantId]);
    },

    async getOwnerAuthorizationUse(grantId) {
      const result = await client.query(GET_OWNER_AUTH_USE_SQL, [grantId]);
      return result.rows[0]?.entry ? clone(result.rows[0].entry) : null;
    },

    async putLeaseOperation(record) {
      const result = await client.query(PUT_LEASE_OPERATION_SQL, [
        record.operationKey,
        record.licenseId,
        record.event,
        record.status,
        record.authorityState,
        JSON.stringify(record.lease),
        JSON.stringify(record.metadata || {}),
        record.createdAt,
        record.updatedAt
      ]);
      return clone(result.rows[0]);
    }
  });
}

export function createPostgresAuthorityStore({ pool } = {}) {
  assertPgPool(pool);

  const api = {
    async getLicense(licenseId) {
      assertLicenseId(licenseId);
      const result = await pool.query(GET_LICENSE_SQL, [licenseId]);
      return result.rows[0]?.record ? clone(result.rows[0].record) : null;
    },

    async listLicenses({limit} = {}) {
      const result = await pool.query(LIST_LICENSES_SQL, [boundedLimit(limit, 100)]);
      return result.rows.map((row) => clone(row.record));
    },

    async listAudit({limit} = {}) {
      const result = await pool.query(LIST_AUDIT_SQL, [boundedLimit(limit, 100)]);
      return result.rows.map((row) => clone(row.entry));
    },

    async putLicense(record) {
      validateRecord(record);
      const result = await pool.query(PUT_LICENSE_SQL, [
        record.licenseId,
        JSON.stringify(record),
        record.leaseGeneration,
        record.createdAt,
        record.updatedAt
      ]);
      if (result.rowCount === 0) {
        const current = await pool.query(GET_LICENSE_SQL, [record.licenseId]);
        const currentRecord = current.rows[0]?.record || null;
        throw new LicenseAuthorityError(
          'AUTHORITY_ADAPTER_STALE_GENERATION',
          'Authority persistence rejected a lease generation that would move backwards.',
          {licenseId: record.licenseId, currentGeneration: currentRecord?.leaseGeneration, requestedGeneration: record.leaseGeneration}
        );
      }
      return clone(result.rows[0]?.record || record);
    },

    async appendAudit(entry) {
      validateAudit(entry);
      const result = await pool.query(APPEND_AUDIT_SQL, [
        entry.licenseId,
        entry.event,
        entry.previousState ?? null,
        entry.state,
        entry.changedAt,
        JSON.stringify(entry.metadata || {}),
        JSON.stringify(entry)
      ]);
      return clone(result.rows[0]?.entry || entry);
    },

    async getLeaseOperation(operationKey) {
      const result = await pool.query(GET_LEASE_OPERATION_SQL, [operationKey]);
      return result.rows[0] ? clone(result.rows[0]) : null;
    },

    async putLeaseOperation(record) {
      const result = await pool.query(PUT_LEASE_OPERATION_SQL, [
        record.operationKey,
        record.licenseId,
        record.event,
        record.status,
        record.authorityState,
        JSON.stringify(record.lease),
        JSON.stringify(record.metadata || {}),
        record.createdAt,
        record.updatedAt
      ]);
      return clone(result.rows[0]);
    },

    async transaction(work) {
      if (typeof work !== 'function') {
        throw new LicenseAuthorityError(
          'AUTHORITY_TRANSACTION_INVALID',
          'Persistence transaction callback must be a function.'
        );
      }

      const client = await pool.connect();
      if (!client || typeof client.query !== 'function' || typeof client.release !== 'function') {
        throw new LicenseAuthorityError(
          'AUTHORITY_PG_CLIENT_INVALID',
          'PostgreSQL pool connect() must return a client with query() and release().'
        );
      }

      try {
        await client.query('BEGIN');
        await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        const result = await work(createTransactionApi(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserve the original transaction error.
        }
        throw error;
      } finally {
        client.release();
      }
    }
  };

  return Object.freeze(assertPersistenceBoundary(api));
}
