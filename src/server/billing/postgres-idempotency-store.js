import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';
import { assertBillingIdempotencyBoundary } from './boundaries.js';
import { BILLING_IDEMPOTENCY_RECORD_SCHEMA } from './idempotency-store.js';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function validateRecord(record) {
  if (!record || typeof record !== 'object') {
    throw new LicenseAuthorityError('BILLING_IDEMPOTENCY_RECORD_INVALID', 'Idempotency record must be an object.');
  }
  if (typeof record.idempotencyKey !== 'string' || !record.idempotencyKey) {
    throw new LicenseAuthorityError('BILLING_IDEMPOTENCY_RECORD_INVALID', 'Idempotency record requires idempotencyKey.');
  }
  if (typeof record.eventHash !== 'string' || !/^[a-f0-9]{64}$/.test(record.eventHash)) {
    throw new LicenseAuthorityError('BILLING_IDEMPOTENCY_RECORD_INVALID', 'Idempotency record requires a SHA-256 eventHash.');
  }
}

const GET_SQL = `
SELECT idempotency_key AS "idempotencyKey",
       event_id AS "eventId",
       event_hash AS "eventHash",
       provider,
       status,
       result,
       created_at AS "createdAt",
       updated_at AS "updatedAt"
FROM witness_billing_idempotency
WHERE idempotency_key = $1
`;

const PUT_SQL = `
INSERT INTO witness_billing_idempotency
  (idempotency_key, event_id, event_hash, provider, status, result, created_at, updated_at)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
ON CONFLICT (idempotency_key)
DO UPDATE SET
  event_id = EXCLUDED.event_id,
  event_hash = EXCLUDED.event_hash,
  provider = EXCLUDED.provider,
  status = EXCLUDED.status,
  result = EXCLUDED.result,
  updated_at = EXCLUDED.updated_at
RETURNING idempotency_key AS "idempotencyKey",
          event_id AS "eventId",
          event_hash AS "eventHash",
          provider,
          status,
          result,
          created_at AS "createdAt",
          updated_at AS "updatedAt"
`;

export function createPostgresBillingIdempotencyStore({pool}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new LicenseAuthorityError('BILLING_POOL_INVALID', 'Billing PostgreSQL pool must provide connect().');
  }

  const api = {
    async get(key) {
      const result = await pool.query(GET_SQL, [key]);
      return result.rows[0] ? clone(result.rows[0]) : null;
    },

    async put(record) {
      validateRecord(record);
      const result = await pool.query(PUT_SQL, [
        record.idempotencyKey,
        record.eventId,
        record.eventHash,
        record.provider,
        record.status,
        record.result === null ? null : JSON.stringify(record.result),
        record.createdAt,
        record.updatedAt
      ]);
      return clone(result.rows[0]);
    },

    async transaction(work) {
      if (typeof work !== 'function') {
        throw new LicenseAuthorityError('BILLING_TRANSACTION_INVALID', 'Billing transaction callback must be a function.');
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx = Object.freeze({
          async lock(key) {
            await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
          },
          async get(key) {
            const result = await client.query(GET_SQL + ' FOR UPDATE', [key]);
            return result.rows[0] ? clone(result.rows[0]) : null;
          },
          async put(record) {
            validateRecord(record);
            const result = await client.query(PUT_SQL, [
              record.idempotencyKey,
              record.eventId,
              record.eventHash,
              record.provider,
              record.status,
              record.result === null ? null : JSON.stringify(record.result),
              record.createdAt,
              record.updatedAt
            ]);
            return clone(result.rows[0]);
          }
        });
        const result = await work(tx);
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

  assertBillingIdempotencyBoundary(api);
  return Object.freeze(api);
}
