import { LicenseAuthorityError } from '../../src/license-authority.js';

export const LIVE_BILLING_MODE = 'live';
export const LIVE_BILLING_CONFIRMATION = 'ENABLE_LIVE_BILLING';
export const STRIPE_LIVE_SECRET_PREFIX = 'sk_live_';
export const STRIPE_WEBHOOK_SECRET_PREFIX = 'whsec_';
export const PAYMOB_PRODUCTION_BASE_URL = 'https://accept.paymob.com';

const REQUIRED_LIVE_ENV = Object.freeze([
  'WITNESS_BILLING_MODE',
  'WITNESS_LIVE_ACTIVATION_CONFIRM',
  'WITNESS_STRIPE_SECRET_KEY',
  'WITNESS_STRIPE_WEBHOOK_SECRET',
  'WITNESS_PAYMOB_SECRET_KEY',
  'WITNESS_PAYMOB_HMAC_SECRET',
  'WITNESS_PAYMOB_INTEGRATION_ID',
  'WITNESS_AUTHORITY_DATABASE_URL',
  'WITNESS_AUTHORITY_KEY_FILE',
  'WITNESS_AUTHORITY_KEY_ID'
]);

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function required(env, name) {
  const value = env?.[name];
  if (typeof value !== 'string' || !value.trim()) {
    fail('LIVE_CONFIG_MISSING', 'Required live billing configuration is missing.', {name});
  }
  return value.trim();
}

function assertIntegerText(value, name) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) {
    fail('LIVE_CONFIG_INVALID', name + ' must be a positive integer.');
  }
  return Number(value);
}

function assertHttpsOrigin(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail('LIVE_CONFIG_INVALID', name + ' must be a valid HTTPS URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    fail('LIVE_CONFIG_INVALID', name + ' must be an HTTPS URL without credentials/query/hash.');
  }
  return url.origin;
}

function assertStripeLiveSecrets(secretKey, webhookSecret) {
  if (!(secretKey.startsWith(STRIPE_LIVE_SECRET_PREFIX) || secretKey.startsWith('rk_live_'))) {
    fail('LIVE_STRIPE_KEY_INVALID', 'Stripe live activation requires a live-mode secret key.', {
      variable: 'WITNESS_STRIPE_SECRET_KEY',
      expectedPrefix: 'sk_live_ or rk_live_'
    });
  }
  if (!webhookSecret.startsWith(STRIPE_WEBHOOK_SECRET_PREFIX)) {
    fail('LIVE_STRIPE_WEBHOOK_SECRET_INVALID', 'Stripe webhook signing secret has an invalid shape.', {
      variable: 'WITNESS_STRIPE_WEBHOOK_SECRET',
      expectedPrefix: STRIPE_WEBHOOK_SECRET_PREFIX
    });
  }
}

function assertConfirmation(value) {
  if (value !== LIVE_BILLING_CONFIRMATION) {
    fail(
      'LIVE_ACTIVATION_CONFIRMATION_REQUIRED',
      'Live billing activation requires the exact explicit confirmation token.',
      {requiredValue: LIVE_BILLING_CONFIRMATION}
    );
  }
}

export function loadLiveBillingConfig({env = process.env} = {}) {
  const mode = required(env, 'WITNESS_BILLING_MODE');
  if (mode !== LIVE_BILLING_MODE) {
    fail('LIVE_CONFIG_MODE_INVALID', 'Live activation requires WITNESS_BILLING_MODE=live.', {
      received: mode
    });
  }

  assertConfirmation(required(env, 'WITNESS_LIVE_ACTIVATION_CONFIRM'));

  const stripeSecretKey = required(env, 'WITNESS_STRIPE_SECRET_KEY');
  const stripeWebhookSecret = required(env, 'WITNESS_STRIPE_WEBHOOK_SECRET');
  assertStripeLiveSecrets(stripeSecretKey, stripeWebhookSecret);

  const paymobSecretKey = required(env, 'WITNESS_PAYMOB_SECRET_KEY');
  if (!paymobSecretKey.toLowerCase().startsWith('sklive')) {
    fail('LIVE_PAYMOB_KEY_INVALID', 'Paymob live activation requires a Live-mode secret key.', {
      variable: 'WITNESS_PAYMOB_SECRET_KEY',
      expectedPrefix: 'sklive'
    });
  }
  const paymobHmacSecret = required(env, 'WITNESS_PAYMOB_HMAC_SECRET');
  const paymobIntegrationId = assertIntegerText(required(env, 'WITNESS_PAYMOB_INTEGRATION_ID'), 'WITNESS_PAYMOB_INTEGRATION_ID');
  const paymobBaseUrl = assertHttpsOrigin(
    env.WITNESS_PAYMOB_API_BASE_URL || PAYMOB_PRODUCTION_BASE_URL,
    'WITNESS_PAYMOB_API_BASE_URL'
  );
  if (paymobBaseUrl !== PAYMOB_PRODUCTION_BASE_URL) {
    fail('LIVE_PAYMOB_ENDPOINT_INVALID', 'Live activation is pinned to the Paymob production API origin.', {
      expectedOrigin: PAYMOB_PRODUCTION_BASE_URL,
      receivedOrigin: paymobBaseUrl
    });
  }

  const authorityDatabaseUrl = required(env, 'WITNESS_AUTHORITY_DATABASE_URL');
  const authorityKeyFile = required(env, 'WITNESS_AUTHORITY_KEY_FILE');
  const authorityKeyId = required(env, 'WITNESS_AUTHORITY_KEY_ID');

  return Object.freeze({
    mode: LIVE_BILLING_MODE,
    confirmation: 'accepted',
    providers: Object.freeze({
      stripe: Object.freeze({
        configured: true,
        secretKeyMode: 'live',
        webhookSecretConfigured: true,
        apiBaseUrl: 'https://api.stripe.com'
      }),
      paymob: Object.freeze({
        configured: true,
        secretKeyConfigured: Boolean(paymobSecretKey),
        hmacSecretConfigured: Boolean(paymobHmacSecret),
        integrationId: paymobIntegrationId,
        apiBaseUrl: paymobBaseUrl
      })
    }),
    authority: Object.freeze({
      databaseConfigured: Boolean(authorityDatabaseUrl),
      keyFileConfigured: Boolean(authorityKeyFile),
      keyId: authorityKeyId
    }),
    secretValues: Object.freeze({
      stripeSecretKey,
      stripeWebhookSecret,
      paymobSecretKey,
      paymobHmacSecret,
      authorityDatabaseUrl,
      authorityKeyFile,
      authorityKeyId
    })
  });
}

export function createSafeLiveActivationSummary(config) {
  return Object.freeze({
    mode: config.mode,
    activationConfirmed: config.confirmation === 'accepted',
    providers: {
      stripe: {
        configured: config.providers.stripe.configured,
        secretKeyMode: config.providers.stripe.secretKeyMode,
        webhookSecretConfigured: config.providers.stripe.webhookSecretConfigured,
        apiBaseUrl: config.providers.stripe.apiBaseUrl
      },
      paymob: {
        configured: config.providers.paymob.configured,
        secretKeyConfigured: config.providers.paymob.secretKeyConfigured,
        hmacSecretConfigured: config.providers.paymob.hmacSecretConfigured,
        integrationId: config.providers.paymob.integrationId,
        apiBaseUrl: config.providers.paymob.apiBaseUrl
      }
    },
    authority: {
      databaseConfigured: config.authority.databaseConfigured,
      keyFileConfigured: config.authority.keyFileConfigured,
      keyId: config.authority.keyId
    },
    requiredEnvironment: [...REQUIRED_LIVE_ENV]
  });
}

export function assertNoLiveSecretsReturned(summary) {
  const rendered = JSON.stringify(summary);
  if (rendered.includes('sk_live_') || rendered.includes('whsec_')) {
    throw new Error('Live activation summary must never contain provider secret values.');
  }
  return summary;
}
