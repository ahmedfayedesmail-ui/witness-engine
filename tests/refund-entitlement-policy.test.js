import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  classifyRefund,
  assertRefundPolicyDecision,
  describeRefundEnforcement
} from '../src/refund-entitlement-policy.js';
import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';
import {
  calculateLemonSqueezySignature,
  createLemonSqueezyBillingAdapter
} from '../services/billing/lemon-squeezy-adapter.js';
import { createMemoryBillingIdempotencyStore } from '../services/billing/idempotency-store.js';

const NOW = new Date('2026-10-07T06:00:00.000Z');
const SECRET = 'refund-policy-test-secret';
const ENV = {
  WITNESS_LEMONSQUEEZY_STORE_ID: '42',
  WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID: '202',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID: '303'
};

function decision(input) {
  return assertRefundPolicyDecision(classifyRefund(input));
}

function authorityFixture() {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner() {
        return {
          kid: 'refund-policy-test',
          async sign(bytes) {
            return crypto.sign(null, bytes, privateKey).toString('base64url');
          }
        };
      }
    },
    clock: () => new Date(NOW)
  });
  return authority;
}

async function activeAuthority() {
  const authority = authorityFixture();
  await authority.createLicense({
    licenseId: 'lic_refund_001',
    customerId: 'customer_001',
    plan: 'pro',
    repoUrl: 'https://github.com/example/acme-app'
  });
  await authority.applyEvent('lic_refund_001', 'activate');
  return authority;
}

function webhook({status = 'refunded', refundedAmount = 49900, eventId = 'inv_refund_001', rawOverride = null} = {}) {
  const payload = rawOverride || {
    meta: {
      event_name: 'subscription_payment_refunded',
      custom_data: {
        witness_license_id: 'lic_refund_001',
        witness_plan: 'pro',
        witness_repository: 'https://github.com/example/acme-app'
      }
    },
    data: {
      type: 'subscription-invoices',
      id: eventId,
      attributes: {
        store_id: 42,
        customer_id: 'customer_001',
        subscription_id: 701,
        variant_id: 101,
        billing_reason: 'initial',
        status,
        currency: 'USD',
        total: 49900,
        refunded_amount: refundedAmount,
        test_mode: false,
        updated_at: '2026-10-07T05:59:00.000Z',
        created_at: '2026-10-07T05:58:00.000Z'
      }
    }
  };
  const raw = JSON.stringify(payload);
  return {
    rawBody: raw,
    signature: calculateLemonSqueezySignature(raw, SECRET),
    eventName: 'subscription_payment_refunded'
  };
}

test('refund policy distinguishes final full, partial, and ambiguous refunds', () => {
  assert.equal(decision({
    refundAmountMinor: 49900,
    originalAmountMinor: 49900,
    refundStatus: 'refunded',
    final: true
  }).disposition, 'revoke-future-entitlement');

  assert.equal(decision({
    refundAmountMinor: 10000,
    originalAmountMinor: 49900,
    refundStatus: 'partial_refund',
    final: true
  }).disposition, 'observe-only');

  assert.equal(decision({
    refundAmountMinor: 10000,
    originalAmountMinor: 49900,
    refundStatus: 'paid',
    final: true
  }).disposition, 'reject-ambiguous');
});

test('refund enforcement is explicitly online Authority/lease with offline integrity-only semantics', () => {
  assert.deepEqual(describeRefundEnforcement(), {
    schema: 'witness-refund-entitlement-policy.v1',
    enforcementMode: 'online-authority-lease',
    authoritySourceOfTruth: 'current',
    offlineLicenseRole: 'cryptographic-integrity-only',
    offlineRefundRevocation: 'not-inferred',
    historicalEvidenceMutation: 'forbidden'
  });
});

test('Lemon full refund revokes future entitlement at Authority', async () => {
  const authority = await activeAuthority();
  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets: [SECRET],
    env: ENV
  });

  const result = await adapter.handleWebhook(webhook());
  assert.equal(result.status, 'processed');
  assert.equal(result.authorityEvent, 'revoke');
  assert.equal(result.authorityState, 'revoked');
  assert.equal((await authority.getLicense('lic_refund_001')).state, 'revoked');
});

test('Lemon partial refund is durable observation-only and does not mutate Authority', async () => {
  const authority = await activeAuthority();
  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets: [SECRET],
    env: ENV
  });

  const result = await adapter.handleWebhook(webhook({
    status: 'partial_refund',
    refundedAmount: 10000,
    eventId: 'inv_partial_001'
  }));
  assert.equal(result.status, 'processed');
  assert.equal(result.observedOnly, true);
  assert.equal(result.authorityEvent, null);
  assert.equal((await authority.getLicense('lic_refund_001')).state, 'active');
});

test('Lemon ambiguous refund fails closed before Authority mutation', async () => {
  const authority = await activeAuthority();
  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets: [SECRET],
    env: ENV
  });

  await assert.rejects(
    adapter.handleWebhook(webhook({
      status: 'paid',
      refundedAmount: 10000,
      eventId: 'inv_ambiguous_001'
    })),
    error => error.code === 'LEMON_REFUND_AMBIGUOUS'
  );
  assert.equal((await authority.getLicense('lic_refund_001')).state, 'active');
});

test('Lemon order-level refund remains outside the automatic subscription entitlement mapping', async () => {
  const authority = await activeAuthority();
  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets: [SECRET],
    env: ENV
  });

  const payload = {
    ...JSON.parse(webhook().rawBody),
    meta: {
      ...JSON.parse(webhook().rawBody).meta,
      event_name: 'order_refunded'
    },
    data: {
      type: 'orders',
      id: 'order_refund_001',
      attributes: {
        store_id: 42,
        customer_id: 'customer_001',
        currency: 'USD',
        total: 49900,
        test_mode: false,
        updated_at: '2026-10-07T05:59:00.000Z',
        created_at: '2026-10-07T05:58:00.000Z'
      }
    }
  };
  const rawBody = JSON.stringify(payload);
  const signature = calculateLemonSqueezySignature(rawBody, SECRET);

  await assert.rejects(
    adapter.handleWebhook({rawBody, signature, eventName: 'order_refunded'}),
    error => error.code === 'LEMON_EVENT_UNSUPPORTED'
  );
  assert.equal((await authority.getLicense('lic_refund_001')).state, 'active');
});

test('Lemon refund exact replay is duplicate and conflicting authenticated content is rejected', async () => {
  const authority = await activeAuthority();
  const idempotencyStore = createMemoryBillingIdempotencyStore();
  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore,
    authority,
    signingSecrets: [SECRET],
    env: ENV
  });

  const first = webhook({
    eventId: 'inv_replay_001'
  });
  const processed = await adapter.handleWebhook(first);
  const duplicate = await adapter.handleWebhook(first);
  assert.equal(processed.status, 'processed');
  assert.equal(duplicate.status, 'duplicate');

  const altered = webhook({
    eventId: 'inv_replay_001',
    rawOverride: {
      ...JSON.parse(first.rawBody),
      data: {
        ...JSON.parse(first.rawBody).data,
        attributes: {
          ...JSON.parse(first.rawBody).data.attributes,
          refunded_amount: 40000
        }
      }
    }
  });
  altered.signature = calculateLemonSqueezySignature(altered.rawBody, SECRET);

  await assert.rejects(
    adapter.handleWebhook(altered),
    error => error.code === 'BILLING_IDEMPOTENCY_CONFLICT'
  );
  assert.equal((await authority.getLicense('lic_refund_001')).state, 'revoked');
});
