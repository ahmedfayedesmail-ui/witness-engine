import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LIVE_BILLING_CONFIRMATION,
  createSafeLiveActivationSummary,
  loadLiveBillingConfig
} from '../services/billing/live-activation-gate.js';

function baseEnv() {
  return {
    WITNESS_BILLING_MODE: 'live',
    WITNESS_LIVE_ACTIVATION_CONFIRM: LIVE_BILLING_CONFIRMATION,
    WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET: 'lemon_webhook_secret_example',
    WITNESS_LEMONSQUEEZY_API_KEY: 'lemon_api_key_example',
    WITNESS_LEMONSQUEEZY_STORE_ID: '555555',
    WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '123456',
    WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID: '654321',
    WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID: '777888',
    WITNESS_CHECKOUT_CHALLENGE_SECRET: '0123456789abcdef0123456789abcdef',
    WITNESS_LICENSE_DOWNLOAD_SECRET: 'abcdef0123456789abcdef0123456789',
    WITNESS_EMAIL_PROVIDER: 'resend',
    WITNESS_RESEND_API_KEY: 'placeholder',
    WITNESS_LICENSE_EMAIL_FROM: 'WITNESS Engine <licensing@witness-engine.com>',
    WITNESS_AUTHORITY_DATABASE_URL: 'postgres://user:pass@example.invalid/witness',
    WITNESS_AUTHORITY_EXPECTED_DB_ROLE: 'witness_authority',
    WITNESS_AUTHORITY_KEY_FILE: 'C:\\secure\\witness-authority-key.pem',
    WITNESS_AUTHORITY_KEY_ID: 'authority-live-1',
    WITNESS_PUBLIC_SITE_URL: 'https://witness-engine.com/'
  };
}

test('live activation gate accepts explicit Lemon Squeezy configuration and returns a safe summary', () => {
  const config = loadLiveBillingConfig({env:baseEnv()});
  const summary = createSafeLiveActivationSummary(config);

  assert.equal(summary.mode, 'live');
  assert.equal(summary.activationConfirmed, true);
  assert.equal(summary.providers['lemon-squeezy'].storeId, 555555);
  assert.equal(summary.providers['lemon-squeezy'].proVariantId, 123456);
  assert.equal(summary.providers['lemon-squeezy'].enterpriseVariantId, 654321);
  assert.equal(summary.providers['lemon-squeezy'].enterpriseProtectionVariantId, 777888);
  assert.equal(summary.requiredEnvironment.includes('WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID'), true);
  assert.equal(summary.requiredEnvironment.includes('WITNESS_AUTHORITY_EXPECTED_DB_ROLE'), true);
  assert.equal(summary.authority.expectedDbRole, 'witness_authority');
  assert.equal(summary.providers['lemon-squeezy'].emailProvider, 'resend');
  assert.equal(summary.providers['lemon-squeezy'].resendApiKeyConfigured, true);

  const rendered = JSON.stringify(summary);
  assert.equal(rendered.includes('lemon_webhook_secret_example'), false);
});

test('live activation accepts a serverless Authority private key instead of a filesystem key path', () => {
  const env = baseEnv();
  delete env.WITNESS_AUTHORITY_KEY_FILE;
  env.WITNESS_AUTHORITY_PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\\nserverless-test-key\\n-----END PRIVATE KEY-----';

  const config = loadLiveBillingConfig({env});
  const summary = createSafeLiveActivationSummary(config);
  assert.equal(summary.authority.keyFileConfigured, false);
  assert.equal(summary.authority.privateKeyConfigured, true);
  assert.equal(JSON.stringify(summary).includes('serverless-test-key'), false);
});

test('live activation refuses missing explicit confirmation', () => {
  const env = baseEnv();
  delete env.WITNESS_LIVE_ACTIVATION_CONFIRM;

  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_CONFIG_MISSING'
  );
});

test('live activation refuses missing Lemon Squeezy webhook secret', () => {
  const env = baseEnv();
  delete env.WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET;

  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_CONFIG_MISSING'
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

test('live activation requires positive Lemon Squeezy store id', () => {
  const env = baseEnv();
  env.WITNESS_LEMONSQUEEZY_STORE_ID = '0';

  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_CONFIG_INVALID'
  );
});

test('live activation requires configured Lemon Squeezy variants', () => {
  const env = baseEnv();
  delete env.WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID;

  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_CONFIG_MISSING'
  );
});

test('live activation requires Enterprise Protection Engine variant', () => {
  const env = baseEnv();
  delete env.WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID;

  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_CONFIG_MISSING'
  );
});

test('live activation does not require legacy provider credentials', () => {
  const env = baseEnv();
  env.WITNESS_STRIPE_SECRET_KEY = '';
  env.WITNESS_STRIPE_WEBHOOK_SECRET = '';
  env.WITNESS_PAYMOB_SECRET_KEY = '';
  env.WITNESS_PAYMOB_HMAC_SECRET = '';
  env.WITNESS_PAYMOB_INTEGRATION_ID = '';
  env.WITNESS_PAYMOB_API_BASE_URL = '';

  const config = loadLiveBillingConfig({env});
  assert.equal(config.providers['lemon-squeezy'].configured, true);
  assert.deepEqual(Object.keys(config.providers), ['lemon-squeezy']);
});
