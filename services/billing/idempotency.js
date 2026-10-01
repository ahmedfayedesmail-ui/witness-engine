import { createBillingEventFingerprint } from './contracts.js';

export const BILLING_IDEMPOTENCY_CONTRACT = 'witness-billing-idempotency.v1';

function assertKey(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) {
    throw new Error('BILLING_IDEMPOTENCY_KEY_INVALID: idempotency key must be a non-empty bounded string.');
  }
  return value;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createMemoryBillingIdempotencyStore() {
  const records = new Map();
  let tail = Promise.resolve();

  const api = {
    async get(key) {
      assertKey(key);
      const record = records.get(key);
      return record ? clone(record) : null;
    },

    async claim({key, fingerprint, eventId} = {}) {
      assertKey(key);
      if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) {
        throw new Error('BILLING_IDEMPOTENCY_FINGERPRINT_INVALID: fingerprint must be a SHA-256 hex digest.');
      }
      if (typeof eventId !== 'string' || !eventId.trim()) {
        throw new Error('BILLING_IDEMPOTENCY_EVENT_ID_INVALID: eventId is required.');
      }

      const existing = records.get(key);
      if (!existing) {
        const record = {
          schema: BILLING_IDEMPOTENCY_CONTRACT,
          key,
          fingerprint,
          eventId,
          state: 'processing',
          createdAt: new Date().toISOString(),
          completedAt: null,
          result: null
        };
        records.set(key, record);
        return {claimed: true, replay: false, record: clone(record)};
      }

      if (existing.fingerprint !== fingerprint) {
        const error = new Error('BILLING_IDEMPOTENCY_CONFLICT: key was previously used for a different event payload.');
        error.code = 'BILLING_IDEMPOTENCY_CONFLICT';
        error.details = {key, existingEventId: existing.eventId, incomingEventId: eventId};
        throw error;
      }

      return {
        claimed: false,
        replay: existing.state === 'completed',
        record: clone(existing)
      };
    },

    async complete({key, result = null} = {}) {
      assertKey(key);
      const existing = records.get(key);
      if (!existing) {
        throw new Error('BILLING_IDEMPOTENCY_NOT_FOUND: cannot complete an unknown idempotency key.');
      }
      if (existing.state === 'completed') {
        return clone(existing);
      }

      const updated = {
        ...existing,
        state: 'completed',
        completedAt: new Date().toISOString(),
        result: clone(result)
      };
      records.set(key, updated);
      return clone(updated);
    },

    async transaction(work) {
      if (typeof work !== 'function') {
        throw new Error('BILLING_IDEMPOTENCY_TRANSACTION_INVALID: transaction callback must be a function.');
      }
      const execute = tail.then(() => work(api));
      tail = execute.catch(() => {});
      return execute;
    }
  };

  return Object.freeze(api);
}

export function assertBillingIdempotencyBoundary(store) {
  if (!store || typeof store !== 'object') {
    throw new Error('BILLING_IDEMPOTENCY_STORE_INVALID: idempotency store must be an object.');
  }
  for (const method of ['get', 'claim', 'complete', 'transaction']) {
    if (typeof store[method] !== 'function') {
      throw new Error('BILLING_IDEMPOTENCY_STORE_INVALID: "' + method + '" must be a function.');
    }
  }
  return store;
}

export function createBillingIdempotencyKey(event) {
  if (!event || typeof event !== 'object') {
    throw new Error('BILLING_IDEMPOTENCY_EVENT_INVALID: billing event is required.');
  }
  const provider = String(event.provider || '').trim();
  const providerEventId = String(event.providerEventId || event.eventId || '').trim();
  if (!provider || !providerEventId) {
    throw new Error('BILLING_IDEMPOTENCY_EVENT_INVALID: provider and event identity are required.');
  }
  return provider + ':' + providerEventId;
}

export async function claimBillingEvent(store, {key = null, event} = {}) {
  assertBillingIdempotencyBoundary(store);
  const resolvedKey = key || createBillingIdempotencyKey(event);
  const fingerprint = createBillingEventFingerprint(event);
  return store.claim({
    key: resolvedKey,
    fingerprint,
    eventId: event.eventId
  });
}
