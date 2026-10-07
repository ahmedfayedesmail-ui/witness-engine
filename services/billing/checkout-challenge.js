import crypto from 'node:crypto';
import { normalizeRepositoryUrl } from '../../src/license.js';
import { LicenseAuthorityError } from '../../src/license-authority.js';

export const CHECKOUT_CHALLENGE_CONTRACT = 'witness-checkout-repository-challenge.v1';
export const CHECKOUT_CHALLENGE_TTL_MS = 15 * 60 * 1000;
const MAX_TOKEN_LENGTH = 4096;

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertString(value, name, max = 2048) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('CHECKOUT_CHALLENGE_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function assertSecret(secret) {
  const value = assertString(secret, 'challengeSecret', 4096);
  if (Buffer.byteLength(value, 'utf8') < 32) {
    fail('CHECKOUT_CHALLENGE_SECRET_WEAK', 'Checkout challenge secret must be at least 32 UTF-8 bytes.');
  }
  return value;
}

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function unb64url(input) {
  try {
    return Buffer.from(input, 'base64url').toString('utf8');
  } catch {
    fail('CHECKOUT_CHALLENGE_TOKEN_INVALID', 'Checkout challenge token encoding is invalid.');
  }
}

function sign(encodedPayload, secret) {
  return crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

function encodeToken(payload, secret) {
  const encoded = b64url(JSON.stringify(payload));
  return encoded + '.' + sign(encoded, secret);
}

function decodeToken(token, secret) {
  const raw = assertString(token, 'token', MAX_TOKEN_LENGTH);
  const parts = raw.split('.');
  if (parts.length !== 2) fail('CHECKOUT_CHALLENGE_TOKEN_INVALID', 'Checkout challenge token format is invalid.');
  const [encoded, signature] = parts;
  const expected = sign(encoded, secret);
  const left = Buffer.from(signature, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
    fail('CHECKOUT_CHALLENGE_TOKEN_INVALID', 'Checkout challenge token signature is invalid.');
  }

  let payload;
  try {
    payload = JSON.parse(unb64url(encoded));
  } catch {
    fail('CHECKOUT_CHALLENGE_TOKEN_INVALID', 'Checkout challenge token payload is invalid.');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.contract !== CHECKOUT_CHALLENGE_CONTRACT) {
    fail('CHECKOUT_CHALLENGE_TOKEN_INVALID', 'Checkout challenge token contract is unsupported.');
  }

  return payload;
}

function parseExpiry(value) {
  const timestamp = Date.parse(assertString(value, 'expiresAt', 128));
  if (!Number.isFinite(timestamp)) fail('CHECKOUT_CHALLENGE_TOKEN_INVALID', 'Checkout challenge expiry is invalid.');
  return timestamp;
}

function repositoryParts(repoUrl) {
  const normalized = normalizeRepositoryUrl(repoUrl);
  const parts = new URL(normalized).pathname.split('/').filter(Boolean);
  return {normalized, owner: parts[0], repo: parts[1]};
}

export function issueCheckoutRepositoryChallenge({repoUrl, secret, now = new Date()} = {}) {
  const {normalized, owner, repo} = repositoryParts(repoUrl);
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    fail('CHECKOUT_CHALLENGE_CLOCK_INVALID', 'Checkout challenge clock must return a valid Date.');
  }

  const nonce = crypto.randomBytes(16).toString('hex');
  const expiresAt = new Date(now.getTime() + CHECKOUT_CHALLENGE_TTL_MS).toISOString();
  const filePath = '.witness-checkout-' + nonce + '.txt';
  const fileContent = [
    'WITNESS checkout repository verification',
    'schema: ' + CHECKOUT_CHALLENGE_CONTRACT,
    'repository: ' + normalized,
    'nonce: ' + nonce
  ].join('\n') + '\n';

  const payload = {
    contract: CHECKOUT_CHALLENGE_CONTRACT,
    version: 1,
    repoUrl: normalized,
    owner,
    repo,
    nonce,
    filePath,
    fileContent,
    issuedAt: now.toISOString(),
    expiresAt
  };

  const token = encodeToken(payload, assertSecret(secret));

  return Object.freeze({
    token,
    repoUrl: normalized,
    filePath,
    fileContent,
    expiresAt,
    method: 'github-public-content-file'
  });
}

export function inspectCheckoutRepositoryChallenge(token, {secret, now = new Date()} = {}) {
  const payload = decodeToken(token, assertSecret(secret));
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    fail('CHECKOUT_CHALLENGE_CLOCK_INVALID', 'Checkout challenge clock must return a valid Date.');
  }
  const expiresAt = parseExpiry(payload.expiresAt);
  if (expiresAt <= now.getTime()) {
    fail('CHECKOUT_CHALLENGE_EXPIRED', 'Checkout repository verification challenge has expired.');
  }
  if (expiresAt - now.getTime() > CHECKOUT_CHALLENGE_TTL_MS + 60_000) {
    fail('CHECKOUT_CHALLENGE_EXPIRY_INVALID', 'Checkout challenge lifetime exceeds the supported window.');
  }

  const {normalized, owner, repo} = repositoryParts(payload.repoUrl);
  if (normalized !== payload.repoUrl || owner !== payload.owner || repo !== payload.repo) {
    fail('CHECKOUT_CHALLENGE_TOKEN_INVALID', 'Checkout challenge repository binding is inconsistent.');
  }

  if (!/^\.witness-checkout-[a-f0-9]{32}\.txt$/.test(payload.filePath)) {
    fail('CHECKOUT_CHALLENGE_TOKEN_INVALID', 'Checkout challenge file path is invalid.');
  }

  const expectedPrefix = [
    'WITNESS checkout repository verification',
    'schema: ' + CHECKOUT_CHALLENGE_CONTRACT,
    'repository: ' + normalized,
    'nonce: ' + payload.nonce
  ].join('\n') + '\n';

  if (payload.fileContent !== expectedPrefix) {
    fail('CHECKOUT_CHALLENGE_TOKEN_INVALID', 'Checkout challenge file content is inconsistent.');
  }

  return Object.freeze({
    ...payload,
    expiresAt: new Date(expiresAt).toISOString()
  });
}

export async function verifyCheckoutRepositoryChallenge({
  token,
  secret,
  fetchImpl = globalThis.fetch,
  now = new Date(),
  timeoutMs = 5000
} = {}) {
  const challenge = inspectCheckoutRepositoryChallenge(token, {secret, now});
  if (typeof fetchImpl !== 'function') {
    fail('CHECKOUT_CHALLENGE_FETCH_UNAVAILABLE', 'Checkout repository verification requires fetch().');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 15000) {
    fail('CHECKOUT_CHALLENGE_TIMEOUT_INVALID', 'Checkout repository verification timeout must be between 1000 and 15000 milliseconds.');
  }

  const endpoint =
    'https://api.github.com/repos/' +
    encodeURIComponent(challenge.owner) +
    '/' +
    encodeURIComponent(challenge.repo) +
    '/contents/' +
    challenge.filePath;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github.raw+json',
          'User-Agent': 'WITNESS-Engine-Checkout-Verification'
        },
        redirect: 'manual',
        signal: controller.signal
      });
    } catch (error) {
      fail('CHECKOUT_CHALLENGE_PROVIDER_ERROR', 'GitHub repository verification request failed.', {
        reason: error?.name === 'AbortError' ? 'timeout' : 'network'
      });
    }

    if (response.status >= 300 && response.status < 400) {
      fail('CHECKOUT_CHALLENGE_PROVIDER_REDIRECT', 'GitHub repository verification rejected an unexpected redirect.');
    }
    if (response.status !== 200) {
      fail('CHECKOUT_CHALLENGE_NOT_PROVEN', 'The verification file was not found in the public repository.', {
        status: response.status
      });
    }

    const body = await response.text();
    if (body.length > 4096) {
      fail('CHECKOUT_CHALLENGE_RESPONSE_TOO_LARGE', 'GitHub repository verification response exceeded the safety limit.');
    }

    if (body !== challenge.fileContent) {
      fail('CHECKOUT_CHALLENGE_CONTENT_MISMATCH', 'The repository verification file content does not match the issued challenge.');
    }

    return Object.freeze({
      schema: 'witness-repository-binding.v1',
      status: 'verified',
      repoUrl: challenge.repoUrl,
      method: 'github-public-content-file',
      proofId: 'github-content:' + crypto.createHash('sha256').update(body, 'utf8').digest('hex'),
      verifiedAt: new Date(now).toISOString(),
      challengeExpiresAt: challenge.expiresAt,
      challengeFilePath: challenge.filePath
    });
  } finally {
    clearTimeout(timer);
  }
}
