import { LicenseAuthorityError } from '../../src/license-authority.js';

export const LIVE_BILLING_MODE = 'live';
export const LIVE_BILLING_CONFIRMATION = 'ENABLE_LIVE_BILLING';
export const LEMON_SQUEEZY_PROVIDER = 'lemon-squeezy';

const REQUIRED_LIVE_ENV = Object.freeze([
  'WITNESS_BILLING_MODE',
  'WITNESS_LIVE_ACTIVATION_CONFIRM',
  'WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET',
  'WITNESS_LEMONSQUEEZY_API_KEY',
  'WITNESS_LEMONSQUEEZY_STORE_ID',
  'WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID',
  'WITNESS_EMAIL_PROVIDER',
  'WITNESS_RESEND_API_KEY',
  'WITNESS_LICENSE_EMAIL_FROM',
  'WITNESS_AUTHORITY_DATABASE_URL',
  'WITNESS_AUTHORITY_KEY_FILE',
  'WITNESS_AUTHORITY_KEY_ID'
]);

// Enterprise Shield and its Protection Engine bundle are not on sale (commercial-config availability), so live billing
// does not need their variants. When set they must be valid; a purchase that needs a missing one is refused.
const OPTIONAL_LIVE_ENV = Object.freeze([
  'WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID',
  'WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID'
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

function optionalIntegerText(env, name) {
  const value = env?.[name];
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return null;
  if (typeof value !== 'string') fail('LIVE_CONFIG_INVALID', name + ' must be a positive integer.');
  return assertIntegerText(value.trim(), name);
}

function assertIntegerText(value, name) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) {
    fail('LIVE_CONFIG_INVALID', name + ' must be a positive integer.');
  }
  return Number(value);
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
  // Development mode accepts untrusted license keys; it must never run beside live billing.
  if (env?.WITNESS_UNLICENSED_DEV === '1') {
    fail('LIVE_CONFIG_DEV_MODE_FORBIDDEN', 'Live billing cannot start while WITNESS_UNLICENSED_DEV=1 is set.');
  }
  const mode = required(env, 'WITNESS_BILLING_MODE');
  if (mode !== LIVE_BILLING_MODE) {
    fail('LIVE_CONFIG_MODE_INVALID', 'Live activation requires WITNESS_BILLING_MODE=live.', {
      received: mode
    });
  }

  assertConfirmation(required(env, 'WITNESS_LIVE_ACTIVATION_CONFIRM'));


  const webhookSecret = required(env, 'WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET');
  const apiKey = required(env, 'WITNESS_LEMONSQUEEZY_API_KEY');
  const storeId = assertIntegerText(required(env, 'WITNESS_LEMONSQUEEZY_STORE_ID'), 'WITNESS_LEMONSQUEEZY_STORE_ID');
  const proVariantId = assertIntegerText(required(env, 'WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID'), 'WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID');
  const enterpriseVariantId = optionalIntegerText(env, 'WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID');
  const enterpriseProtectionVariantId = optionalIntegerText(env, 'WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID');
  const emailProvider = required(env, 'WITNESS_EMAIL_PROVIDER').toLowerCase();
  if (emailProvider !== 'resend') {
    fail('LIVE_EMAIL_PROVIDER_UNSUPPORTED', 'Only the explicitly configured Resend delivery provider is supported by the live activation gate.', {
      received: emailProvider
    });
  }
  const resendApiKey = required(env, 'WITNESS_RESEND_API_KEY');
  const licenseEmailFrom = required(env, 'WITNESS_LICENSE_EMAIL_FROM');

  const authorityDatabaseUrl = required(env, 'WITNESS_AUTHORITY_DATABASE_URL');
  const authorityKeyFile = required(env, 'WITNESS_AUTHORITY_KEY_FILE');
  const authorityKeyId = required(env, 'WITNESS_AUTHORITY_KEY_ID');

  return Object.freeze({
    mode: LIVE_BILLING_MODE,
    confirmation: 'accepted',
    providers: Object.freeze({
      [LEMON_SQUEEZY_PROVIDER]: Object.freeze({
        configured: true,
        webhookSecretConfigured: Boolean(webhookSecret),
        apiKeyConfigured: Boolean(apiKey),
        storeId,
        proVariantId,
        enterpriseVariantId,
        enterpriseProtectionVariantId,
        emailProvider,
        resendApiKeyConfigured: Boolean(resendApiKey),
        licenseEmailFrom
      })
    }),
    authority: Object.freeze({
      databaseConfigured: Boolean(authorityDatabaseUrl),
      keyFileConfigured: Boolean(authorityKeyFile),
      keyId: authorityKeyId
    }),
    secretValues: Object.freeze({
      lemonSqueezyWebhookSecret: webhookSecret,
      lemonSqueezyApiKey: apiKey,
      lemonSqueezyStoreId: String(storeId),
      lemonSqueezyProVariantId: String(proVariantId),
      lemonSqueezyEnterpriseVariantId: enterpriseVariantId === null ? null : String(enterpriseVariantId),
      lemonSqueezyEnterpriseProtectionVariantId: enterpriseProtectionVariantId === null ? null : String(enterpriseProtectionVariantId),
      emailProvider,
      resendApiKey,
      licenseEmailFrom,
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
      [LEMON_SQUEEZY_PROVIDER]: {
        configured: config.providers[LEMON_SQUEEZY_PROVIDER].configured,
        webhookSecretConfigured: config.providers[LEMON_SQUEEZY_PROVIDER].webhookSecretConfigured,
        apiKeyConfigured: config.providers[LEMON_SQUEEZY_PROVIDER].apiKeyConfigured,
        storeId: config.providers[LEMON_SQUEEZY_PROVIDER].storeId,
        proVariantId: config.providers[LEMON_SQUEEZY_PROVIDER].proVariantId,
        enterpriseVariantId: config.providers[LEMON_SQUEEZY_PROVIDER].enterpriseVariantId,
        enterpriseProtectionVariantId: config.providers[LEMON_SQUEEZY_PROVIDER].enterpriseProtectionVariantId,
        emailProvider: config.providers[LEMON_SQUEEZY_PROVIDER].emailProvider,
        resendApiKeyConfigured: config.providers[LEMON_SQUEEZY_PROVIDER].resendApiKeyConfigured,
        licenseEmailFrom: config.providers[LEMON_SQUEEZY_PROVIDER].licenseEmailFrom
      }
    },
    authority: {
      databaseConfigured: config.authority.databaseConfigured,
      keyFileConfigured: config.authority.keyFileConfigured,
      keyId: config.authority.keyId
    },
    requiredEnvironment: [...REQUIRED_LIVE_ENV],
    optionalEnvironment: [...OPTIONAL_LIVE_ENV]
  });
}

export function assertNoLiveSecretsReturned(summary) {
  const rendered = JSON.stringify(summary);
  if (rendered.includes('lemonsqueezy_webhook_') || rendered.includes('sklive') || rendered.includes('paymob_hmac_')) {
    throw new Error('Live activation summary must never contain provider secret values.');
  }
  return summary;
}
