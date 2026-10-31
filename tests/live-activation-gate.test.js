import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  LIVE_BILLING_CONFIRMATION,
  assertNoLiveSecretsReturned,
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
    WITNESS_EMAIL_PROVIDER: 'resend',
    WITNESS_RESEND_API_KEY: 'placeholder',
    WITNESS_LICENSE_EMAIL_FROM: 'WITNESS Engine <licensing@witness-engine.com>',
    WITNESS_AUTHORITY_DATABASE_URL: 'postgres://user:pass@example.invalid/witness',
    WITNESS_AUTHORITY_KEY_FILE: 'C:\\secure\\witness-authority-key.pem',
    WITNESS_AUTHORITY_KEY_ID: 'authority-live-1'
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
  assert.equal(summary.requiredEnvironment.includes('WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID'), false);
  assert.deepEqual(summary.optionalEnvironment, ['WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID', 'WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID']);
  assert.equal(summary.providers['lemon-squeezy'].emailProvider, 'resend');
  assert.equal(summary.providers['lemon-squeezy'].resendApiKeyConfigured, true);

  const rendered = JSON.stringify(summary);
  assert.equal(rendered.includes('lemon_webhook_secret_example'), false);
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

test('live activation does not need the Enterprise variants, which are not on sale, and validates them when set', () => {
  const env = baseEnv();
  delete env.WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID;
  delete env.WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID;

  const config = loadLiveBillingConfig({env});
  assert.equal(config.providers['lemon-squeezy'].enterpriseVariantId, null);
  assert.equal(config.providers['lemon-squeezy'].enterpriseProtectionVariantId, null);
  assert.equal(config.secretValues.lemonSqueezyEnterpriseVariantId, null);
  assert.equal(config.secretValues.lemonSqueezyEnterpriseProtectionVariantId, null);

  for (const value of ['0', 'abc', '12.5']) {
    assert.throws(
      () => loadLiveBillingConfig({env: {...baseEnv(), WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID: value}}),
      (error) => error.code === 'LIVE_CONFIG_INVALID'
    );
  }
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

function ed25519Pem() {
  return crypto.generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8', format:'pem'});
}

test('live activation takes the Authority signing key from WITNESS_AUTHORITY_KEY_PEM and keeps it out of the summary', () => {
  const keyPem = ed25519Pem();
  const env = baseEnv();
  delete env.WITNESS_AUTHORITY_KEY_FILE;
  env.WITNESS_AUTHORITY_KEY_PEM = keyPem;

  const config = loadLiveBillingConfig({env});
  assert.equal(config.authority.keySource, 'environment');
  assert.equal(config.secretValues.authorityKeyPem, keyPem.trim());
  assert.equal(config.secretValues.authorityKeyFile, null);

  const summary = assertNoLiveSecretsReturned(createSafeLiveActivationSummary(config));
  assert.equal(summary.authority.keySource, 'environment');
  assert.deepEqual(summary.exactlyOneOfEnvironment, ['WITNESS_AUTHORITY_KEY_PEM', 'WITNESS_AUTHORITY_KEY_FILE']);
  assert.equal(summary.requiredEnvironment.includes('WITNESS_AUTHORITY_KEY_FILE'), false);
  assert.equal(JSON.stringify(summary).includes('PRIVATE KEY'), false);

  const fileConfig = loadLiveBillingConfig({env:baseEnv()});
  assert.equal(fileConfig.authority.keySource, 'file');
  assert.equal(fileConfig.secretValues.authorityKeyFile, 'C:\\secure\\witness-authority-key.pem');
  assert.equal(fileConfig.secretValues.authorityKeyPem, null);
});

test('live activation refuses both Authority key sources, or neither, and names the variables, never the key', () => {
  const keyPem = ed25519Pem();
  assert.throws(
    () => loadLiveBillingConfig({env:{...baseEnv(), WITNESS_AUTHORITY_KEY_PEM:keyPem}}),
    (error) => {
      assert.equal(error.code, 'LIVE_CONFIG_KEY_SOURCE_AMBIGUOUS');
      assert.deepEqual(error.details, {name:'WITNESS_AUTHORITY_KEY_PEM or WITNESS_AUTHORITY_KEY_FILE'});
      assert.equal(error.message.includes('PRIVATE KEY'), false);
      return true;
    }
  );

  const env = baseEnv();
  delete env.WITNESS_AUTHORITY_KEY_FILE;
  assert.throws(
    () => loadLiveBillingConfig({env}),
    (error) => error.code === 'LIVE_CONFIG_MISSING' && error.details.name === 'WITNESS_AUTHORITY_KEY_PEM or WITNESS_AUTHORITY_KEY_FILE'
  );

  assert.throws(
    () => assertNoLiveSecretsReturned({authority:{key:keyPem}}),
    /must never contain provider secret values/
  );
});
