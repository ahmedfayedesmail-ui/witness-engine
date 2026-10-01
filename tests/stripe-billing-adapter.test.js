import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STRIPE_SUPPORTED_EVENT_TYPES,
  createStripeBillingAdapter,
  createStripeTestSignature,
  verifyStripeWebhookSignature
} from '../services/billing/stripe-adapter.js';
import { createMemoryBillingIdempotencyStore } from '../services/billing/idempotency-store.js';

const SECRET = 'whsec_test_witness_stripe_secret';
const NOW = new Date('2026-10-01T07:00:00.000Z');

function invoiceEvent({billingReason = 'subscription_create', ...overrides} = {}) {
  return {
    id: 'evt_stripe_001',
    type: 'invoice.paid',
    created: Math.floor(NOW.getTime() / 1000),
    data: {
      object: {
        id: 'in_001',
        object: 'invoice',
        customer: 'cus_001',
        subscription: 'sub_001',
        amount_paid: 29900,
        amount_due: 29900,
        currency: 'usd',
        billing_reason: billingReason,
        metadata: {
          witness_license_id: 'lic_001',
          witness_repository: 'https://github.com/example/app',
          witness_plan: 'pro'
        },
        lines: {
          data: [
            {
              price: {
                recurring: {interval: 'month'},
                unit_amount: 29900
              }
            }
          ]
        }
      }
    },
    ...overrides
  };
}

function subscriptionDeletedEvent() {
  return {
    id: 'evt_stripe_cancel_001',
    type: 'customer.subscription.deleted',
    created: Math.floor(NOW.getTime() / 1000),
    data: {
      object: {
        id: 'sub_001',
        object: 'subscription',
        customer: 'cus_001',
        metadata: {
          witness_license_id: 'lic_001',
          witness_repository: 'https://github.com/example/app',
          witness_plan: 'pro'
        }
      }
    }
  };
}

function paymentFailedEvent() {
  return {
    id: 'evt_stripe_failed_001',
    type: 'invoice.payment_failed',
    created: Math.floor(NOW.getTime() / 1000),
    data: {
      object: {
        id: 'in_failed',
        object: 'invoice',
        customer: 'cus_001',
        subscription: 'sub_001',
        amount_due: 29900,
        currency: 'usd',
        metadata: {
          witness_license_id: 'lic_001',
          witness_repository: 'https://github.com/example/app',
          witness_plan: 'pro'
        },
        lines: {
          data: [
            {
              price: {
                recurring: {interval: 'month'},
                unit_amount: 29900
              }
            }
          ]
        }
      }
    }
  };
}

function authorityFixture(initialState = 'pending') {
  const calls = [];
  const records = new Map([[
    'lic_001',
    {
      licenseId: 'lic_001',
      customerId: 'cus_001',
      plan: 'pro',
      repoUrl: 'https://github.com/example/app',
      state: initialState
    }
  ]]);

  return {
    calls,
    authority: {
      async getLicense(id) {
        return records.get(id) || null;
      },
      async applyEvent(id, event, options) {
        calls.push({id, event, options});
        const next = {
          pending: {'payment-succeeded': 'active', cancel: 'cancelled'},
          active: {renew: 'active', 'payment-failed': 'grace', cancel: 'cancelled'},
          grace: {'payment-succeeded': 'active'}
        }[records.get(id)?.state]?.[event];
        if (!next) throw new Error('test transition rejected');
        records.set(id, {...records.get(id), state: next});
        return records.get(id);
      }
    }
  };
}

test('Stripe signature verifier follows timestamp.raw-body HMAC-SHA256 and supports secret rotation', () => {
  const rawBody = JSON.stringify({id:'evt_1',type:'invoice.paid'});
  const timestamp = Math.floor(NOW.getTime() / 1000);
  const rotatedSignature = createStripeTestSignature(rawBody, SECRET + '_old', timestamp);
  const currentSignature = createStripeTestSignature(rawBody, SECRET, timestamp);

  assert.equal(
    verifyStripeWebhookSignature({
      rawBody,
      signatureHeader: rotatedSignature,
      webhookSecrets: [SECRET, SECRET + '_old'],
      now: () => timestamp
    }),
    true
  );

  assert.equal(
    verifyStripeWebhookSignature({
      rawBody,
      signatureHeader: currentSignature,
      webhookSecrets: [SECRET],
      now: () => timestamp
    }),
    true
  );
});

test('Stripe signature verification fails closed on tampered body and stale timestamp', () => {
  const rawBody = JSON.stringify({id:'evt_1',type:'invoice.paid'});
  const timestamp = Math.floor(NOW.getTime() / 1000);
  const signature = createStripeTestSignature(rawBody, SECRET, timestamp);

  assert.equal(
    verifyStripeWebhookSignature({
      rawBody: rawBody.replace('invoice.paid', 'invoice.payment_failed'),
      signatureHeader: signature,
      webhookSecrets: [SECRET],
      now: () => timestamp
    }),
    false
  );

  assert.throws(
    () => verifyStripeWebhookSignature({
      rawBody,
      signatureHeader: signature,
      webhookSecrets: [SECRET],
      toleranceSeconds: 60,
      now: () => timestamp + 61
    }),
    (error) => error.code === 'STRIPE_SIGNATURE_TIMESTAMP_OUT_OF_TOLERANCE'
  );
});

test('Stripe adapter maps pending invoice.paid to activation through the neutral billing contract', async () => {
  const fixture = authorityFixture('pending');
  const adapter = createStripeBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: fixture.authority,
    webhookSecrets: [SECRET],
    clock: () => NOW
  });

  const rawBody = JSON.stringify(invoiceEvent());
  const signature = createStripeTestSignature(rawBody, SECRET, Math.floor(NOW.getTime() / 1000));
  const result = await adapter.handleWebhook({rawBody, signatureHeader: signature});

  assert.equal(result.status, 'processed');
  assert.equal(result.authorityEvent, 'payment-succeeded');
  assert.equal(result.authorityState, 'active');
  assert.equal(fixture.calls.length, 1);
  assert.equal(fixture.calls[0].event, 'payment-succeeded');
});

test('Stripe adapter maps active invoice.paid to renewal and emits no second Authority mutation on replay', async () => {
  const fixture = authorityFixture('active');
  const store = createMemoryBillingIdempotencyStore();
  const adapter = createStripeBillingAdapter({
    idempotencyStore: store,
    authority: fixture.authority,
    webhookSecrets: [SECRET],
    clock: () => NOW
  });

  const rawBody = JSON.stringify(invoiceEvent({billingReason: 'subscription_cycle'}));
  const signature = createStripeTestSignature(rawBody, SECRET, Math.floor(NOW.getTime() / 1000));

  const first = await adapter.handleWebhook({rawBody, signatureHeader: signature});
  const second = await adapter.handleWebhook({rawBody, signatureHeader: signature});

  assert.equal(first.status, 'processed');
  assert.equal(first.authorityEvent, 'renew');
  assert.equal(second.status, 'duplicate');
  assert.equal(fixture.calls.length, 1);
});

test('Stripe adapter maps payment failure to grace and subscription deletion to cancel', async () => {
  const failureFixture = authorityFixture('active');
  const failureAdapter = createStripeBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: failureFixture.authority,
    webhookSecrets: [SECRET],
    clock: () => NOW
  });

  const failureBody = JSON.stringify(paymentFailedEvent());
  const failureSignature = createStripeTestSignature(failureBody, SECRET, Math.floor(NOW.getTime() / 1000));
  const failureResult = await failureAdapter.handleWebhook({
    rawBody: failureBody,
    signatureHeader: failureSignature
  });

  assert.equal(failureResult.authorityEvent, 'payment-failed');
  assert.equal(failureResult.authorityState, 'grace');

  const cancelFixture = authorityFixture('active');
  const cancelAdapter = createStripeBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: cancelFixture.authority,
    webhookSecrets: [SECRET],
    clock: () => NOW
  });

  const cancelBody = JSON.stringify(subscriptionDeletedEvent());
  const cancelSignature = createStripeTestSignature(cancelBody, SECRET, Math.floor(NOW.getTime() / 1000));
  const cancelResult = await cancelAdapter.handleWebhook({
    rawBody: cancelBody,
    signatureHeader: cancelSignature
  });

  assert.equal(cancelResult.authorityEvent, 'cancel');
  assert.equal(cancelResult.authorityState, 'cancelled');
});

test('Stripe adapter refuses an unsupported event and never reaches Authority', async () => {
  const fixture = authorityFixture('pending');
  const adapter = createStripeBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: fixture.authority,
    webhookSecrets: [SECRET],
    clock: () => NOW
  });

  const unsupported = JSON.stringify({
    id: 'evt_unsupported',
    type: 'customer.created',
    created: Math.floor(NOW.getTime() / 1000),
    data: {object: {id:'cus_1'}}
  });
  const signature = createStripeTestSignature(unsupported, SECRET, Math.floor(NOW.getTime() / 1000));

  await assert.rejects(
    adapter.handleWebhook({rawBody: unsupported, signatureHeader: signature}),
    (error) => error.code === 'STRIPE_EVENT_UNSUPPORTED'
  );
  assert.equal(STRIPE_SUPPORTED_EVENT_TYPES.includes('customer.created'), false);
  assert.equal(fixture.calls.length, 0);
});

test('Stripe adapter fails closed when Stripe license metadata does not match Authority', async () => {
  const fixture = authorityFixture('pending');
  const adapter = createStripeBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: fixture.authority,
    webhookSecrets: [SECRET],
    clock: () => NOW
  });

  const mismatched = invoiceEvent({
    data: {
      object: {
        ...invoiceEvent().data.object,
        metadata: {
          witness_license_id: 'lic_001',
          witness_repository: 'https://github.com/other/app',
          witness_plan: 'pro'
        },
        billing_reason: 'subscription_create'
      }
    }
  });
  const rawBody = JSON.stringify(mismatched);
  const signature = createStripeTestSignature(rawBody, SECRET, Math.floor(NOW.getTime() / 1000));

  await assert.rejects(
    adapter.handleWebhook({rawBody, signatureHeader: signature}),
    (error) => error.code === 'STRIPE_REPOSITORY_MISMATCH'
  );
  assert.equal(fixture.calls.length, 0);
});
