import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { createCheckoutService } from '../services/billing/checkout-service.js';
import {
  createLicenseFulfillmentService,
  createMemoryLicenseFulfillmentStore
} from '../services/billing/fulfillment.js';
import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';

const REPOSITORY = 'https://github.com/example/acme-app';
const BINDING = {
  schema: 'witness-repository-binding.v1',
  status: 'verified',
  repoUrl: REPOSITORY,
  method: 'test-proof',
  proofId: 'checkout-service-proof-001',
  verifiedAt: '2026-10-07T06:00:00.000Z'
};

function createFixture({clock = () => new Date('2026-10-07T06:05:00.000Z')} = {}) {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner() {
        return {
          kid: 'checkout-service-test-key',
          async sign(bytes) {
            return crypto.sign(null, bytes, privateKey).toString('base64url');
          }
        };
      }
    },
    clock,
    leaseTtlSeconds: 600
  });

  const fulfillmentService = createLicenseFulfillmentService({
    authority,
    store: createMemoryLicenseFulfillmentStore(),
    variantResolver: async ({provider, plan, addOnIds}) => {
      assert.equal(provider, 'lemon-squeezy');
      assert.deepEqual(addOnIds, []);
      return plan === 'pro' ? '101' : '202';
    },
    clock
  });

  return {authority, fulfillmentService};
}

test('checkout service prepares a durable pending activation before creating provider checkout', async () => {
  const {authority, fulfillmentService} = createFixture();
  let providerCalls = 0;

  const checkoutProvider = {
    async create({activation, customerEmail}) {
      providerCalls += 1;
      assert.equal(activation.status, 'prepared');
      assert.equal(activation.customerEmail, customerEmail);
      assert.equal(activation.checkoutMetadata.witness_activation_id, activation.activationId);
      assert.equal(activation.checkoutMetadata.witness_license_id, activation.licenseId);
      assert.equal(activation.checkoutMetadata.witness_repository, REPOSITORY);
      const authorityLicense = await authority.getLicense(activation.licenseId);
      assert.equal(authorityLicense.state, 'pending');
      return {
        status: 'created',
        checkoutId: 'chk_fixture_001',
        checkoutUrl: 'https://store.lemonsqueezy.com/checkout/custom/fixture'
      };
    }
  };

  const service = createCheckoutService({fulfillmentService, checkoutProvider});
  const result = await service.createPaidCheckout({
    activationId: 'checkout_fixture_001',
    customerId: 'customer_fixture_001',
    customerEmail: 'customer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: BINDING
  });

  assert.equal(result.status, 'created');
  assert.equal(result.activation.status, 'prepared');
  assert.equal(result.checkout.checkoutId, 'chk_fixture_001');
  assert.equal(providerCalls, 1);
});

test('checkout service replay reuses the same prepared activation and remains deterministic', async () => {
  const {fulfillmentService} = createFixture();
  const checkoutIds = [];
  const checkoutProvider = {
    async create({activation}) {
      checkoutIds.push(activation.licenseId);
      return {
        status: 'created',
        checkoutId: 'chk_fixture_replay',
        checkoutUrl: 'https://store.lemonsqueezy.com/checkout/custom/replay'
      };
    }
  };

  const service = createCheckoutService({fulfillmentService, checkoutProvider});
  const input = {
    activationId: 'checkout_replay_001',
    customerId: 'customer_replay_001',
    customerEmail: 'customer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: BINDING
  };

  const first = await service.createPaidCheckout(input);
  const second = await service.createPaidCheckout(input);

  assert.equal(first.status, 'created');
  assert.equal(second.status, 'duplicate-checkout');
  assert.equal(first.activation.licenseId, second.activation.licenseId);
  assert.deepEqual(checkoutIds, ['lic_checkout_replay_001']);
});


test('checkout service rejects a concurrent replay while the first provider call is in flight', async () => {
  const {fulfillmentService} = createFixture();
  let providerCalls = 0;
  let releaseProvider;
  const providerStarted = new Promise(resolve => {
    releaseProvider = resolve;
  });
  const providerReached = new Promise(resolve => {
    providerCalls = 0;
    resolve();
  });

  let markStarted;
  const started = new Promise(resolve => {
    markStarted = resolve;
  });

  const checkoutProvider = {
    async create() {
      providerCalls += 1;
      markStarted();
      await providerStarted;
      return {
        status: 'created',
        checkoutId: 'chk_fixture_concurrent',
        checkoutUrl: 'https://store.lemonsqueezy.com/checkout/custom/concurrent'
      };
    }
  };

  const service = createCheckoutService({fulfillmentService, checkoutProvider});
  const input = {
    activationId: 'checkout_concurrent_001',
    customerId: 'customer_concurrent_001',
    customerEmail: 'customer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: BINDING
  };

  const firstPromise = service.createPaidCheckout(input);
  await started;
  const secondPromise = service.createPaidCheckout(input);

  await assert.rejects(
    secondPromise,
    error => error.code === 'FULFILLMENT_CHECKOUT_IN_FLIGHT'
  );

  assert.equal(providerCalls, 1);
  releaseProvider();
  const first = await firstPromise;
  assert.equal(first.status, 'created');
  assert.equal(first.checkout.checkoutId, 'chk_fixture_concurrent');
  void providerReached;
});

test('checkout service rejects conflicting replay after a checkout already exists', async () => {
  const {fulfillmentService} = createFixture();
  let providerCalls = 0;

  const checkoutProvider = {
    async create() {
      providerCalls += 1;
      return {
        status: 'created',
        checkoutId: 'chk_fixture_conflict',
        checkoutUrl: 'https://store.lemonsqueezy.com/checkout/custom/conflict'
      };
    }
  };

  const service = createCheckoutService({fulfillmentService, checkoutProvider});
  const input = {
    activationId: 'checkout_conflict_001',
    customerId: 'customer_conflict_001',
    customerEmail: 'customer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: BINDING
  };

  await service.createPaidCheckout(input);

  await assert.rejects(
    service.createPaidCheckout({
      ...input,
      redirectUrl: 'https://witness-engine.com/other-success'
    }),
    error => error.code === 'FULFILLMENT_CHECKOUT_CONFLICT'
  );

  assert.equal(providerCalls, 1);
});

test('checkout service permits retry after provider failure without creating a second activation', async () => {
  const {fulfillmentService} = createFixture();
  let providerCalls = 0;

  const checkoutProvider = {
    async create({activation}) {
      providerCalls += 1;
      if (providerCalls === 1) {
        throw new Error('provider temporary failure');
      }
      assert.equal(activation.activationId, 'checkout_failure_001');
      return {
        status: 'created',
        checkoutId: 'chk_fixture_retry',
        checkoutUrl: 'https://store.lemonsqueezy.com/checkout/custom/retry'
      };
    }
  };

  const service = createCheckoutService({fulfillmentService, checkoutProvider});
  const input = {
    activationId: 'checkout_failure_001',
    customerId: 'customer_failure_001',
    customerEmail: 'customer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: BINDING
  };

  await assert.rejects(service.createPaidCheckout(input), /provider temporary failure/);
  const retry = await service.createPaidCheckout(input);

  assert.equal(retry.status, 'created');
  assert.equal(retry.checkout.checkoutId, 'chk_fixture_retry');
  assert.equal(providerCalls, 2);
});

test('checkout claim can be reclaimed after a stale provider crash window', async () => {
  let now = new Date('2026-10-07T06:05:00.000Z');
  const {fulfillmentService} = createFixture({clock: () => now});
  await fulfillmentService.prepareActivation({
    activationId: 'checkout_stale_001',
    customerId: 'customer_stale_001',
    customerEmail: 'customer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: BINDING
  });

  const first = await fulfillmentService.beginCheckout({
    activationId: 'checkout_stale_001',
    requestFingerprint: 'a'.repeat(64)
  });

  assert.equal(first.status, 'claimed');
  assert.equal(first.checkout.attempts, 1);

  now = new Date(now.getTime() + 60_001);

  const reclaimed = await fulfillmentService.beginCheckout({
    activationId: 'checkout_stale_001',
    requestFingerprint: 'a'.repeat(64)
  });

  assert.equal(reclaimed.status, 'claimed');
  assert.equal(reclaimed.checkout.attempts, 2);
});

test('checkout service rejects an unverified repository binding before provider access', async () => {
  const {fulfillmentService} = createFixture();
  let called = false;
  const service = createCheckoutService({
    fulfillmentService,
    checkoutProvider: {
      async create() {
        called = true;
        throw new Error('provider must not be called');
      }
    }
  });

  await assert.rejects(
    service.createPaidCheckout({
      activationId: 'checkout_unverified_001',
      customerId: 'customer_unverified_001',
      customerEmail: 'customer@example.com',
      plan: 'pro',
      repoUrl: REPOSITORY,
      repositoryBinding: {...BINDING, status: 'unverified'}
    }),
    error => error.code === 'FULFILLMENT_REPOSITORY_BINDING_UNVERIFIED'
  );
  assert.equal(called, false);
});
