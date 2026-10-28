import crypto from 'node:crypto';
import {
  assertSafeNetworkTarget,
  generateChallenge,
  issueRemoteAuthorization,
  normalizeTarget,
  verifyTargetOwnership,
  MAX_GRANT_TTL_HOURS
} from '../../src/authorization.js';

// Authority-side issuance of public-site target grants (witness-authorization.v2,
// issuer witness-authority). The Authority itself checks the HTTPS file or DNS TXT proof,
// so a grant it signs means "ownership was verified by WITNESS", unlike an operator-attested
// local grant. NOT DEPLOYED: no route under api/ uses this module.

export const TARGET_GRANT_SIGNING_PURPOSE = 'target-grant';
export const DEFAULT_RATE_LIMITS = Object.freeze({challengesPerPrincipalPerHour: 20, grantsPerPrincipalPerHour: 20, challengesPerOriginPerHour: 10});

export class TargetGrantAuthorityError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'TargetGrantAuthorityError';
    this.code = code;
    this.status = status;
  }
}

const fail = (code, message, status) => { throw new TargetGrantAuthorityError(code, message, status); };
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

// SSRF guard: public HTTPS on the default port only, and every resolved address must be
// public (assertSafeNetworkTarget with allowPrivate:false). The ownership check repeats it.
export async function defaultTargetGuard(url) {
  const target = normalizeTarget(url);
  if (target.protocol !== 'https:') fail('TARGET_HTTPS_REQUIRED', 'Authority grants cover HTTPS targets only.', 400);
  if (target.port) fail('TARGET_PORT_FORBIDDEN', 'Authority grants cover the default HTTPS port only.', 400);
  try {
    await assertSafeNetworkTarget(target.origin, {allowPrivate: false});
  } catch (error) {
    fail('TARGET_RESTRICTED', String(error?.message || error), 400);
  }
  return target;
}

export function createTargetGrantAuthority({
  keyProvider,
  principals,
  ownershipVerifier = (url, {method, challenge}) => verifyTargetOwnership(url, {method, challenge, allowPrivate: false}),
  targetGuard = defaultTargetGuard,
  audit = () => {},
  clock = () => new Date(),
  challengeStore = new Map(),
  rateLimits = DEFAULT_RATE_LIMITS
} = {}) {
  if (!keyProvider || typeof keyProvider.getSigner !== 'function') throw new Error('createTargetGrantAuthority requires a keyProvider.');
  // principals: {principalId: sha256 hex of its bearer token}. Raw tokens are never stored.
  const principalHashes = Object.entries(principals || {}).filter(([id, hash]) => id && /^[a-f0-9]{64}$/.test(String(hash)));
  if (!principalHashes.length) throw new Error('createTargetGrantAuthority requires at least one principal token hash.');
  const counters = new Map();

  function record(event, details) {
    audit({schema: 'witness-target-grant-audit.v1', at: clock().toISOString(), event, ...details});
  }

  function authenticate(authorization) {
    const match = /^Bearer ([A-Za-z0-9._~-]{16,512})$/.exec(String(authorization || ''));
    if (!match) fail('AUTH_REQUIRED', 'A bearer token is required.', 401);
    const presented = Buffer.from(sha256(match[1]), 'hex');
    for (const [id, hash] of principalHashes) {
      if (crypto.timingSafeEqual(presented, Buffer.from(hash, 'hex'))) return id;
    }
    fail('AUTH_INVALID', 'The bearer token is not recognized.', 401);
  }

  function limit(key, max, details) {
    const window = Math.floor(clock().getTime() / 3_600_000);
    const id = key + '|' + window;
    const used = (counters.get(id) || 0) + 1;
    counters.set(id, used);
    if (used > max) {
      record('rate-limited', {...details, key: key.split('|')[0]});
      fail('RATE_LIMITED', 'Too many requests; try again later.', 429);
    }
  }

  async function createChallenge({authorization, url, method = 'https-file'} = {}) {
    const principal = authenticate(authorization);
    limit('challenge-principal|' + principal, rateLimits.challengesPerPrincipalPerHour, {principal});
    if (!['https-file', 'dns-txt'].includes(method)) fail('METHOD_INVALID', 'method must be https-file or dns-txt.', 400);
    const target = await targetGuard(url);
    limit('challenge-origin|' + target.origin, rateLimits.challengesPerOriginPerHour, {principal, origin: target.origin});
    const challenge = generateChallenge(target.origin, {method, ttlHours: 1});
    const challengeId = 'tgc_' + crypto.randomBytes(16).toString('hex');
    challengeStore.set(challengeId, {principal, origin: target.origin, method, challenge, consumed: false});
    record('challenge-created', {principal, origin: target.origin, method, challengeId});
    return {challengeId, origin: target.origin, method, token: challenge.token, instructions: challenge.instructions, expiresAt: challenge.expiresAt};
  }

  async function issueGrant({authorization, challengeId, ttlHours = 24, scopes = ['read', 'safe-exploration']} = {}) {
    const principal = authenticate(authorization);
    limit('grant-principal|' + principal, rateLimits.grantsPerPrincipalPerHour, {principal});
    const stored = challengeStore.get(String(challengeId || ''));
    if (!stored) fail('CHALLENGE_UNKNOWN', 'Unknown challenge.', 404);
    if (stored.principal !== principal) {
      record('grant-denied', {principal, challengeId, reason: 'CHALLENGE_PRINCIPAL_MISMATCH'});
      fail('CHALLENGE_PRINCIPAL_MISMATCH', 'This challenge belongs to another principal.', 403);
    }
    if (stored.consumed) fail('CHALLENGE_CONSUMED', 'This challenge was already used.', 409);
    stored.consumed = true; // single use, even when verification fails
    if (Date.parse(stored.challenge.expiresAt) <= clock().getTime()) {
      record('grant-denied', {principal, challengeId, origin: stored.origin, reason: 'CHALLENGE_EXPIRED'});
      fail('CHALLENGE_EXPIRED', 'The challenge has expired.', 410);
    }
    if (!Number.isFinite(ttlHours) || ttlHours <= 0 || ttlHours > MAX_GRANT_TTL_HOURS) fail('TTL_INVALID', 'ttlHours is out of range.', 400);
    let verification;
    try {
      await targetGuard(stored.origin); // DNS may have changed since the challenge
      verification = await ownershipVerifier(stored.origin, {method: stored.method, challenge: stored.challenge});
    } catch (error) {
      record('grant-denied', {principal, challengeId, origin: stored.origin, reason: error?.code || 'OWNERSHIP_NOT_VERIFIED'});
      fail('OWNERSHIP_NOT_VERIFIED', 'Ownership could not be verified for this target.', 403);
    }
    if (verification?.origin !== stored.origin) fail('OWNERSHIP_NOT_VERIFIED', 'Ownership proof does not match the challenge origin.', 403);
    const signer = await keyProvider.getSigner({purpose: TARGET_GRANT_SIGNING_PURPOSE});
    let grant;
    try {
      grant = await issueRemoteAuthorization({url: stored.origin, verification, ttlHours, scopes, signer, provenance: {principal, challengeId}});
    } catch (error) {
      fail(error?.code || 'GRANT_INVALID', String(error?.message || error), 400);
    }
    record('grant-issued', {principal, challengeId, origin: stored.origin, method: stored.method, kid: signer.kid, fingerprint: grant.fingerprint, expiresAt: grant.expiresAt});
    return grant;
  }

  return Object.freeze({createChallenge, issueGrant});
}
