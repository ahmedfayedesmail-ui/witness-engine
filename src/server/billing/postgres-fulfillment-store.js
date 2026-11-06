import {LicenseAuthorityError} from '@/lib/witness/license-authority.js';

export const POSTGRES_FULFILLMENT_PERSISTENCE_ADAPTER = 'witness-license-fulfillment-postgres-adapter.v1';
export const POSTGRES_FULFILLMENT_TABLE = 'witness_license_fulfillment';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertPool(pool) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new LicenseAuthorityError(
      'FULFILLMENT_PG_POOL_INVALID',
      'PostgreSQL fulfillment persistence requires a pg-compatible pool.'
    );
  }
}

function assertActivationId(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) {
    throw new LicenseAuthorityError('FULFILLMENT_ACTIVATION_ID_INVALID', 'activationId must be a non-empty bounded string.');
  }
  return value;
}

function validateRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new LicenseAuthorityError('FULFILLMENT_STORE_RECORD_INVALID', 'Fulfillment record must be an object.');
  }
  assertActivationId(record.activationId);
  if (typeof record.licenseId !== 'string' || !record.licenseId) {
    throw new LicenseAuthorityError('FULFILLMENT_STORE_RECORD_INVALID', 'Fulfillment record requires licenseId.');
  }
  if (typeof record.customerId !== 'string' || !record.customerId) {
    throw new LicenseAuthorityError('FULFILLMENT_STORE_RECORD_INVALID', 'Fulfillment record requires customerId.');
  }
  if (typeof record.plan !== 'string' || !record.plan) {
    throw new LicenseAuthorityError('FULFILLMENT_STORE_RECORD_INVALID', 'Fulfillment record requires plan.');
  }
  if (typeof record.repoUrl !== 'string' || !record.repoUrl) {
    throw new LicenseAuthorityError('FULFILLMENT_STORE_RECORD_INVALID', 'Fulfillment record requires repoUrl.');
  }
  if (!['prepared','fulfilled','delivered','cancelled'].includes(record.status)) {
    throw new LicenseAuthorityError('FULFILLMENT_STORE_STATE_INVALID', 'Fulfillment record has an unsupported state.');
  }
  for (const field of ['createdAt','updatedAt']) {
    if (typeof record[field] !== 'string' || !Number.isFinite(Date.parse(record[field]))) {
      throw new LicenseAuthorityError('FULFILLMENT_STORE_TIMESTAMP_INVALID', record[field] + ' is not a valid timestamp.');
    }
  }
  return record;
}

const GET_SQL = `
SELECT record
FROM ${POSTGRES_FULFILLMENT_TABLE}
WHERE activation_id = $1
`;

const LOCK_SQL = 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))';

const PUT_SQL = `
INSERT INTO ${POSTGRES_FULFILLMENT_TABLE}
  (activation_id, license_id, customer_id, plan, repo_url, status, record, created_at, updated_at)
VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::timestamptz,$9::timestamptz)
ON CONFLICT (activation_id) DO UPDATE
SET license_id = EXCLUDED.license_id,
    customer_id = EXCLUDED.customer_id,
    plan = EXCLUDED.plan,
    repo_url = EXCLUDED.repo_url,
    status = EXCLUDED.status,
    record = EXCLUDED.record,
    updated_at = EXCLUDED.updated_at
RETURNING record
`;

// Read-only view for the owner console: the most recently updated activations, bounded.
const LIST_SQL = `
SELECT record
FROM ${POSTGRES_FULFILLMENT_TABLE}
ORDER BY updated_at DESC, activation_id
LIMIT $1
`;

// Later provider events resolve their activation through the provider subscription bound on the first event. Two rows
// would mean the binding invariant broke, so the lookup asks for two and refuses rather than pick one.
const FIND_BY_PROVIDER_SUBSCRIPTION_SQL = `
SELECT record
FROM ${POSTGRES_FULFILLMENT_TABLE}
WHERE record->'providerAccount'->>'provider' = $1
  AND record->'providerAccount'->>'subscriptionId' = $2
ORDER BY activation_id
LIMIT 2
`;

function providerSubscriptionParams({provider, subscriptionId} = {}) {
  for (const [name, value] of [['provider', provider], ['subscriptionId', subscriptionId]]) {
    if (typeof value !== 'string' || !value.trim() || value.length > 128) {
      throw new LicenseAuthorityError('FULFILLMENT_PROVIDER_ACCOUNT_INVALID', name + ' must be a non-empty bounded string.');
    }
  }
  return [provider, subscriptionId];
}

function singleProviderSubscriptionRecord(result) {
  if (result.rows.length > 1) {
    throw new LicenseAuthorityError(
      'FULFILLMENT_PROVIDER_SUBSCRIPTION_AMBIGUOUS',
      'More than one activation is bound to the same provider subscription.'
    );
  }
  return result.rows[0]?.record ? clone(result.rows[0].record) : null;
}

function txApi(client) {
  const locked = new Set();
  const lock = async (activationId) => {
    const id = assertActivationId(activationId);
    if (locked.has(id)) return;
    await client.query(LOCK_SQL, [id]);
    locked.add(id);
  };

  return Object.freeze({
    async lock(activationId) {
      await lock(activationId);
    },
    async findByProviderSubscription(query) {
      return singleProviderSubscriptionRecord(await client.query(FIND_BY_PROVIDER_SUBSCRIPTION_SQL, providerSubscriptionParams(query)));
    },
    async get(activationId) {
      await lock(activationId);
      const result = await client.query(GET_SQL, [assertActivationId(activationId)]);
      return result.rows[0]?.record ? clone(result.rows[0].record) : null;
    },
    async put(record) {
      validateRecord(record);
      await lock(record.activationId);
      const result = await client.query(PUT_SQL, [
        record.activationId,
        record.licenseId,
        record.customerId,
        record.plan,
        record.repoUrl,
        record.status,
        JSON.stringify(record),
        record.createdAt,
        record.updatedAt
      ]);
      return clone(result.rows[0]?.record || record);
    }
  });
}

export function createPostgresLicenseFulfillmentStore({pool} = {}) {
  assertPool(pool);

  const api = {
    async get(activationId) {
      const result = await pool.query(GET_SQL, [assertActivationId(activationId)]);
      return result.rows[0]?.record ? clone(result.rows[0].record) : null;
    },
    async put(record) {
      validateRecord(record);
      const result = await pool.query(PUT_SQL, [
        record.activationId,
        record.licenseId,
        record.customerId,
        record.plan,
        record.repoUrl,
        record.status,
        JSON.stringify(record),
        record.createdAt,
        record.updatedAt
      ]);
      return clone(result.rows[0]?.record || record);
    },
    async list({limit} = {}) {
      const bounded = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 500) : 200;
      const result = await pool.query(LIST_SQL, [bounded]);
      return result.rows.map((row) => clone(row.record));
    },
    async findByProviderSubscription(query) {
      return singleProviderSubscriptionRecord(await pool.query(FIND_BY_PROVIDER_SUBSCRIPTION_SQL, providerSubscriptionParams(query)));
    },
    async transaction(work) {
      if (typeof work !== 'function') {
        throw new LicenseAuthorityError('FULFILLMENT_TRANSACTION_INVALID', 'Transaction callback must be a function.');
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        const result = await work(txApi(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    }
  };

  return Object.freeze(api);
}
