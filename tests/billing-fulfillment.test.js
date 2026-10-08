import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  createLicenseFulfillmentService,
  createMemoryLicenseDeliverySink,
  createMemoryLicenseFulfillmentStore
} from '../services/billing/fulfillment.js';
import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';
import { verifyLicense } from '../src/license.js';

const NOW = new Date('2026-10-04T10:00:00.000Z');

function clock() {
  return new Date(NOW);
}

function repoBinding(repoUrl) {
  return {
    schema: 'witness-repository-binding.v1',
    status: 'verified',
    repoUrl,
    method: 'test-proof',
    proofId: 'proof-' + repoUrl.split('/').pop(),
    verifiedAt: '2026-10-04T09:59:00.000Z'
  };
}

function payment(overrides = {}) {
  return {
    authenticated: true,
    provider: 'lemon-squeezy',
    eventId: 'evt_initial_001',
    eventHash: 'a'.repeat(64),
    billingReason: 'initial',
    status: 'paid',
    plan: 'pro',
    customerId: 'customer_001',
    repository: 'https://github.com/example/acme-app',
    currency: 'USD',
    amountMinor: 49900,
    variantId: '101',
    subscriptionId: '701',
    entitlementExpiresAt: '2026-11-04T10:00:00.000Z',
    ...overrides
  };
}

function createFixtureWithClock({
  deliveryProvider = null,
  clock = () => new Date(),
  deliverySendingStaleMs
} = {}) {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');

  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner({purpose}) {
        assert.equal(purpose, 'license-lease');
        return {
          kid: 'fulfillment-test-2026',
          async sign(bytes) {
            return crypto.sign(null, bytes, privateKey).toString('base64url');
          }
        };
      }
    },
    clock,
    leaseTtlSeconds: 600
  });

  const store = createMemoryLicenseFulfillmentStore();
  const service = createLicenseFulfillmentService({
    authority,
    store,
    deliveryProvider,
    variantResolver: async ({provider, plan}) => {
      assert.equal(provider, 'lemon-squeezy');
      assert.equal(plan, 'pro');
      return '101';
    },
    clock,
    deliverySendingStaleMs
  });

  return {authority, service, publicKey, store};
}

function createFixture({deliveryProvider = null} = {}) {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');

  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner({purpose}) {
        assert.equal(purpose, 'license-lease');
        return {
          kid: 'fulfillment-test-2026',
          async sign(bytes) {
            return crypto.sign(null, bytes, privateKey).toString('base64url');
          }
        };
      }
    },
    clock,
    leaseTtlSeconds: 600
  });

  const store = createMemoryLicenseFulfillmentStore();
  const service = createLicenseFulfillmentService({
    authority,
    store,
    deliveryProvider,
    variantResolver: async ({provider, plan}) => {
      assert.equal(provider, 'lemon-squeezy');
      assert.equal(plan, 'pro');
      return '101';
    },
    clock
  });

  return {authority, service, publicKey, store};
}

async function prepared(service) {
  return service.prepareActivation({
    activationId: 'activation_001',
    customerId: 'customer_001',
    customerEmail: 'buyer@example.com',
    plan: 'pro',
    repoUrl: 'https://github.com/example/acme-app',
    repositoryBinding: repoBinding('https://github.com/example/acme-app')
  });
}

test('activation preparation requires an independently verified repository binding', async () => {
  const {service} = createFixture();

  await assert.rejects(
    service.prepareActivation({
      activationId: 'activation_001',
      customerId: 'customer_001',
      customerEmail: 'buyer@example.com',
      plan: 'pro',
      repoUrl: 'https://github.com/example/acme-app',
      repositoryBinding: {...repoBinding('https://github.com/example/acme-app'), status: 'unverified'}
    }),
    error => error.code === 'FULFILLMENT_REPOSITORY_BINDING_UNVERIFIED'
  );
});

test('preparation recovers a matching orphaned pending Authority license after a store write interruption', async () => {
  const {service, authority, store} = createFixture();

  await authority.createLicense({
    licenseId: 'lic_activation_001',
    customerId: 'customer_001',
    plan: 'pro',
    repoUrl: 'https://github.com/example/acme-app'
  });

  const result = await prepared(service);

  assert.equal(result.status, 'prepared');
  assert.equal(result.activation.licenseId, 'lic_activation_001');
  assert.equal((await store.get('activation_001')).licenseId, 'lic_activation_001');
  assert.equal((await authority.getLicense('lic_activation_001')).state, 'pending');
});

test('preparing the same activation twice is deterministic and returns the same license id', async () => {
  const {service} = createFixture();

  const first = await prepared(service);
  const second = await prepared(service);

  assert.equal(first.status, 'prepared');
  assert.equal(second.status, 'duplicate');
  assert.equal(first.activation.licenseId, 'lic_activation_001');
  assert.deepEqual(first.checkoutMetadata, second.checkoutMetadata);
});

test('successful initial payment activates Authority and produces a signed WITNESS license', async () => {
  const {service, authority, publicKey} = createFixture();
  await prepared(service);

  const result = await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  assert.equal(result.status, 'processed');
  assert.equal(result.license.schema, 'witness-license.v1');
  assert.equal(result.license.payload.licenseId, 'lic_activation_001');
  assert.equal(result.license.payload.plan, 'pro');
  assert.equal(result.license.payload.repoUrl, 'https://github.com/example/acme-app');
  assert.equal(result.license.payload.expiresAt, '2026-11-04T10:00:00.000Z');

  const verification = verifyLicense(result.license, {
    publicKeys: {'fulfillment-test-2026': publicKey},
    repoUrl: 'https://github.com/example/acme-app'
  });

  assert.equal(verification.valid, true);

  const authorityRecord = await authority.getLicense('lic_activation_001');
  assert.equal(authorityRecord.state, 'active');
  assert.equal(authorityRecord.leaseGeneration, 1);
});

test('unauthenticated payment fails before Authority mutation', async () => {
  const {service, authority} = createFixture();
  await prepared(service);

  const before = await authority.getLicense('lic_activation_001');

  await assert.rejects(
    service.fulfillPayment({
      activationId: 'activation_001',
      payment: payment({authenticated: false})
    }),
    error => error.code === 'FULFILLMENT_PAYMENT_UNAUTHENTICATED'
  );

  assert.deepEqual(await authority.getLicense('lic_activation_001'), before);
});

test('invalid event hash is rejected before Authority mutation', async () => {
  const {service, authority} = createFixture();
  await prepared(service);

  await assert.rejects(
    service.fulfillPayment({
      activationId: 'activation_001',
      payment: payment({eventHash: 'not-a-hash'})
    }),
    error => error.code === 'FULFILLMENT_EVENT_HASH_INVALID'
  );

  const record = await authority.getLicense('lic_activation_001');
  assert.equal(record.state, 'pending');
  assert.equal(record.leaseGeneration, 0);
});

test('wrong variant is rejected before Authority mutation', async () => {
  const {service, authority} = createFixture();
  await prepared(service);

  await assert.rejects(
    service.fulfillPayment({
      activationId: 'activation_001',
      payment: payment({variantId: '999'})
    }),
    error => error.code === 'FULFILLMENT_PAYMENT_VARIANT_MISMATCH'
  );

  const record = await authority.getLicense('lic_activation_001');
  assert.equal(record.state, 'pending');
  assert.equal(record.leaseGeneration, 0);
});

test('plan, customer and repository mismatches are rejected before Authority mutation', async () => {
  for (const [name, override, expectedCode] of [
    ['plan mismatch', {plan: 'enterprise-shield'}, 'FULFILLMENT_PLAN_MISMATCH'],
    ['customer mismatch', {customerId: 'customer_other'}, 'FULFILLMENT_CUSTOMER_MISMATCH'],
    ['repository mismatch', {repository: 'https://github.com/example/other-app'}, 'FULFILLMENT_REPOSITORY_MISMATCH']
  ]) {
    const {service, authority} = createFixture();
    await prepared(service);

    await assert.rejects(
      service.fulfillPayment({
        activationId: 'activation_001',
        payment: payment(override)
      }),
      error => error.code === expectedCode,
      name
    );

    const record = await authority.getLicense('lic_activation_001');
    assert.equal(record.state, 'pending');
    assert.equal(record.leaseGeneration, 0);
  }
});

test('non-final payment and expired entitlement are rejected before Authority mutation', async () => {
  const {service, authority} = createFixture();
  await prepared(service);

  await assert.rejects(
    service.fulfillPayment({
      activationId: 'activation_001',
      payment: payment({status: 'pending'})
    }),
    error => error.code === 'FULFILLMENT_PAYMENT_NOT_FINAL'
  );

  await assert.rejects(
    service.fulfillPayment({
      activationId: 'activation_001',
      payment: payment({entitlementExpiresAt: '2026-10-04T09:00:00.000Z'})
    }),
    error => error.code === 'FULFILLMENT_ENTITLEMENT_EXPIRY_INVALID'
  );

  const record = await authority.getLicense('lic_activation_001');
  assert.equal(record.state, 'pending');
  assert.equal(record.leaseGeneration, 0);
});

test('same payment event id with different authenticated content is a conflict', async () => {
  const {service, authority} = createFixture();
  await prepared(service);

  await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  await assert.rejects(
    service.fulfillPayment({
      activationId: 'activation_001',
      payment: payment({eventHash: 'c'.repeat(64)})
    }),
    error => error.code === 'FULFILLMENT_IDEMPOTENCY_CONFLICT'
  );

  assert.equal((await authority.getLicense('lic_activation_001')).leaseGeneration, 1);
});

test('exact payment replay does not create a second lease', async () => {
  const {service, authority} = createFixture();
  await prepared(service);

  const first = await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  const second = await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  assert.equal(first.status, 'processed');
  assert.equal(second.status, 'duplicate');
  assert.equal(second.license.payload.licenseId, first.license.payload.licenseId);
  assert.equal((await authority.getLicense('lic_activation_001')).leaseGeneration, 1);
});

test('16 concurrent identical payments produce one fulfillment mutation', async () => {
  const {service, authority} = createFixture();
  await prepared(service);

  const results = await Promise.all(
    Array.from({length: 16}, () => service.fulfillPayment({
      activationId: 'activation_001',
      payment: payment()
    }))
  );

  assert.equal(results.filter(result => result.status === 'processed').length, 1);
  assert.equal(results.filter(result => result.status === 'duplicate').length, 15);
  assert.equal((await authority.getLicense('lic_activation_001')).leaseGeneration, 1);
});

test('a newer renewal cannot be falsely marked delivered by an older in-flight email attempt', async () => {
  let serviceRef;
  const deliveryProvider = {
    async send(message) {
      assert.equal(message.deliveryId, 'witness-license:activation_001:evt_initial_001');
      await serviceRef.fulfillPayment({
        activationId: 'activation_001',
        payment: payment({
          eventId: 'evt_renewal_002',
          eventHash: 'd'.repeat(64),
          billingReason: 'renewal',
          entitlementExpiresAt: '2026-12-04T10:00:00.000Z'
        })
      });
      return {status: 'sent', messageId: 'msg_initial'};
    }
  };

  const {service, store} = createFixture({deliveryProvider});
  serviceRef = service;

  await prepared(service);
  await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  await assert.rejects(
    service.deliverLicense({activationId: 'activation_001'}),
    error => error.code === 'FULFILLMENT_DELIVERY_SUPERSEDED'
  );

  const record = await store.get('activation_001');
  assert.equal(record.status, 'fulfilled');
  assert.equal(record.latestPayment.eventId, 'evt_renewal_002');
  assert.equal(record.delivery.deliveryId, 'witness-license:activation_001:evt_renewal_002');
  assert.equal(record.delivery.status, 'pending');
});

test('a second delivery request is rejected while the first delivery is in flight', async () => {
  let releaseSend;
  let sendStarted;
  const started = new Promise(resolve => { sendStarted = resolve; });
  const release = new Promise(resolve => { releaseSend = resolve; });

  const calls = [];
  const deliveryProvider = {
    async send(message) {
      calls.push(message.deliveryId);
      sendStarted();
      await release;
      return {status: 'sent', messageId: 'msg_singleflight'};
    }
  };

  const {service, store} = createFixture({deliveryProvider});
  await prepared(service);
  await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  const firstPromise = service.deliverLicense({activationId: 'activation_001'});
  await started;

  await assert.rejects(
    service.deliverLicense({activationId: 'activation_001'}),
    error => error.code === 'FULFILLMENT_DELIVERY_IN_FLIGHT'
  );

  assert.deepEqual(calls, ['witness-license:activation_001:evt_initial_001']);
  assert.equal((await store.get('activation_001')).delivery.status, 'sending');

  releaseSend();
  const first = await firstPromise;
  assert.equal(first.status, 'processed');
  assert.equal(first.delivery.status, 'delivered');
  assert.deepEqual(calls, ['witness-license:activation_001:evt_initial_001']);
});

test('stale in-flight delivery can be recovered with the same delivery id', async () => {
  let nowMs = Date.parse('2026-10-04T10:00:00.000Z');
  const testClock = () => new Date(nowMs);
  const calls = [];

  const deliveryProvider = {
    async send(message) {
      calls.push(message.deliveryId);
      if (calls.length === 1) {
        throw new Error('simulated process interruption');
      }
      return {status: 'sent', messageId: 'msg_recovered'};
    }
  };

  const {service, store} = createFixtureWithClock({
    deliveryProvider,
    clock: testClock,
    deliverySendingStaleMs: 1_000
  });
  await prepared(service);
  await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  await assert.rejects(
    service.deliverLicense({activationId: 'activation_001'}),
    error => error.message === 'simulated process interruption'
  );
  assert.equal((await store.get('activation_001')).delivery.status, 'failed');

  // Simulate a hard crash after the provider accepted the request but before WITNESS
  // persisted delivered state: restore the durable record to sending.
  const current = await store.get('activation_001');
  await store.put({
    ...current,
    delivery: {
      ...current.delivery,
      status: 'sending',
      sendingAt: testClock().toISOString(),
      attempts: current.delivery.attempts + 1
    }
  });
  nowMs += 2_000;

  const recovered = await service.deliverLicense({activationId: 'activation_001'});
  assert.equal(recovered.status, 'processed');
  assert.equal(recovered.delivery.status, 'delivered');
  assert.deepEqual(calls, [
    'witness-license:activation_001:evt_initial_001',
    'witness-license:activation_001:evt_initial_001'
  ]);
});

test('delivery is idempotent and carries the signed license attachment', async () => {
  const sink = createMemoryLicenseDeliverySink();
  const {service} = createFixture({deliveryProvider: sink});

  await prepared(service);
  await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  const first = await service.deliverLicense({activationId: 'activation_001'});
  const second = await service.deliverLicense({activationId: 'activation_001'});

  assert.equal(first.status, 'processed');
  assert.equal(second.status, 'duplicate');
  assert.equal(first.delivery.status, 'delivered');
  assert.equal(first.delivery.messageId.startsWith('msg_'), true);

  const sent = await sink.list();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'buyer@example.com');
  assert.equal(sent[0].attachments[0].filename, 'witness-license.json');
  assert.match(sent[0].attachments[0].content, /"schema": "witness-license.v1"/);
});

test('delivery fails closed when no provider is configured', async () => {
  const {service} = createFixture();

  await prepared(service);
  await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  await assert.rejects(
    service.deliverLicense({activationId: 'activation_001'}),
    error => error.code === 'FULFILLMENT_DELIVERY_PROVIDER_REQUIRED'
  );
});

test('cancellation is rejected while delivery is in flight and succeeds after delivery settles', async () => {
  let releaseSend;
  let sendStarted;
  const started = new Promise(resolve => { sendStarted = resolve; });
  const release = new Promise(resolve => { releaseSend = resolve; });

  const deliveryProvider = {
    async send(message) {
      assert.equal(message.deliveryId, 'witness-license:activation_001:evt_initial_001');
      sendStarted();
      await release;
      return {status: 'sent', messageId: 'email_inflight_001'};
    }
  };

  const {service, authority} = createFixture({deliveryProvider});
  await prepared(service);
  await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  const deliveryPromise = service.deliverLicense({activationId: 'activation_001'});
  await started;

  await assert.rejects(
    service.cancelActivation({
      activationId: 'activation_001',
      provider: 'lemon-squeezy',
      reason: 'subscription-cancelled'
    }),
    error => error.code === 'FULFILLMENT_CANCELLATION_DURING_DELIVERY'
  );

  assert.equal((await authority.getLicense('lic_activation_001')).state, 'active');

  releaseSend();
  const delivered = await deliveryPromise;
  assert.equal(delivered.status, 'processed');
  assert.equal(delivered.delivery.status, 'delivered');

  const cancelled = await service.cancelActivation({
    activationId: 'activation_001',
    provider: 'lemon-squeezy',
    reason: 'subscription-cancelled'
  });
  assert.equal(cancelled.status, 'processed');
  assert.equal((await authority.getLicense('lic_activation_001')).state, 'cancelled');
});

test('full refund revocation is rejected while delivery is in flight and succeeds after delivery settles', async () => {
  let releaseSend;
  let sendStarted;
  const started = new Promise(resolve => { sendStarted = resolve; });
  const release = new Promise(resolve => { releaseSend = resolve; });

  const deliveryProvider = {
    async send(message) {
      assert.equal(message.deliveryId, 'witness-license:activation_001:evt_initial_001');
      sendStarted();
      await release;
      return {status: 'sent', messageId: 'email_refund_race_001'};
    }
  };

  const {service, authority} = createFixture({deliveryProvider});
  await prepared(service);
  await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  const deliveryPromise = service.deliverLicense({activationId: 'activation_001'});
  await started;

  await assert.rejects(
    service.revokeActivation({
      activationId: 'activation_001',
      provider: 'lemon-squeezy',
      reason: 'refund-full'
    }),
    error => error.code === 'FULFILLMENT_REVOCATION_DURING_DELIVERY'
  );

  assert.equal((await authority.getLicense('lic_activation_001')).state, 'active');

  releaseSend();
  const delivered = await deliveryPromise;
  assert.equal(delivered.status, 'processed');
  assert.equal(delivered.delivery.status, 'delivered');

  const revoked = await service.revokeActivation({
    activationId: 'activation_001',
    provider: 'lemon-squeezy',
    reason: 'refund-full'
  });
  assert.equal(revoked.status, 'processed');
  assert.equal((await authority.getLicense('lic_activation_001')).state, 'revoked');
});

test('cancellation prevents later delivery and further fulfillment', async () => {
  const sink = createMemoryLicenseDeliverySink();
  const {service, authority} = createFixture({deliveryProvider: sink});

  await prepared(service);

  const cancelled = await service.cancelActivation({
    activationId: 'activation_001',
    provider: 'lemon-squeezy',
    reason: 'subscription-cancelled'
  });

  assert.equal(cancelled.status, 'processed');
  assert.equal((await authority.getLicense('lic_activation_001')).state, 'cancelled');

  await assert.rejects(
    service.deliverLicense({activationId: 'activation_001'}),
    error => error.code === 'FULFILLMENT_DELIVERY_CANCELLED'
  );

  await assert.rejects(
    service.fulfillPayment({
      activationId: 'activation_001',
      payment: payment()
    }),
    error => error.code === 'FULFILLMENT_ACTIVATION_CANCELLED'
  );
});

test('renewal issues a new locally verifiable license for the new entitlement window', async () => {
  const {service, authority, publicKey} = createFixture();

  await prepared(service);

  await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });

  const renewed = await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment({
      eventId: 'evt_renewal_002',
      eventHash: 'd'.repeat(64),
      billingReason: 'renewal',
      entitlementExpiresAt: '2026-12-04T10:00:00.000Z'
    })
  });

  assert.equal(renewed.status, 'processed');
  assert.equal(renewed.license.payload.expiresAt, '2026-12-04T10:00:00.000Z');
  assert.equal((await authority.getLicense('lic_activation_001')).state, 'active');

  const verification = verifyLicense(renewed.license, {
    publicKeys: {'fulfillment-test-2026': publicKey},
    repoUrl: 'https://github.com/example/acme-app'
  });

  assert.equal(verification.valid, true);
});

test('checkout metadata exposes only correlation fields', async () => {
  const {service} = createFixture();
  const result = await prepared(service);

  assert.deepEqual(Object.keys(result.checkoutMetadata).sort(), [
    'witness_activation_id',
    'witness_customer_id',
    'witness_license_id',
    'witness_plan',
    'witness_repository'
  ]);
  assert.equal(result.checkoutMetadata.witness_addon_ids, undefined);
});


test('full refund revocation stops future fulfillment while preserving delivered license evidence', async () => {
  const {service, authority} = createFixture({deliveryProvider: createMemoryLicenseDeliverySink()});
  await prepared(service);

  const paymentResult = await service.fulfillPayment({
    activationId: 'activation_001',
    payment: payment()
  });
  assert.equal(paymentResult.status, 'processed');

  const revoked = await service.revokeActivation({
    activationId: 'activation_001',
    provider: 'lemon-squeezy',
    reason: 'refund-full'
  });

  assert.equal(revoked.status, 'processed');
  assert.equal(revoked.activation.status, 'cancelled');
  assert.equal(revoked.activation.revocation.reason, 'refund-full');
  assert.equal(revoked.activation.license.schema, 'witness-license.v1');
  assert.equal(revoked.activation.latestPayment.eventId, 'evt_initial_001');
  assert.equal((await authority.getLicense('lic_activation_001')).state, 'revoked');

  await assert.rejects(
    service.fulfillPayment({
      activationId: 'activation_001',
      payment: payment({
        eventId: 'evt_renewal_after_refund',
        eventHash: 'e'.repeat(64),
        billingReason: 'renewal',
        entitlementExpiresAt: '2026-12-04T10:00:00.000Z'
      })
    }),
    error => error.code === 'FULFILLMENT_ACTIVATION_CANCELLED'
  );
});
