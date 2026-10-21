import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  BILLING_EVENT_SCHEMA,
  canonicalizeBillingEvent,
  createBillingEventEnvelope,
  createBillingEventSigningBytes,
  hashBillingEvent,
  assertBillingEventIdempotency,
  assertVerifiedBillingEvent,
  assertBillingAuthorityMapping
} from '../services/billing/contracts.js';
import {createMemoryBillingIdempotencyStore, recordBillingEvent} from '../services/billing/idempotency-store.js';
import {createBillingAdapter} from '../services/billing/adapter.js';

function event(overrides = {}) {
  return {
    schema: BILLING_EVENT_SCHEMA,
    eventId: 'evt_001',
    idempotencyKey: 'idem_001',
    provider: 'stripe',
    type: 'payment.succeeded',
    customerId: 'cus_001',
    repository: 'https://github.com/example/app',
    currency: 'USD',
    amountMinor: 29900,
    occurredAt: '2026-10-01T06:00:00.000Z',
    data: {licenseId: 'lic_001', plan: 'pro', nested: {b: 2, a: 1}},
    ...overrides
  };
}

test('billing event canonicalization is stable across object key order', () => {
  const first = event();
  const second = event({
    data: {nested: {a: 1, b: 2}, plan: 'pro', licenseId: 'lic_001'}
  });
  assert.deepEqual(canonicalizeBillingEvent(first), canonicalizeBillingEvent(second));
  assert.equal(hashBillingEvent(first), hashBillingEvent(second));
  assert.deepEqual(createBillingEventSigningBytes(first), createBillingEventSigningBytes(second));
});

test('billing event verification fails closed on tampering, missing signature and wrong provider', () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const raw = event();
  const signature = crypto.sign(null, createBillingEventSigningBytes(raw), privateKey).toString('base64url');
  const envelope = createBillingEventEnvelope(raw, {signature});

  const verified = assertVerifiedBillingEvent(envelope, {
    verifySignature: ({signingBytes, signature: supplied}) =>
      crypto.verify(null, signingBytes, publicKey, Buffer.from(supplied, 'base64url')),
    trustedProviders: ['stripe']
  });
  assert.equal(verified.verified, true);

  assert.throws(
    () => assertVerifiedBillingEvent({...envelope, signature: envelope.signature.slice(0, -1) + 'A'}, {
      verifySignature: () => false,
      trustedProviders: ['stripe']
    }),
    (error) => error.code === 'BILLING_SIGNATURE_INVALID'
  );

  assert.throws(
    () => assertVerifiedBillingEvent({...envelope, signature: null}, {
      verifySignature: () => true,
      trustedProviders: ['stripe']
    }),
    (error) => error.code === 'BILLING_SIGNATURE_MISSING'
  );

  const untrustedRaw = {...raw, provider: 'unknown'};
  const untrustedEnvelope = createBillingEventEnvelope(untrustedRaw, {signature: 'x'});
  assert.throws(
    () => assertVerifiedBillingEvent(untrustedEnvelope, {
      verifySignature: () => true,
      trustedProviders: ['stripe']
    }),
    (error) => error.code === 'BILLING_PROVIDER_UNTRUSTED'
  );
});

test('idempotency accepts once, duplicates exact replay and rejects key reuse with different content', async () => {
  const store = createMemoryBillingIdempotencyStore();
  const first = {...event(), eventHash: hashBillingEvent(event())};
  const accepted = await recordBillingEvent(store, first);
  assert.equal(accepted.action, 'accept');

  const duplicate = await recordBillingEvent(store, first);
  assert.equal(duplicate.action, 'duplicate');

  const conflicting = {...first, eventId: 'evt_other', amountMinor: 30000, eventHash: hashBillingEvent({...first, eventId:'evt_other', amountMinor:30000})};
  await assert.rejects(
    recordBillingEvent(store, conflicting),
    (error) => error.code === 'BILLING_IDEMPOTENCY_CONFLICT'
  );

  const resumeStore = createMemoryBillingIdempotencyStore();
  const failed = await recordBillingEvent(resumeStore, first, {status:'failed', result:{code:'AUTHORITY_EVENT_FAILED'}});
  assert.equal(failed.action, 'accept');
  const resumed = await recordBillingEvent(resumeStore, first);
  assert.equal(resumed.action, 'resume');
});

test('billing adapter verifies before Authority mutation and propagates idempotency metadata', async () => {
  const store = createMemoryBillingIdempotencyStore();
  const authorityCalls = [];
  const authority = {
    async applyEvent(licenseId, authorityEvent, options) {
      authorityCalls.push({licenseId, authorityEvent, options});
      return {state: 'active'};
    }
  };
  const adapter = createBillingAdapter({
    idempotencyStore: store,
    authority,
    verifyProviderSignature: () => true,
    trustedProviders: ['stripe']
  });

  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  const raw = event();
  const signature = crypto.sign(null, createBillingEventSigningBytes(raw), privateKey).toString('base64url');
  const envelope = createBillingEventEnvelope(raw, {signature});

  const result = await adapter.accept(envelope);
  assert.equal(result.status, 'processed');
  assert.equal((await store.get('idem_001')).status, 'processed');
  assert.equal(authorityCalls.length, 1);
  assert.equal(authorityCalls[0].authorityEvent, 'payment-succeeded');
  assert.equal(authorityCalls[0].options.metadata.billingEventId, 'evt_001');

  const replay = await adapter.accept(envelope);
  assert.equal(replay.status, 'duplicate');
  assert.equal(authorityCalls.length, 1);
});

test('refund events use the explicit entitlement policy', () => {
  const full = event({
    type: 'refund.created',
    amountMinor: 49900,
    data: {
      licenseId: 'lic_001',
      refundFinal: true,
      refundStatus: 'refunded',
      refundAmountMinor: 49900,
      originalAmountMinor: 49900
    }
  });
  const partial = event({
    type: 'refund.created',
    amountMinor: 10000,
    data: {
      licenseId: 'lic_001',
      refundFinal: true,
      refundStatus: 'partial_refund',
      refundAmountMinor: 10000,
      originalAmountMinor: 49900
    }
  });

  assert.equal(assertBillingAuthorityMapping(full).authorityEvent, 'revoke');
  assert.equal(assertBillingAuthorityMapping(full).refundDecision.disposition, 'revoke-future-entitlement');
  assert.equal(assertBillingAuthorityMapping(partial).authorityEvent, null);
  assert.equal(assertBillingAuthorityMapping(partial).refundDecision.disposition, 'observe-only');
});
