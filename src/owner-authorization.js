import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { createLicenseSigningBytes, WitnessLicenseError } from './license.js';

export const OWNER_AUTH_SCHEMA = 'witness-owner-authorization.v1';
export const OWNER_AUTH_AUDIENCE = 'witness-authority';
export const OWNER_AUTH_EXIT_CODE = 14;
export const DEFAULT_OWNER_AUTH_TTL_SECONDS = 15 * 60;
export const MAX_OWNER_AUTH_TTL_SECONDS = DEFAULT_OWNER_AUTH_TTL_SECONDS;
export const OWNER_AUTH_SCOPES = Object.freeze([
  'license:issue',
  'manual-override',
  'perpetual-license',
  // Reads the owner console (src/owner-console.js). A read grant carries this scope alone.
  'owner:read',
  // Creates a checkout link in the owner console. A checkout grant carries this scope alone.
  'checkout:create',
  // Retries a failed license email in the owner console. A delivery grant carries this scope alone.
  'license:deliver'
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stringClaim(value, name, max = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new WitnessLicenseError('OWNER_AUTH_SCHEMA_INVALID', 'Owner authorization ' + name + ' must be a non-empty bounded string.');
  }
  return value;
}

export function createOwnerAuthorizationSigningBytes(envelope) {
  if (envelope?.schema !== OWNER_AUTH_SCHEMA) {
    throw new WitnessLicenseError('OWNER_AUTH_SCHEMA_UNSUPPORTED', 'Unsupported owner authorization schema.');
  }
  return createLicenseSigningBytes(envelope);
}

export function validateOwnerAuthorization(envelope) {
  if (!isPlainObject(envelope)) {
    throw new WitnessLicenseError('OWNER_AUTH_SCHEMA_INVALID', 'Owner authorization must be a JSON object.');
  }
  if (envelope.schema !== OWNER_AUTH_SCHEMA) {
    throw new WitnessLicenseError('OWNER_AUTH_SCHEMA_UNSUPPORTED', 'Unsupported owner authorization schema: ' + String(envelope.schema));
  }
  stringClaim(envelope.kid, 'kid', 128);
  if (typeof envelope.signature !== 'string' || !/^[A-Za-z0-9_-]+$/.test(envelope.signature)) {
    throw new WitnessLicenseError('OWNER_AUTH_SIGNATURE_INVALID', 'Owner authorization signature must be base64url text.');
  }
  if (Buffer.from(envelope.signature, 'base64url').length !== 64) {
    throw new WitnessLicenseError('OWNER_AUTH_SIGNATURE_INVALID', 'Owner authorization Ed25519 signature must be exactly 64 bytes.');
  }

  const payload = envelope.payload;
  if (!isPlainObject(payload)) {
    throw new WitnessLicenseError('OWNER_AUTH_SCHEMA_INVALID', 'Owner authorization payload must be an object.');
  }
  for (const field of ['grantId', 'subject', 'audience', 'issuedAt', 'expiresAt', 'scopes', 'nonce']) {
    if (!(field in payload)) throw new WitnessLicenseError('OWNER_AUTH_SCHEMA_INVALID', 'Owner authorization is missing "' + field + '".');
  }

  stringClaim(payload.grantId, 'grantId');
  stringClaim(payload.subject, 'subject');
  if (payload.audience !== OWNER_AUTH_AUDIENCE) {
    throw new WitnessLicenseError('OWNER_AUTH_AUDIENCE_INVALID', 'Owner authorization audience is not witness-authority.');
  }

  const issuedAt = Date.parse(payload.issuedAt);
  const expiresAt = Date.parse(payload.expiresAt);
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || issuedAt > expiresAt) {
    throw new WitnessLicenseError('OWNER_AUTH_WINDOW_INVALID', 'Owner authorization validity window is invalid.');
  }
  const ttlSeconds = (expiresAt - issuedAt) / 1000;
  if (ttlSeconds > MAX_OWNER_AUTH_TTL_SECONDS) {
    throw new WitnessLicenseError(
      'OWNER_AUTH_TTL_EXCEEDED',
      'Owner authorization validity window must not exceed ' + MAX_OWNER_AUTH_TTL_SECONDS + ' seconds.'
    );
  }

  if (!Array.isArray(payload.scopes) || payload.scopes.length < 1 ||
      payload.scopes.some((scope) => !OWNER_AUTH_SCOPES.includes(scope))) {
    throw new WitnessLicenseError('OWNER_AUTH_SCOPE_INVALID', 'Owner authorization contains unsupported scopes.');
  }
  if (new Set(payload.scopes).size !== payload.scopes.length) {
    throw new WitnessLicenseError('OWNER_AUTH_SCOPE_INVALID', 'Owner authorization scopes must not contain duplicates.');
  }

  stringClaim(payload.nonce, 'nonce');
  return {
    schema: OWNER_AUTH_SCHEMA,
    kid: envelope.kid,
    signature: envelope.signature,
    payload: {
      ...payload,
      issuedAt: new Date(issuedAt).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
      scopes: [...payload.scopes]
    }
  };
}

function resolvePublicKeys(publicKeys, kid) {
  if (typeof publicKeys === 'string') {
    try {
      const key = crypto.createPublicKey(publicKeys);
      if (key.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
      return key;
    } catch (error) {
      throw new WitnessLicenseError('OWNER_AUTH_PUBLIC_KEY_INVALID', 'Owner public key is not a valid Ed25519 key.', {cause:String(error?.message||error).slice(0,200)});
    }
  }
  if (!isPlainObject(publicKeys)) {
    throw new WitnessLicenseError('OWNER_AUTH_PUBLIC_KEY_UNAVAILABLE', 'No owner authorization public key set is configured.');
  }
  const candidate = publicKeys[kid];
  if (!candidate) {
    throw new WitnessLicenseError('OWNER_AUTH_KEY_ID_UNKNOWN', 'No owner public key is configured for key id "' + kid + '".');
  }
  try {
    const key = crypto.createPublicKey(candidate);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
    return key;
  } catch (error) {
    throw new WitnessLicenseError('OWNER_AUTH_PUBLIC_KEY_INVALID', 'Owner public key is not a valid Ed25519 key.', {cause:String(error?.message||error).slice(0,200)});
  }
}

export function verifyOwnerAuthorization(envelope, {
  publicKeys,
  requiredScopes = [],
  now = new Date(),
  clockSkewSeconds = 30
} = {}) {
  const checked = validateOwnerAuthorization(envelope);
  const publicKey = resolvePublicKeys(publicKeys, checked.kid);
  const valid = crypto.verify(
    null,
    createOwnerAuthorizationSigningBytes(envelope),
    publicKey,
    Buffer.from(checked.signature, 'base64url')
  );
  if (!valid) throw new WitnessLicenseError('OWNER_AUTH_SIGNATURE_INVALID', 'Owner authorization signature verification failed.');

  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new WitnessLicenseError('OWNER_AUTH_CLOCK_INVALID', 'Owner authorization verification clock is invalid.');
  }

  const skewSeconds = Number.isInteger(clockSkewSeconds) ? Math.max(0, Math.min(300, clockSkewSeconds)) : 30;
  const nowMs = now.getTime();
  if (nowMs + skewSeconds * 1000 < Date.parse(checked.payload.issuedAt)) {
    throw new WitnessLicenseError('OWNER_AUTH_NOT_YET_VALID', 'Owner authorization is not valid yet.');
  }
  if (nowMs >= Date.parse(checked.payload.expiresAt) + skewSeconds * 1000) {
    throw new WitnessLicenseError('OWNER_AUTH_EXPIRED', 'Owner authorization has expired.');
  }

  const required = [...new Set(requiredScopes)];
  const missing = required.filter((scope) => !checked.payload.scopes.includes(scope));
  if (missing.length) {
    throw new WitnessLicenseError('OWNER_AUTH_SCOPE_DENIED', 'Owner authorization is missing required scope(s).', {missingScopes: missing});
  }

  return {
    valid: true,
    schema: checked.schema,
    subject: checked.payload.subject,
    grantId: checked.payload.grantId,
    kid: checked.kid,
    scopes: [...checked.payload.scopes],
    nonce: checked.payload.nonce,
    expiresAt: checked.payload.expiresAt
  };
}

// Signs a one-time Owner grant with the owner's own Ed25519 key, on the owner's machine (witness-auth grant).
export function createOwnerAuthorization({privateKey, kid, subject, scopes, ttlSeconds = 300, now = new Date()} = {}) {
  let key;
  try {
    key = privateKey instanceof crypto.KeyObject ? privateKey : crypto.createPrivateKey(privateKey);
  } catch {
    throw new WitnessLicenseError('OWNER_AUTH_PRIVATE_KEY_INVALID', 'Owner private key is not a readable private key.');
  }
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519') {
    throw new WitnessLicenseError('OWNER_AUTH_PRIVATE_KEY_INVALID', 'Owner private key must be an Ed25519 private key.');
  }
  stringClaim(kid, 'kid', 128);
  stringClaim(subject, 'subject');
  if (!Array.isArray(scopes)) throw new WitnessLicenseError('OWNER_AUTH_SCOPE_INVALID', 'Owner authorization scopes must be a list.');
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > MAX_OWNER_AUTH_TTL_SECONDS) {
    throw new WitnessLicenseError('OWNER_AUTH_TTL_EXCEEDED', 'Owner authorization validity must be 1 to ' + MAX_OWNER_AUTH_TTL_SECONDS + ' seconds.');
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new WitnessLicenseError('OWNER_AUTH_CLOCK_INVALID', 'Owner authorization clock is invalid.');
  }
  const envelope = {
    schema: OWNER_AUTH_SCHEMA,
    kid,
    payload: {
      grantId: 'grant_' + crypto.randomUUID(),
      subject,
      audience: OWNER_AUTH_AUDIENCE,
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000).toISOString(),
      scopes: [...scopes],
      nonce: crypto.randomBytes(16).toString('base64url')
    },
    signature: ''
  };
  envelope.signature = crypto.sign(null, createOwnerAuthorizationSigningBytes(envelope), key).toString('base64url');
  validateOwnerAuthorization(envelope);
  return envelope;
}

export async function readOwnerAuthorization(filePath) {
  const resolved = path.resolve(filePath);
  try {
    return JSON.parse(await fs.readFile(resolved, 'utf8'));
  } catch (error) {
    throw new WitnessLicenseError('OWNER_AUTH_FILE_UNREADABLE', 'Could not read owner authorization file.', {cause:String(error?.message||error).slice(0,200)});
  }
}

export async function loadOwnerPublicKeys({
  filePath = null,
  env = process.env,
  kid = env?.WITNESS_OWNER_AUTH_KEY_ID || 'owner-default'
} = {}) {
  if (filePath) {
    let raw;
    try {
      raw = (await fs.readFile(path.resolve(/*turbopackIgnore: true*/ filePath), 'utf8')).trim();
    } catch (error) {
      throw new WitnessLicenseError('OWNER_AUTH_PUBLIC_KEY_UNAVAILABLE', 'Could not read owner public key file.', {cause:String(error?.message||error).slice(0,200)});
    }
    if (!raw) throw new WitnessLicenseError('OWNER_AUTH_PUBLIC_KEY_UNAVAILABLE', 'Owner public key file is empty.');
    if (raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) throw new Error('not object');
        return parsed;
      } catch {
        throw new WitnessLicenseError('OWNER_AUTH_PUBLIC_KEY_INVALID', 'Owner public key JSON is invalid.');
      }
    }
    return {[kid]: raw};
  }

  const keySet = env?.WITNESS_OWNER_PUBLIC_KEYS?.trim();
  if (keySet) {
    try {
      const parsed = JSON.parse(keySet);
      if (!isPlainObject(parsed)) throw new Error('not object');
      return parsed;
    } catch {
      throw new WitnessLicenseError('OWNER_AUTH_PUBLIC_KEY_INVALID', 'WITNESS_OWNER_PUBLIC_KEYS must contain a JSON object keyed by kid.');
    }
  }

  const single = env?.WITNESS_OWNER_PUBLIC_KEY?.trim();
  if (single) return {[kid]: single};

  throw new WitnessLicenseError('OWNER_AUTH_PUBLIC_KEY_UNAVAILABLE', 'No owner authorization public key is configured.');
}
