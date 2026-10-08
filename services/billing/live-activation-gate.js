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
  'WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID',
  'WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID',
  'WITNESS_CHECKOUT_CHALLENGE_SECRET',
  'WITNESS_LICENSE_DOWNLOAD_SECRET',
  'WITNESS_EMAIL_PROVIDER',
  'WITNESS_RESEND_API_KEY',
  'WITNESS_LICENSE_EMAIL_FROM',
  'WITNESS_AUTHORITY_DATABASE_URL',
  'WITNESS_AUTHORITY_EXPECTED_DB_ROLE',
  'WITNESS_AUTHORITY_KEY_ID',
  'WITNESS_PUBLIC_SITE_URL'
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

function optional(env, name) {
  const value = env?.[name];
  return typeof value === 'string' ? value.trim() : '';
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
  const enterpriseVariantId = assertIntegerText(required(env, 'WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID'), 'WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID');
  const enterpriseProtectionVariantId = assertIntegerText(required(env, 'WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID'), 'WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID');
  const checkoutChallengeSecret = required(env, 'WITNESS_CHECKOUT_CHALLENGE_SECRET');
  const licenseDownloadSecret = required(env, 'WITNESS_LICENSE_DOWNLOAD_SECRET');
  if (Buffer.byteLength(checkoutChallengeSecret, 'utf8') < 32) {
    fail('LIVE_CONFIG_SECRET_WEAK', 'WITNESS_CHECKOUT_CHALLENGE_SECRET must be at least 32 UTF-8 bytes.');
  }
  if (Buffer.byteLength(licenseDownloadSecret, 'utf8') < 32) {
    fail('LIVE_CONFIG_SECRET_WEAK', 'WITNESS_LICENSE_DOWNLOAD_SECRET must be at least 32 UTF-8 bytes.');
  }

  const emailProvider = required(env, 'WITNESS_EMAIL_PROVIDER').toLowerCase();
  if (emailProvider !== 'resend') {
    fail('LIVE_EMAIL_PROVIDER_UNSUPPORTED', 'Only the explicitly configured Resend delivery provider is supported by the live activation gate.', {
      received: emailProvider
    });
  }
  const resendApiKey = required(env, 'WITNESS_RESEND_API_KEY');
  const licenseEmailFrom = required(env, 'WITNESS_LICENSE_EMAIL_FROM');

  const authorityDatabaseUrl = required(env, 'WITNESS_AUTHORITY_DATABASE_URL');
  const authorityExpectedDbRole = required(env, 'WITNESS_AUTHORITY_EXPECTED_DB_ROLE');
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(authorityExpectedDbRole)) {
    fail('LIVE_CONFIG_INVALID', 'WITNESS_AUTHORITY_EXPECTED_DB_ROLE must be a lowercase PostgreSQL role identifier.');
  }
  const authorityKeyFile = optional(env, 'WITNESS_AUTHORITY_KEY_FILE');
  const authorityPrivateKey = optional(env, 'WITNESS_AUTHORITY_PRIVATE_KEY');
  if (!authorityKeyFile && !authorityPrivateKey) {
    fail('LIVE_CONFIG_MISSING', 'Authority signing configuration is missing.', {
      names: ['WITNESS_AUTHORITY_KEY_FILE', 'WITNESS_AUTHORITY_PRIVATE_KEY']
    });
  }
  const authorityKeyId = required(env, 'WITNESS_AUTHORITY_KEY_ID');
  let publicSiteUrl;
  try {
    publicSiteUrl = new URL(required(env, 'WITNESS_PUBLIC_SITE_URL'));
  } catch {
    fail('LIVE_PUBLIC_SITE_URL_INVALID', 'WITNESS_PUBLIC_SITE_URL must be a valid URL.');
  }
  if (publicSiteUrl.protocol !== 'https:') {
    fail('LIVE_PUBLIC_SITE_URL_INSECURE', 'WITNESS_PUBLIC_SITE_URL must use HTTPS.');
  }
  if (publicSiteUrl.search || publicSiteUrl.hash || (publicSiteUrl.pathname !== '/' && publicSiteUrl.pathname !== '')) {
    fail('LIVE_PUBLIC_SITE_URL_INVALID', 'WITNESS_PUBLIC_SITE_URL must be an HTTPS site origin without a path, query or fragment.');
  }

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
      expectedDbRole: authorityExpectedDbRole,
      keyFileConfigured: Boolean(authorityKeyFile),
      privateKeyConfigured: Boolean(authorityPrivateKey),
      keyId: authorityKeyId
    }),
    publicSiteUrl: publicSiteUrl.toString().replace(/\/$/, ''),
    secretValues: Object.freeze({
      lemonSqueezyWebhookSecret: webhookSecret,
      lemonSqueezyApiKey: apiKey,
      lemonSqueezyStoreId: String(storeId),
      lemonSqueezyProVariantId: String(proVariantId),
      lemonSqueezyEnterpriseVariantId: String(enterpriseVariantId),
      lemonSqueezyEnterpriseProtectionVariantId: String(enterpriseProtectionVariantId),
      checkoutChallengeSecret,
      licenseDownloadSecret,
      emailProvider,
      resendApiKey,
      licenseEmailFrom,
      authorityDatabaseUrl,
      authorityExpectedDbRole,
      authorityKeyFile,
      authorityPrivateKey,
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
      expectedDbRole: config.authority.expectedDbRole,
      keyFileConfigured: config.authority.keyFileConfigured,
      privateKeyConfigured: config.authority.privateKeyConfigured,
      keyId: config.authority.keyId
    },
    publicSiteUrl: config.publicSiteUrl,
    requiredEnvironment: [...REQUIRED_LIVE_ENV]
  });
}

export function assertNoLiveSecretsReturned(summary) {
  const rendered = JSON.stringify(summary);
  if (rendered.includes('lemonsqueezy_webhook_') || rendered.includes('sklive') || rendered.includes('paymob_hmac_')) {
    throw new Error('Live activation summary must never contain provider secret values.');
  }
  return summary;
}
