import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';
import { assertBillingIdempotencyBoundary } from './boundaries.js';

export const BILLING_IDEMPOTENCY_RECORD_SCHEMA = 'witness-billing-idempotency-record.v1';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createMemoryBillingIdempotencyStore() {
  const records = new Map();
  let tail = Promise.resolve();

  const api = {
    async get(key) {
      return records.has(key) ? clone(records.get(key)) : null;
    },
    async put(record) {
      if (!record || typeof record !== 'object') {
        throw new LicenseAuthorityError('BILLING_IDEMPOTENCY_RECORD_INVALID', 'Idempotency record must be an object.');
      }
      records.set(record.idempotencyKey, clone(record));
      return clone(record);
    },
    async transaction(work) {
      if (typeof work !== 'function') {
        throw new LicenseAuthorityError('BILLING_TRANSACTION_INVALID', 'Billing transaction callback must be a function.');
      }
      const execute = tail.then(async () => {
        const before = new Map([...records.entries()].map(([k,v]) => [k, clone(v)]));
        try {
          return await work(Object.freeze({
            get: api.get,
            put: api.put
          }));
        } catch (error) {
          records.clear();
          for (const [k,v] of before.entries()) records.set(k, v);
          throw error;
        }
      });
      tail = execute.catch(() => {});
      return execute;
    }
  };
  assertBillingIdempotencyBoundary(api);
  return Object.freeze(api);
}

export async function recordBillingEvent(store, event, {
  status = 'processed',
  result = null
} = {}) {
  if (!store || typeof store.transaction !== 'function') {
    throw new LicenseAuthorityError('BILLING_IDEMPOTENCY_STORE_INVALID', 'Billing idempotency store must provide transaction().');
  }
  return store.transaction(async (tx) => {
    if (typeof tx.lock === 'function') await tx.lock(event.idempotencyKey);
    const existing = await tx.get(event.idempotencyKey);
    if (existing) {
      if (existing.eventHash !== event.eventHash) {
        throw new LicenseAuthorityError('BILLING_IDEMPOTENCY_CONFLICT', 'Idempotency key is already bound to different event content.');
      }
      return { action: existing.status === 'processed' ? 'duplicate' : 'resume', record: existing };
    }

    const record = {
      schema: BILLING_IDEMPOTENCY_RECORD_SCHEMA,
      idempotencyKey: event.idempotencyKey,
      eventId: event.eventId,
      eventHash: event.eventHash,
      provider: event.provider,
      status,
      result,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    await tx.put(record);
    return { action: 'accept', record };
  });
}
