import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';
import { PRODUCTION_LICENSE_PUBLIC_KEYS } from '@/lib/witness/trust-roots.js';

export const LIVE_BILLING_MODE = 'live';
export const LIVE_BILLING_CONFIRMATION = 'ENABLE_LIVE_BILLING';
export const LEMON_SQUEEZY_PROVIDER = 'lemon-squeezy';

// Rehearsal runs the whole purchase on Lemon Squeezy test mode: test card, test webhook, test subscription. Its licences
// are signed with an Authority key whose id starts with "rehearsal-"; no production trust root holds such a key, so no
// customer CLI accepts them.
export const REHEARSAL_BILLING_MODE = 'rehearsal';
export const REHEARSAL_BILLING_CONFIRMATION = 'ENABLE_TEST_MODE_REHEARSAL';
export const REHEARSAL_AUTHORITY_KEY_PREFIX = 'rehearsal-';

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
  'WITNESS_AUTHORITY_KEY_ID'
]);

// The Authority signing key: exactly one of these. The PEM text in a secret environment variable (Vercel), or the path
// of a file only the runtime can read (a host with a private filesystem).
const AUTHORITY_KEY_ENV = Object.freeze([
  'WITNESS_AUTHORITY_KEY_PEM',
  'WITNESS_AUTHORITY_KEY_FILE'
]);

const REQUIRED_REHEARSAL_ENV = Object.freeze(REQUIRED_LIVE_ENV.map((name) =>
  name === 'WITNESS_LIVE_ACTIVATION_CONFIRM' ? 'WITNESS_REHEARSAL_CONFIRM' : name
));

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

function assertConfirmation(value, expected = LIVE_BILLING_CONFIRMATION) {
  if (value !== expected) {
    fail(
      'LIVE_ACTIVATION_CONFIRMATION_REQUIRED',
      expected === LIVE_BILLING_CONFIRMATION
        ? 'Live billing activation requires the exact explicit confirmation token.'
        : 'A test-mode rehearsal requires the exact explicit confirmation token.',
      {requiredValue: expected}
    );
  }
}

function present(env, name) {
  const value = env?.[name];
  return typeof value === 'string' && value.trim() !== '';
}

// Names the variables in a refusal, never their values. The PEM is parsed when the Authority runtime starts.
function authorityKeySource(env) {
  const pem = present(env, 'WITNESS_AUTHORITY_KEY_PEM');
  const file = present(env, 'WITNESS_AUTHORITY_KEY_FILE');
  if (pem && file) {
    fail('LIVE_CONFIG_KEY_SOURCE_AMBIGUOUS', 'Set WITNESS_AUTHORITY_KEY_PEM or WITNESS_AUTHORITY_KEY_FILE, not both.', {name: AUTHORITY_KEY_ENV.join(' or ')});
  }
  if (!pem && !file) {
    fail('LIVE_CONFIG_MISSING', 'Required live billing configuration is missing.', {name: AUTHORITY_KEY_ENV.join(' or ')});
  }
  return pem
    ? {source: 'environment', keyPem: env.WITNESS_AUTHORITY_KEY_PEM.trim(), keyFile: null}
    : {source: 'file', keyPem: null, keyFile: env.WITNESS_AUTHORITY_KEY_FILE.trim()};
}

// A rehearsal key must never sign a live sale, and a production key must never sign a rehearsal licence.
export function assertAuthorityKeyForBillingMode(keyId, mode, {productionKeys = PRODUCTION_LICENSE_PUBLIC_KEYS} = {}) {
  const rehearsalKey = typeof keyId === 'string' && keyId.startsWith(REHEARSAL_AUTHORITY_KEY_PREFIX);
  if (mode === REHEARSAL_BILLING_MODE) {
    if (!rehearsalKey) {
      fail('LIVE_CONFIG_KEY_MODE_MISMATCH', 'A test-mode rehearsal signs licences with an Authority key whose id starts with "' + REHEARSAL_AUTHORITY_KEY_PREFIX + '".', {name: 'WITNESS_AUTHORITY_KEY_ID'});
    }
    if (Object.hasOwn(productionKeys, keyId)) {
      fail('LIVE_CONFIG_KEY_MODE_MISMATCH', 'A rehearsal Authority key id must not be a production trust root.', {name: 'WITNESS_AUTHORITY_KEY_ID'});
    }
    return keyId;
  }
  if (rehearsalKey) {
    fail('LIVE_CONFIG_KEY_MODE_MISMATCH', 'Live billing cannot sign with a rehearsal Authority key; set WITNESS_BILLING_MODE=rehearsal to rehearse.', {name: 'WITNESS_AUTHORITY_KEY_ID'});
  }
  return keyId;
}

// allowRehearsal is for the webhook runtime and the owner console; the live preflight commands keep the default.
export function loadLiveBillingConfig({env = process.env, allowRehearsal = false} = {}) {
  // Development mode accepts untrusted license keys; it must never run beside live billing.
  if (env?.WITNESS_UNLICENSED_DEV === '1') {
    fail('LIVE_CONFIG_DEV_MODE_FORBIDDEN', 'Live billing cannot start while WITNESS_UNLICENSED_DEV=1 is set.');
  }
  const mode = required(env, 'WITNESS_BILLING_MODE');
  const rehearsal = allowRehearsal && mode === REHEARSAL_BILLING_MODE;
  if (mode !== LIVE_BILLING_MODE && !rehearsal) {
    fail('LIVE_CONFIG_MODE_INVALID', allowRehearsal
      ? 'Billing requires WITNESS_BILLING_MODE=live, or WITNESS_BILLING_MODE=rehearsal for a test-mode rehearsal.'
      : 'Live activation requires WITNESS_BILLING_MODE=live.', {
      received: mode
    });
  }

  // Exactly one confirmation: an environment that confirms both live billing and a rehearsal is refused.
  if (rehearsal) {
    if (present(env, 'WITNESS_LIVE_ACTIVATION_CONFIRM')) {
      fail('LIVE_CONFIG_MODE_AMBIGUOUS', 'A test-mode rehearsal must not set WITNESS_LIVE_ACTIVATION_CONFIRM.', {name: 'WITNESS_LIVE_ACTIVATION_CONFIRM'});
    }
    assertConfirmation(required(env, 'WITNESS_REHEARSAL_CONFIRM'), REHEARSAL_BILLING_CONFIRMATION);
  } else {
    if (present(env, 'WITNESS_REHEARSAL_CONFIRM')) {
      fail('LIVE_CONFIG_MODE_AMBIGUOUS', 'Live billing must not set WITNESS_REHEARSAL_CONFIRM.', {name: 'WITNESS_REHEARSAL_CONFIRM'});
    }
    assertConfirmation(required(env, 'WITNESS_LIVE_ACTIVATION_CONFIRM'));
  }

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
  const authorityKey = authorityKeySource(env);
  const authorityKeyId = assertAuthorityKeyForBillingMode(
    required(env, 'WITNESS_AUTHORITY_KEY_ID'),
    rehearsal ? REHEARSAL_BILLING_MODE : LIVE_BILLING_MODE
  );

  return Object.freeze({
    mode: rehearsal ? REHEARSAL_BILLING_MODE : LIVE_BILLING_MODE,
    testMode: rehearsal,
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
      keySource: authorityKey.source,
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
      authorityKeyFile: authorityKey.keyFile,
      authorityKeyPem: authorityKey.keyPem,
      authorityKeyId
    })
  });
}

export function createSafeLiveActivationSummary(config) {
  const testMode = config.testMode === true;
  return Object.freeze({
    mode: config.mode,
    testMode,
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
      keySource: config.authority.keySource,
      keyId: config.authority.keyId
    },
    requiredEnvironment: [...(testMode ? REQUIRED_REHEARSAL_ENV : REQUIRED_LIVE_ENV)],
    exactlyOneOfEnvironment: [...AUTHORITY_KEY_ENV],
    optionalEnvironment: [...OPTIONAL_LIVE_ENV]
  });
}

export function assertNoLiveSecretsReturned(summary) {
  const rendered = JSON.stringify(summary);
  if (rendered.includes('lemonsqueezy_webhook_') || rendered.includes('sklive') || rendered.includes('paymob_hmac_') || rendered.includes('PRIVATE KEY')) {
    throw new Error('Live activation summary must never contain provider secret values.');
  }
  return summary;
}
