import test from 'node:test';
import assert from 'node:assert/strict';

import { createLemonSqueezyCheckoutProvider } from '../services/billing/lemon-squeezy-checkout.js';

const activation = {
  activationId: 'act_checkout_001',
  licenseId: 'lic_checkout_001',
  customerId: 'customer_001',
  plan: 'pro',
  repoUrl: 'https://github.com/acme/customer-app',
  addOnIds: [],
  checkoutMetadata: {
    witness_activation_id: 'act_checkout_001',
    witness_license_id: 'lic_checkout_001',
    witness_customer_id: 'customer_001',
    witness_plan: 'pro',
    witness_repository: 'https://github.com/acme/customer-app'
  }
};

test('Lemon checkout creation binds store, variant, activation and customer data', async () => {
  let request = null;
  const provider = createLemonSqueezyCheckoutProvider({
    apiKey: 'test-key',
    storeId: 42,
    variantResolver: async ({plan}) => {
      assert.equal(plan, 'pro');
      return 123;
    },
    fetchImpl: async (url, options) => {
      request = {url, options};
      return {
        ok: true,
        status: 201,
        async json() {
          return {
            data: {
              type: 'checkouts',
              id: 'chk_001',
              attributes: {
                url: 'https://store.lemonsqueezy.com/checkout/custom/abc'
              }
            }
          };
        }
      };
    }
  });

  const result = await provider.create({
    activation,
    customerEmail: 'Customer@Example.com',
    customerName: 'Customer',
    redirectUrl: 'https://witness-engine.com/success',
    receiptButtonText: 'Return to WITNESS'
  });

  const payload = JSON.parse(request.options.body);
  assert.equal(result.status, 'created');
  assert.equal(result.checkoutId, 'chk_001');
  assert.equal(result.variantId, 123);
  assert.equal(payload.data.relationships.store.data.id, '42');
  assert.equal(payload.data.relationships.variant.data.id, '123');
  assert.equal(payload.data.attributes.checkout_data.email, 'customer@example.com');
  assert.equal(payload.data.attributes.checkout_data.name, 'Customer');
  assert.equal(payload.data.attributes.checkout_data.custom.witness_activation_id, 'act_checkout_001');
  assert.equal(payload.data.attributes.checkout_data.custom.witness_license_id, 'lic_checkout_001');
  assert.equal(payload.data.attributes.checkout_data.custom.witness_repository, activation.repoUrl);
  assert.equal(payload.data.attributes.product_options.redirect_url, 'https://witness-engine.com/success');
  assert.equal(payload.data.attributes.product_options.receipt_button_text, 'Return to WITNESS');
  assert.match(request.options.headers.Authorization, /^Bearer test-key$/);
});

test('Lemon checkout creation rejects mismatched prepared activation metadata', async () => {
  const provider = createLemonSqueezyCheckoutProvider({
    apiKey: 'test-key',
    storeId: 42,
    variantResolver: async () => 123,
    fetchImpl: async () => {
      throw new Error('provider must not be called');
    }
  });

  await assert.rejects(
    provider.create({
      activation: {
        ...activation,
        checkoutMetadata: {
          ...activation.checkoutMetadata,
          witness_repository: 'https://github.com/acme/other-app'
        }
      },
      customerEmail: 'customer@example.com'
    }),
    error => error.code === 'CHECKOUT_REPOSITORY_MISMATCH'
  );
});

test('Lemon checkout creation fails closed when provider rejects checkout', async () => {
  const provider = createLemonSqueezyCheckoutProvider({
    apiKey: 'test-key',
    storeId: 42,
    variantResolver: async () => 123,
    fetchImpl: async () => ({
      ok: false,
      status: 422,
      async json() {
        return {errors: [{code: 'INVALID_VARIANT'}]};
      }
    })
  });

  await assert.rejects(
    provider.create({activation, customerEmail: 'customer@example.com'}),
    error => error.code === 'CHECKOUT_PROVIDER_REJECTED'
  );
});

test('Lemon checkout creation requires HTTPS redirect URLs', async () => {
  const provider = createLemonSqueezyCheckoutProvider({
    apiKey: 'test-key',
    storeId: 42,
    variantResolver: async () => 123,
    fetchImpl: async () => ({
      ok: true,
      status: 201,
      async json() {
        return {
          data: {
            id: 'chk_002',
            attributes: {url: 'https://store.lemonsqueezy.com/checkout/custom/xyz'}
          }
        };
      }
    })
  });

  await assert.rejects(
    provider.create({
      activation,
      customerEmail: 'customer@example.com',
      redirectUrl: 'http://witness-engine.com/success'
    }),
    error => error.code === 'CHECKOUT_URL_INSECURE'
  );
});
