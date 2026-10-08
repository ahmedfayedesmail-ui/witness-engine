import { LicenseAuthorityError } from '../../src/license-authority.js';
import { loadGitHubAppConfig } from './github-app-private-repository.js';

export const PRIVATE_CHECKOUT_MODE = 'enabled';
export const PRIVATE_CHECKOUT_CONFIRMATION = 'ENABLE_PRIVATE_CHECKOUT';

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function required(env, name) {
  const value = env?.[name];
  if (typeof value !== 'string' || !value.trim()) {
    fail('PRIVATE_CHECKOUT_CONFIG_MISSING', 'Private checkout configuration is incomplete.', {name});
  }
  return value.trim();
}

function optional(env, name) {
  const value = env?.[name];
  return typeof value === 'string' ? value.trim() : '';
}

function assertRole(env) {
  const role = required(env, 'WITNESS_AUTHORITY_EXPECTED_DB_ROLE');
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) {
    fail('PRIVATE_CHECKOUT_CONFIG_INVALID', 'Authority expected database role is invalid.');
  }
  return role;
}

function assertHttpsOrigin(value) {
  let parsed;
  try {
    parsed = new URL(required(value, 'WITNESS_PUBLIC_SITE_URL'));
  } catch {
    fail('PRIVATE_CHECKOUT_CONFIG_INVALID', 'WITNESS_PUBLIC_SITE_URL must be a valid HTTPS URL.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash ||
      (parsed.pathname !== '/' && parsed.pathname !== '')) {
    fail('PRIVATE_CHECKOUT_CONFIG_INVALID', 'WITNESS_PUBLIC_SITE_URL must be a clean HTTPS origin.');
  }
  return parsed.toString().replace(/\/$/, '');
}

export async function loadPrivateCheckoutConfig({env = process.env} = {}) {
  const mode = optional(env, 'WITNESS_PRIVATE_CHECKOUT_MODE');
  if (mode !== PRIVATE_CHECKOUT_MODE) {
    fail('PRIVATE_CHECKOUT_DISABLED', 'Private repository checkout is disabled until its explicit release gate is enabled.', {
      received: mode || null
    });
  }

  const confirmation = optional(env, 'WITNESS_PRIVATE_CHECKOUT_CONFIRM');
  if (confirmation !== PRIVATE_CHECKOUT_CONFIRMATION) {
    fail('PRIVATE_CHECKOUT_DISABLED', 'Private repository checkout requires the exact explicit enablement confirmation.');
  }

  const databaseUrl = required(env, 'WITNESS_AUTHORITY_DATABASE_URL');
  const expectedDbRole = assertRole(env);
  const keyFile = optional(env, 'WITNESS_AUTHORITY_KEY_FILE');
  const keyPem = optional(env, 'WITNESS_AUTHORITY_PRIVATE_KEY');
  const keyId = required(env, 'WITNESS_AUTHORITY_KEY_ID');
  if (!keyFile && !keyPem) {
    fail('PRIVATE_CHECKOUT_CONFIG_MISSING', 'Authority signing configuration is missing.', {
      names: ['WITNESS_AUTHORITY_KEY_FILE', 'WITNESS_AUTHORITY_PRIVATE_KEY']
    });
  }

  const checkoutChallengeSecret = required(env, 'WITNESS_CHECKOUT_CHALLENGE_SECRET');
  if (Buffer.byteLength(checkoutChallengeSecret, 'utf8') < 32) {
    fail('PRIVATE_CHECKOUT_CONFIG_INVALID', 'WITNESS_CHECKOUT_CHALLENGE_SECRET must be at least 32 UTF-8 bytes.');
  }

  const publicSiteUrl = assertHttpsOrigin(env?.WITNESS_PUBLIC_SITE_URL);
  const github = await loadGitHubAppConfig({env});

  return Object.freeze({
    enabled: true,
    publicSiteUrl,
    checkoutChallengeSecret,
    authority: Object.freeze({
      databaseUrl,
      expectedDbRole,
      keyFile,
      keyPem,
      keyId
    }),
    github
  });
}
