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

function createFixture() {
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
    clock: () => new Date('2026-10-07T06:05:00.000Z'),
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
    clock: () => new Date('2026-10-07T06:05:00.000Z')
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
  let providerCalls = 0;
  const checkoutProvider = {
    async create({activation}) {
      providerCalls += 1;
      assert.equal(activation.status, 'prepared');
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
  assert.equal(second.status, 'duplicate');
  assert.equal(first.activation.licenseId, second.activation.licenseId);
  assert.equal(providerCalls, 1);
  assert.deepEqual(second.checkout, first.checkout);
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
