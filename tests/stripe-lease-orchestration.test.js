import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { createStripeBillingAdapter, createStripeTestSignature } from '../services/billing/stripe-adapter.js';
import { hashBillingEvent } from '../services/billing/contracts.js';
import { createMemoryBillingIdempotencyStore, recordBillingEvent } from '../services/billing/idempotency-store.js';
import { createLeaseOrchestrator } from '../services/license-authority/lease-orchestrator.js';
import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';

const SECRET = 'whsec_test_witness_lease_orchestration';
const NOW = new Date('2026-10-01T05:00:00.000Z');

function createKeyProvider() {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  return Object.freeze({
    async getSigner() {
      return Object.freeze({
        kid: 'lease-orchestration-test',
        async sign(data) {
          return crypto.sign(null, data, privateKey).toString('base64url');
        }
      });
    }
  });
}

function invoiceEvent({billingReason = 'subscription_create'} = {}) {
  return {
    id: 'evt_lease_recovery_001',
    type: 'invoice.paid',
    created: Math.floor(NOW.getTime() / 1000),
    data: {
      object: {
        id: 'in_lease_001',
        object: 'invoice',
        customer: 'cus_lease_001',
        subscription: 'sub_lease_001',
        amount_paid: 49900,
        amount_due: 49900,
        currency: 'usd',
        billing_reason: billingReason,
        metadata: {
          witness_license_id: 'lic_lease_001',
          witness_repository: 'https://github.com/example/lease-app',
          witness_plan: 'pro'
        },
        lines: {
          data: [
            {price: {recurring: {interval: 'month'}, unit_amount: 49900}}
          ]
        }
      }
    }
  };
}

test('Stripe success is wired to atomic lease orchestration', async () => {
  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: createKeyProvider(),
    clock: () => NOW,
    leaseTtlSeconds: 600
  });

  await authority.createLicense({
    licenseId: 'lic_lease_001',
    customerId: 'cus_lease_001',
    plan: 'pro',
    repoUrl: 'https://github.com/example/lease-app'
  });

  const leaseOrchestrator = createLeaseOrchestrator({authority});
  const adapter = createStripeBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    webhookSecrets: [SECRET],
    clock: () => NOW,
    leaseOrchestrator
  });

  const body = JSON.stringify(invoiceEvent());
  const signature = createStripeTestSignature(body, SECRET, Math.floor(NOW.getTime() / 1000));
  const result = await adapter.handleWebhook({rawBody: body, signatureHeader: signature});

  assert.equal(result.status, 'processed');
  assert.equal(result.authorityState, 'active');
  assert.equal(result.lease.payload.generation, 1);
  assert.equal(result.lease.payload.plan, 'pro');

  const stored = await authority.getLicense('lic_lease_001');
  assert.equal(stored.state, 'active');
  assert.equal(stored.leaseGeneration, 1);
});

test('Stripe adapter recovers a crash window without a second Authority transition or lease', async () => {
  const store = createMemoryAuthorityStore();
  const authority = new LicenseAuthority({
    store,
    keyProvider: createKeyProvider(),
    clock: () => NOW,
    leaseTtlSeconds: 600
  });

  await authority.createLicense({
    licenseId: 'lic_lease_001',
    customerId: 'cus_lease_001',
    plan: 'pro',
    repoUrl: 'https://github.com/example/lease-app'
  });

  const stripeEvent = invoiceEvent();
  const body = JSON.stringify(stripeEvent);
  const signature = createStripeTestSignature(body, SECRET, Math.floor(NOW.getTime() / 1000));

  const normalizedEvent = {
    schema: 'witness-billing-event.v1',
    eventId: stripeEvent.id,
    idempotencyKey: stripeEvent.id,
    provider: 'stripe',
    type: 'payment.succeeded',
    customerId: 'cus_lease_001',
    repository: 'https://github.com/example/lease-app',
    currency: 'USD',
    amountMinor: 49900,
    occurredAt: NOW.toISOString(),
    data: {
      licenseId: 'lic_lease_001',
      plan: 'pro',
      stripeEventId: stripeEvent.id,
      stripeEventType: 'invoice.paid',
      stripeObjectId: 'in_lease_001',
      stripeCustomerId: 'cus_lease_001',
      stripeSubscriptionId: 'sub_lease_001',
      stripeBillingReason: 'subscription_create',
      expectedUnitAmountMinor: 49900
    }
  };
  const eventHash = hashBillingEvent(normalizedEvent);

  // Simulate the authoritative transaction committing before the outer billing result is persisted.
  const authoritative = await authority.applyEventAndIssueLease('lic_lease_001', 'payment-succeeded', {
    operationKey: stripeEvent.id,
    metadata: {
      billingProvider: 'stripe',
      billingEventId: stripeEvent.id,
      billingEventHash: eventHash,
      idempotencyKey: stripeEvent.id
    }
  });
  assert.equal(authoritative.lease.payload.generation, 1);

  const billingStore = createMemoryBillingIdempotencyStore();
  await recordBillingEvent(
    billingStore,
    {...normalizedEvent, eventHash},
    {status: 'processing'}
  );

  const recoveryAdapter = createStripeBillingAdapter({
    idempotencyStore: billingStore,
    authority,
    webhookSecrets: [SECRET],
    clock: () => NOW,
    leaseOrchestrator: createLeaseOrchestrator({authority})
  });

  const recovered = await recoveryAdapter.handleWebhook({rawBody: body, signatureHeader: signature});
  assert.equal(recovered.status, 'processed');
  assert.equal(recovered.lease.payload.leaseId, authoritative.lease.payload.leaseId);
  assert.equal(recovered.lease.payload.generation, 1);

  const stored = await authority.getLicense('lic_lease_001');
  assert.equal(stored.state, 'active');
  assert.equal(stored.leaseGeneration, 1);
});
