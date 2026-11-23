import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  PRODUCTION_LICENSE_PUBLIC_KEYS,
  LICENSE_TRUST_PRODUCTION,
  UNLICENSED_DEV,
  UNLICENSED_DEV_ENV,
  isUnlicensedDevMode,
  warnUnlicensedDev
} from './trust-roots.js';

const execFileAsync = promisify(execFile);

export const LICENSE_SCHEMA = 'witness-license.v1';
export const ACTIVE_LICENSE_STATUS = 'active';
export const LICENSE_EXIT_CODE = 13;
export const DEFAULT_CLOCK_SKEW_SECONDS = 30;

export class WitnessLicenseError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'WitnessLicenseError';
    this.code = code;
    this.details = details;
    this.exitCode = LICENSE_EXIT_CODE;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
}

function stringClaim(value, name, {max = 256} = {}) {
  if (typeof value !== 'string' || value.length < 1 || value.length > max) {
    throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'License ' + name + ' must be a non-empty string of at most ' + max + ' characters.');
  }
}

function isoTimestamp(value, name) {
  stringClaim(value, name, {max: 64});
  const time = Date.parse(value);
  if (!Number.isFinite(time)) {
    throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'License ' + name + ' must be a valid ISO-8601 timestamp.');
  }
  return time;
}

export function normalizeRepositoryUrl(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new WitnessLicenseError('LICENSE_REPO_INVALID', 'Repository URL is required.');
  }

  let raw = input.trim();
  if (raw.startsWith('git@github.com:')) {
    raw = 'https://github.com/' + raw.slice('git@github.com:'.length);
  } else if (raw.startsWith('ssh://git@github.com/')) {
    raw = 'https://github.com/' + raw.slice('ssh://git@github.com/'.length);
  } else if (raw.startsWith('git+https://')) {
    raw = raw.slice('git+'.length);
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new WitnessLicenseError('LICENSE_REPO_INVALID', 'Repository binding must be a valid GitHub repository URL.');
  }

  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com' || url.username || url.password || url.port || url.search || url.hash) {
    throw new WitnessLicenseError('LICENSE_REPO_INVALID', 'Repository binding must use an exact https://github.com/OWNER/REPO URL.');
  }

  const pathParts = url.pathname.split('/').filter(Boolean);
  if (pathParts.length !== 2 || pathParts.some((part) => /%/.test(part))) {
    throw new WitnessLicenseError('LICENSE_REPO_INVALID', 'Repository binding must contain exactly OWNER/REPO.');
  }

  const [owner, repository] = pathParts;
  const validSegment = /^[A-Za-z0-9_.-]+$/;
  if (!validSegment.test(owner) || !validSegment.test(repository)) {
    throw new WitnessLicenseError('LICENSE_REPO_INVALID', 'Repository owner/name contains unsupported characters.');
  }

  return 'https://github.com/' + owner.toLowerCase() + '/' + repository.replace(/\.git$/i, '').toLowerCase();
}

export async function resolveRepositoryUrl(repoPath = process.cwd()) {
  const root = path.resolve(repoPath);
  try {
    const { stdout } = await execFileAsync('git', ['-C', root, 'config', '--get', 'remote.origin.url'], {
      windowsHide: true,
      maxBuffer: 64 * 1024
    });
    const remote = stdout.trim();
    if (!remote) throw new Error('origin remote is empty');
    return normalizeRepositoryUrl(remote);
  } catch (error) {
    throw new WitnessLicenseError(
      'LICENSE_REPO_BINDING_UNAVAILABLE',
      'Could not resolve the GitHub origin for repository "' + root + '". Use --repo-url or configure git remote.origin.url.',
      {cause: String(error?.message || error).slice(0, 400)}
    );
  }
}

export function createLicenseSigningBytes(envelope) {
  if (!isPlainObject(envelope)) throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'License envelope must be an object.');
  return Buffer.from(canonicalize({
    schema: envelope.schema,
    kid: envelope.kid,
    payload: envelope.payload
  }), 'utf8');
}

export function validateLicenseEnvelope(envelope) {
  if (!isPlainObject(envelope)) {
    throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'License envelope must be a JSON object.');
  }
  if (envelope.schema !== LICENSE_SCHEMA) {
    throw new WitnessLicenseError('LICENSE_SCHEMA_UNSUPPORTED', 'Unsupported license schema: ' + String(envelope.schema));
  }
  stringClaim(envelope.kid, 'kid', {max: 128});
  if (typeof envelope.signature !== 'string' || !/^[A-Za-z0-9_-]+$/.test(envelope.signature)) {
    throw new WitnessLicenseError('LICENSE_SIGNATURE_INVALID', 'License signature must be base64url text.');
  }
  const signature = Buffer.from(envelope.signature, 'base64url');
  if (signature.length !== 64) {
    throw new WitnessLicenseError('LICENSE_SIGNATURE_INVALID', 'Ed25519 license signatures must be exactly 64 bytes.');
  }
  if (!isPlainObject(envelope.payload)) {
    throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'License payload must be an object.');
  }

  const payload = envelope.payload;
  for (const name of ['licenseId', 'customerId', 'plan', 'repoUrl', 'issuedAt', 'notBefore', 'expiresAt', 'status']) {
    if (!(name in payload)) throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'License payload is missing required claim "' + name + '".');
  }

  stringClaim(payload.licenseId, 'licenseId');
  stringClaim(payload.customerId, 'customerId');
  stringClaim(payload.plan, 'plan', {max: 128});
  stringClaim(payload.status, 'status', {max: 32});

  let repoUrl;
  try {
    repoUrl = normalizeRepositoryUrl(payload.repoUrl);
  } catch (error) {
    if (error instanceof WitnessLicenseError) throw error;
    throw new WitnessLicenseError('LICENSE_REPO_INVALID', 'License repoUrl is invalid.');
  }

  const issuedAt = isoTimestamp(payload.issuedAt, 'issuedAt');
  const notBefore = isoTimestamp(payload.notBefore, 'notBefore');
  const expiresAt = isoTimestamp(payload.expiresAt, 'expiresAt');

  if (issuedAt > expiresAt) throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'issuedAt must not be after expiresAt.');
  if (notBefore > expiresAt) throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'notBefore must not be after expiresAt.');

  if (!Array.isArray(payload.features) || payload.features.length > 200 || payload.features.some((feature) => typeof feature !== 'string' || !feature || feature.length > 128)) {
    throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'License features must be an array of unique non-empty strings.');
  }
  if (new Set(payload.features).size !== payload.features.length) {
    throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'License features must not contain duplicates.');
  }

  const allowedStatuses = new Set(['active', 'suspended', 'revoked', 'expired', 'cancelled']);
  if (!allowedStatuses.has(payload.status)) {
    throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'Unsupported license status: ' + payload.status);
  }

  if ('extensions' in payload && !isPlainObject(payload.extensions)) {
    throw new WitnessLicenseError('LICENSE_SCHEMA_INVALID', 'License extensions must be an object when present.');
  }

  return {
    schema: LICENSE_SCHEMA,
    kid: envelope.kid,
    signature,
    payload: {
      ...payload,
      repoUrl,
      issuedAt: new Date(issuedAt).toISOString(),
      notBefore: new Date(notBefore).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
      features: [...payload.features]
    }
  };
}

function resolvePublicKey(publicKey) {
  if (publicKey instanceof crypto.KeyObject) return publicKey;
  if (typeof publicKey !== 'string' || !publicKey.trim()) {
    throw new WitnessLicenseError('LICENSE_PUBLIC_KEY_INVALID', 'License public key is not configured.');
  }
  try {
    const key = crypto.createPublicKey(publicKey);
    if (key.asymmetricKeyType !== 'ed25519') {
      throw new Error('not ed25519');
    }
    return key;
  } catch (error) {
    throw new WitnessLicenseError('LICENSE_PUBLIC_KEY_INVALID', 'Configured license public key is not a valid Ed25519 public key.', {cause: String(error?.message || error).slice(0, 300)});
  }
}

function resolvePublicKeys(publicKeys, kid) {
  if (typeof publicKeys === 'string') return resolvePublicKey(publicKeys);
  if (!isPlainObject(publicKeys)) {
    throw new WitnessLicenseError('LICENSE_PUBLIC_KEY_UNAVAILABLE', 'No license public key set is configured.');
  }
  const candidate = publicKeys[kid];
  if (!candidate) {
    throw new WitnessLicenseError('LICENSE_KEY_ID_UNKNOWN', 'No license public key is configured for key id "' + kid + '".');
  }
  return resolvePublicKey(candidate);
}

export function verifyLicense(envelope, {
  publicKeys,
  repoUrl,
  requiredFeatures = [],
  expectedPlan = null,
  now = new Date(),
  clockSkewSeconds = DEFAULT_CLOCK_SKEW_SECONDS
} = {}) {
  const checked = validateLicenseEnvelope(envelope);
  const signed = createLicenseSigningBytes(envelope);
  const publicKey = resolvePublicKeys(publicKeys, checked.kid);

  let signatureValid = false;
  try {
    signatureValid = crypto.verify(null, signed, publicKey, checked.signature);
  } catch (error) {
    throw new WitnessLicenseError('LICENSE_SIGNATURE_INVALID', 'License signature verification failed.', {cause: String(error?.message || error).slice(0, 300)});
  }
  if (!signatureValid) {
    throw new WitnessLicenseError('LICENSE_SIGNATURE_INVALID', 'License signature does not match the signed contract.');
  }

  const expectedRepo = normalizeRepositoryUrl(repoUrl);
  if (checked.payload.repoUrl !== expectedRepo) {
    throw new WitnessLicenseError('LICENSE_REPO_MISMATCH', 'License is bound to ' + checked.payload.repoUrl + ', but this repository is ' + expectedRepo + '.', {
      licensedRepo: checked.payload.repoUrl,
      detectedRepo: expectedRepo
    });
  }

  if (checked.payload.status !== ACTIVE_LICENSE_STATUS) {
    throw new WitnessLicenseError('LICENSE_STATUS_INVALID', 'License status is "' + checked.payload.status + '", not active.');
  }

  if (!Array.isArray(requiredFeatures) || requiredFeatures.some((feature) => typeof feature !== 'string')) {
    throw new WitnessLicenseError('LICENSE_FEATURE_INVALID', 'requiredFeatures must be an array of feature names.');
  }
  const granted = new Set(checked.payload.features);
  const missingFeatures = [...new Set(requiredFeatures)].filter((feature) => !granted.has(feature));
  if (missingFeatures.length) {
    throw new WitnessLicenseError('LICENSE_FEATURE_NOT_ENTITLED', 'License does not include all required features.', {missingFeatures});
  }

  if (expectedPlan !== null && checked.payload.plan !== expectedPlan) {
    throw new WitnessLicenseError('LICENSE_PLAN_MISMATCH', 'License plan "' + checked.payload.plan + '" does not match required plan "' + expectedPlan + '".');
  }

  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new WitnessLicenseError('LICENSE_CLOCK_INVALID', 'Verification clock must be a valid Date.');
  }
  if (!Number.isInteger(clockSkewSeconds) || clockSkewSeconds < 0 || clockSkewSeconds > 300) {
    throw new WitnessLicenseError('LICENSE_CLOCK_INVALID', 'clockSkewSeconds must be an integer between 0 and 300.');
  }

  const nowMs = now.getTime();
  const notBeforeMs = Date.parse(checked.payload.notBefore);
  const expiresAtMs = Date.parse(checked.payload.expiresAt);
  const skewMs = clockSkewSeconds * 1000;

  if (nowMs + skewMs < notBeforeMs) {
    throw new WitnessLicenseError('LICENSE_NOT_YET_VALID', 'License is not valid yet.');
  }
  if (nowMs >= expiresAtMs + skewMs) {
    throw new WitnessLicenseError('LICENSE_EXPIRED', 'License has expired.');
  }

  return {
    valid: true,
    schema: checked.schema,
    licenseId: checked.payload.licenseId,
    customerId: checked.payload.customerId,
    plan: checked.payload.plan,
    repoUrl: checked.payload.repoUrl,
    status: checked.payload.status,
    expiresAt: checked.payload.expiresAt,
    features: [...checked.payload.features],
    extensions: checked.payload.extensions ? JSON.parse(JSON.stringify(checked.payload.extensions)) : {},
    kid: checked.kid
  };
}

export function assertValidLicense(envelope, options = {}) {
  return verifyLicense(envelope, options);
}

export async function readLicenseFile(filePath) {
  const resolved = path.resolve(/*turbopackIgnore: true*/ filePath);
  let raw;
  try {
    raw = await fs.readFile(resolved, 'utf8');
  } catch (error) {
    throw new WitnessLicenseError('LICENSE_FILE_UNREADABLE', 'Could not read license file "' + resolved + '".', {cause: String(error?.message || error).slice(0, 300)});
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new WitnessLicenseError('LICENSE_FILE_INVALID_JSON', 'License file "' + resolved + '" is not valid JSON.', {cause: String(error?.message || error).slice(0, 300)});
  }
}

export async function loadLicensePublicKeys({filePath = null, env = process.env, kid} = {}) {
  if (filePath) {
    const resolved = path.resolve(filePath);
    let raw;
    try {
      raw = await fs.readFile(resolved, 'utf8');
    } catch (error) {
      throw new WitnessLicenseError('LICENSE_PUBLIC_KEY_UNAVAILABLE', 'Could not read license public key file "' + resolved + '".', {cause: String(error?.message || error).slice(0, 300)});
    }
    const trimmed = raw.trim();
    if (!trimmed) throw new WitnessLicenseError('LICENSE_PUBLIC_KEY_UNAVAILABLE', 'License public key file is empty.');
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (!isPlainObject(parsed)) throw new Error('not an object');
        return parsed;
      } catch {
        throw new WitnessLicenseError('LICENSE_PUBLIC_KEY_INVALID', 'License public key JSON is invalid.');
      }
    }
    return {[kid]: trimmed};
  }

  const keySet = env?.WITNESS_LICENSE_PUBLIC_KEYS?.trim();
  if (keySet) {
    try {
      const parsed = JSON.parse(keySet);
      if (!isPlainObject(parsed)) throw new Error('not an object');
      return parsed;
    } catch {
      throw new WitnessLicenseError('LICENSE_PUBLIC_KEY_INVALID', 'WITNESS_LICENSE_PUBLIC_KEYS must contain a JSON object keyed by kid.');
    }
  }

  const singleKey = env?.WITNESS_LICENSE_PUBLIC_KEY?.trim();
  if (singleKey) return {[kid]: singleKey};

  throw new WitnessLicenseError('LICENSE_PUBLIC_KEY_UNAVAILABLE', 'No license public key is configured. Use --public-key or WITNESS_LICENSE_PUBLIC_KEY(S).');
}

// Resolves the key a license may be verified with, and how far that verification is trusted.
// A kid in the built-in production set is always checked against the built-in key; an
// operator-supplied key for that kid is ignored. Any other key (--license-public-key,
// WITNESS_LICENSE_PUBLIC_KEY(S)) is accepted only in development mode, and the result is
// stamped UNLICENSED-DEV.
export async function loadTrustedLicensePublicKeys({
  filePath = null,
  env = process.env,
  kid,
  productionKeys = PRODUCTION_LICENSE_PUBLIC_KEYS
} = {}) {
  if (typeof kid === 'string' && Object.hasOwn(productionKeys, kid)) {
    return {publicKeys: {[kid]: productionKeys[kid]}, trust: LICENSE_TRUST_PRODUCTION};
  }
  if (!isUnlicensedDevMode(env)) {
    throw new WitnessLicenseError(
      'LICENSE_KEY_NOT_TRUSTED',
      'License key id "' + String(kid ?? '') + '" is not a WITNESS production Authority key. Operator-supplied license keys are accepted only in development mode (' + UNLICENSED_DEV_ENV + '=1), whose outputs are stamped ' + UNLICENSED_DEV + '.',
      {kid: kid ?? null}
    );
  }
  warnUnlicensedDev();
  return {publicKeys: await loadLicensePublicKeys({filePath, env, kid}), trust: UNLICENSED_DEV};
}

export function isDevelopmentLicense(verified) {
  const commercial = verified?.extensions?.commercial || {};
  return verified?.extensions?.development === true || commercial.billingStatus === UNLICENSED_DEV;
}

// Production verification never accepts a development license, even if a trusted key signed it.
export function assertLicenseTrust(verified, trust) {
  if (trust !== UNLICENSED_DEV && isDevelopmentLicense(verified)) {
    throw new WitnessLicenseError('LICENSE_DEVELOPMENT_ONLY', 'This is a development license (' + UNLICENSED_DEV + ') and is not valid for production use.');
  }
  return {...verified, trust, unlicensedDev: trust === UNLICENSED_DEV};
}
