import crypto from 'node:crypto';
import { LicenseAuthorityError } from '../../src/license-authority.js';
import { normalizeRepositoryUrl } from '../../src/license.js';

export const LICENSE_DOWNLOAD_TOKEN_CONTRACT = 'witness-license-download-token.v1';
export const LICENSE_DOWNLOAD_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertString(value, name, max = 2048) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('LICENSE_DOWNLOAD_TOKEN_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function assertSecret(secret) {
  const value = assertString(secret, 'downloadSecret', 4096);
  if (Buffer.byteLength(value, 'utf8') < 32) {
    fail('LICENSE_DOWNLOAD_SECRET_WEAK', 'License download secret must be at least 32 UTF-8 bytes.');
  }
  return value;
}

function encode(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return body + '.' + signature;
}

function decode(token, secret) {
  const value = assertString(token, 'token', 4096);
  const parts = value.split('.');
  if (parts.length !== 2) fail('LICENSE_DOWNLOAD_TOKEN_INVALID', 'License download token format is invalid.');
  const [body, signature] = parts;
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const left = Buffer.from(signature, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
    fail('LICENSE_DOWNLOAD_TOKEN_INVALID', 'License download token signature is invalid.');
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    fail('LICENSE_DOWNLOAD_TOKEN_INVALID', 'License download token payload is invalid.');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.contract !== LICENSE_DOWNLOAD_TOKEN_CONTRACT) {
    fail('LICENSE_DOWNLOAD_TOKEN_INVALID', 'License download token contract is unsupported.');
  }

  return payload;
}

function normalizedRepo(value) {
  try {
    return normalizeRepositoryUrl(assertString(value, 'repoUrl', 512));
  } catch {
    fail('LICENSE_DOWNLOAD_TOKEN_REPOSITORY_INVALID', 'License download token repository binding is invalid.');
  }
}

export function issueLicenseDownloadToken({
  secret,
  activationId,
  licenseId,
  customerId,
  repoUrl,
  now = new Date(),
  ttlMs = LICENSE_DOWNLOAD_TOKEN_TTL_MS
} = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    fail('LICENSE_DOWNLOAD_TOKEN_CLOCK_INVALID', 'License download token clock must return a valid Date.');
  }
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 5 * 60 * 1000 || ttlMs > 30 * 24 * 60 * 60 * 1000) {
    fail('LICENSE_DOWNLOAD_TOKEN_TTL_INVALID', 'License download token TTL must be between 5 minutes and 30 days.');
  }

  const payload = {
    contract: LICENSE_DOWNLOAD_TOKEN_CONTRACT,
    version: 1,
    purpose: 'license-download',
    activationId: assertString(activationId, 'activationId', 128),
    licenseId: assertString(licenseId, 'licenseId', 256),
    customerId: assertString(customerId, 'customerId', 256),
    repoUrl: normalizedRepo(repoUrl),
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
    nonce: crypto.randomBytes(16).toString('hex')
  };

  return encode(payload, assertSecret(secret));
}

export function verifyLicenseDownloadToken(token, {secret, now = new Date()} = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    fail('LICENSE_DOWNLOAD_TOKEN_CLOCK_INVALID', 'License download token clock must return a valid Date.');
  }

  const payload = decode(token, assertSecret(secret));
  const expiresAt = Date.parse(assertString(payload.expiresAt, 'token.expiresAt', 128));
  const issuedAt = Date.parse(assertString(payload.issuedAt, 'token.issuedAt', 128));
  if (!Number.isFinite(expiresAt) || !Number.isFinite(issuedAt) || expiresAt <= issuedAt || expiresAt <= now.getTime()) {
    fail('LICENSE_DOWNLOAD_TOKEN_EXPIRED', 'License download token has expired.');
  }
  if (issuedAt > now.getTime() + 5 * 60 * 1000) {
    fail('LICENSE_DOWNLOAD_TOKEN_TIME_INVALID', 'License download token was issued materially in the future.');
  }

  assertString(payload.activationId, 'token.activationId', 128);
  assertString(payload.licenseId, 'token.licenseId', 256);
  assertString(payload.customerId, 'token.customerId', 256);
  normalizedRepo(payload.repoUrl);

  if (payload.purpose !== 'license-download') {
    fail('LICENSE_DOWNLOAD_TOKEN_PURPOSE_INVALID', 'License download token purpose is invalid.');
  }

  return Object.freeze({
    ...payload,
    expiresAt: new Date(expiresAt).toISOString(),
    issuedAt: new Date(issuedAt).toISOString()
  });
}

export function tokenFingerprint(token) {
  return crypto.createHash('sha256').update(assertString(token, 'token', 4096)).digest('hex').slice(0, 16);
}
