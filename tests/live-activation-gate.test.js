import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LIVE_BILLING_CONFIRMATION,
  PAYMOB_PRODUCTION_BASE_URL,
  createSafeLiveActivationSummary,
  loadLiveBillingConfig
} from '../services/billing/live-activation-gate.js';

function baseEnv() {
  return {
    WITNESS_BILLING_MODE: 'live',
    WITNESS_LIVE_ACTIVATION_CONFIRM: LIVE_BILLING_CONFIRMATION,
    WITNESS_PAYMOB_SECRET_KEY: 'sklive_example_secret',
    WITNESS_PAYMOB_HMAC_SECRET: 'paymob_hmac_example_secret',
    WITNESS_PAYMOB_INTEGRATION_ID: '123456',
    WITNESS_PAYMOB_API_BASE_URL: PAYMOB_PRODUCTION_BASE_URL,
    WITNESS_AUTHORITY_DATABASE_URL: 'postgres://user:pass@example.invalid/witness',
    WITNESS_AUTHORITY_KEY_FILE: 'C:\\secure\\witness-authority-key.pem',
    WITNESS_AUTHORITY_KEY_ID: 'authority-live-1'
  };
}

test('live activation gate accepts explicit live configuration and returns a safe summary', () => {
  const config = loadLiveBillingConfig({env:baseEnv()});
  const summary = createSafeLiveActivationSummary(config);

  assert.equal(summary.mode, 'live');
  assert.equal(summary.activationConfirmed, true);
  assert.equal(summary.providers.paymob.integrationId, 123456);
  assert.equal(summary.providers.paymob.apiBaseUrl, PAYMOB_PRODUCTION_BASE_URL);

  const rendered = JSON.stringify(summary);
  assert.equal(rendered.includes('paymob_hmac_example_secret'), false);
});

test('live activation refuses missing explicit confirmation', () => {
  const env = baseEnv();
  delete env.WITNESS_LIVE_ACTIVATION_CONFIRM;

  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_CONFIG_MISSING'
  );
});

test('live activation refuses a Paymob test-mode secret key', () => {
  const env = baseEnv();
  env.WITNESS_PAYMOB_SECRET_KEY = 'sk_test_example_secret';

  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_PAYMOB_KEY_INVALID'
  );
});

test('live activation refuses non-live billing mode', () => {
  const env = baseEnv();
  env.WITNESS_BILLING_MODE = 'sandbox';

  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_CONFIG_MODE_INVALID'
  );
});

test('live activation is pinned to the Paymob production origin', () => {
  const env = baseEnv();
  env.WITNESS_PAYMOB_API_BASE_URL = 'https://accept.paymob.com.test';

  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_PAYMOB_ENDPOINT_INVALID'
  );
});

test('live activation fails closed when the Paymob HMAC secret is absent', () => {
  const env = baseEnv();
  delete env.WITNESS_PAYMOB_HMAC_SECRET;

  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_CONFIG_MISSING'
  );
});

test('live activation accepts Paymob-only live configuration', () => {
  const env = baseEnv();
  const config = loadLiveBillingConfig({env});
  const summary = createSafeLiveActivationSummary(config);
  assert.deepEqual(Object.keys(summary.providers), ['paymob']);
  assert.deepEqual(Object.keys(config.secretValues), [
    'paymobSecretKey',
    'paymobHmacSecret',
    'authorityDatabaseUrl',
    'authorityKeyFile',
    'authorityKeyId'
  ]);
});

test('live activation does not require Stripe credentials', () => {
  const env = baseEnv();
  delete env.WITNESS_STRIPE_SECRET_KEY;
  delete env.WITNESS_STRIPE_WEBHOOK_SECRET;
  const config = loadLiveBillingConfig({env});
  assert.equal(config.providers.paymob.configured, true);
});
