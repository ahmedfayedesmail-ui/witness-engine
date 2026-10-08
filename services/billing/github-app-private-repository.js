import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { normalizeRepositoryUrl } from '../../src/license.js';
import { LicenseAuthorityError } from '../../src/license-authority.js';
import { inspectCheckoutRepositoryChallenge } from './checkout-challenge.js';

export const PRIVATE_CHECKOUT_STATE_CONTRACT = 'witness-private-checkout-state.v1';
export const PRIVATE_REPOSITORY_BINDING_CONTRACT = 'witness-private-repository-binding.v1';
export const GITHUB_API_VERSION = '2026-03-10';
export const PRIVATE_CHECKOUT_STATE_TTL_MS = 10 * 60 * 1000;
const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_OAUTH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const MAX_STATE_LENGTH = 4096;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_FILE_BYTES = 16 * 1024;

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertString(value, name, max = 4096) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('GITHUB_APP_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function assertPositiveInteger(value, name, max = Number.MAX_SAFE_INTEGER) {
  const number = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isSafeInteger(number) || number < 1 || number > max) {
    fail('GITHUB_APP_INPUT_INVALID', name + ' must be a positive safe integer.');
  }
  return number;
}

function assertDate(value, name) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    fail('GITHUB_APP_CLOCK_INVALID', name + ' must be a valid Date.');
  }
  return value;
}

function b64urlJson(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function signState(encoded, secret) {
  return crypto.createHmac('sha256', secret).update(encoded, 'utf8').digest('base64url');
}

function assertSecret(secret, name) {
  const value = assertString(secret, name, 4096);
  if (Buffer.byteLength(value, 'utf8') < 32) {
    fail('GITHUB_APP_SECRET_WEAK', name + ' must be at least 32 UTF-8 bytes.');
  }
  return value;
}

function decodeSignedState(token, secret) {
  const raw = assertString(token, 'state', MAX_STATE_LENGTH);
  const parts = raw.split('.');
  if (parts.length !== 2) {
    fail('GITHUB_APP_STATE_INVALID', 'Private checkout state format is invalid.');
  }
  const [encoded, signature] = parts;
  const expected = signState(encoded, secret);
  const left = Buffer.from(signature, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
    fail('GITHUB_APP_STATE_INVALID', 'Private checkout state signature is invalid.');
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    fail('GITHUB_APP_STATE_INVALID', 'Private checkout state payload is invalid.');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.contract !== PRIVATE_CHECKOUT_STATE_CONTRACT) {
    fail('GITHUB_APP_STATE_INVALID', 'Private checkout state contract is unsupported.');
  }

  return payload;
}

function parseExpiry(value) {
  const timestamp = Date.parse(assertString(value, 'expiresAt', 128));
  if (!Number.isFinite(timestamp)) {
    fail('GITHUB_APP_STATE_INVALID', 'Private checkout state expiry is invalid.');
  }
  return timestamp;
}

function parseRepository(repoUrl) {
  let normalized;
  try {
    normalized = normalizeRepositoryUrl(repoUrl);
  } catch {
    fail('GITHUB_APP_REPOSITORY_INVALID', 'Private repository binding must be an exact GitHub repository URL.');
  }
  const url = new URL(normalized);
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 2) {
    fail('GITHUB_APP_REPOSITORY_INVALID', 'Private repository binding must contain exactly OWNER/REPO.');
  }
  return Object.freeze({
    repoUrl: normalized,
    owner: parts[0],
    repo: parts[1]
  });
}

function buildJwt({appId, privateKey, now = new Date()} = {}) {
  const id = assertPositiveInteger(appId, 'appId');
  const clock = assertDate(now, 'now');
  const keyText = assertString(privateKey, 'privateKey', 16 * 1024);

  let key;
  try {
    key = crypto.createPrivateKey(keyText);
  } catch {
    fail('GITHUB_APP_PRIVATE_KEY_INVALID', 'GitHub App private key could not be parsed.');
  }

  if (key.asymmetricKeyType !== 'rsa') {
    fail('GITHUB_APP_PRIVATE_KEY_INVALID', 'GitHub App private key must be an RSA private key.');
  }

  const issuedAt = Math.floor(clock.getTime() / 1000) - 60;
  const expiresAt = issuedAt + 9 * 60;
  const header = b64urlJson({alg: 'RS256', typ: 'JWT'});
  const payload = b64urlJson({iat: issuedAt, exp: expiresAt, iss: String(id)});
  const signingInput = header + '.' + payload;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), key).toString('base64url');
  return signingInput + '.' + signature;
}

export function createGitHubAppJwt(options = {}) {
  return buildJwt(options);
}

export async function loadGitHubAppConfig({env = process.env} = {}) {
  const appId = assertPositiveInteger(env?.WITNESS_GITHUB_APP_ID, 'WITNESS_GITHUB_APP_ID');
  const clientId = assertString(env?.WITNESS_GITHUB_APP_CLIENT_ID, 'WITNESS_GITHUB_APP_CLIENT_ID', 256);
  const clientSecret = assertString(env?.WITNESS_GITHUB_APP_CLIENT_SECRET, 'WITNESS_GITHUB_APP_CLIENT_SECRET', 4096);
  const appSlug = assertString(env?.WITNESS_GITHUB_APP_SLUG, 'WITNESS_GITHUB_APP_SLUG', 128);
  const callbackUrl = assertString(env?.WITNESS_GITHUB_APP_CALLBACK_URL, 'WITNESS_GITHUB_APP_CALLBACK_URL', 2048);
  const stateSecret = assertSecret(env?.WITNESS_PRIVATE_CHECKOUT_STATE_SECRET, 'WITNESS_PRIVATE_CHECKOUT_STATE_SECRET');

  let privateKey = env?.WITNESS_GITHUB_APP_PRIVATE_KEY?.trim() || '';
  if (!privateKey && env?.WITNESS_GITHUB_APP_PRIVATE_KEY_FILE?.trim()) {
    try {
      privateKey = (await fs.readFile(env.WITNESS_GITHUB_APP_PRIVATE_KEY_FILE.trim(), 'utf8')).trim();
    } catch {
      fail('GITHUB_APP_PRIVATE_KEY_UNAVAILABLE', 'GitHub App private key file could not be read.');
    }
  }
  if (!privateKey) {
    fail('GITHUB_APP_PRIVATE_KEY_UNAVAILABLE', 'GitHub App private key is not configured.');
  }

  let callback;
  try {
    callback = new URL(callbackUrl);
  } catch {
    fail('GITHUB_APP_CALLBACK_INVALID', 'GitHub App callback URL must be a valid HTTPS URL.');
  }
  if (callback.protocol !== 'https:' || callback.username || callback.password || callback.port || callback.search || callback.hash) {
    fail('GITHUB_APP_CALLBACK_INVALID', 'GitHub App callback URL must be an exact HTTPS URL without query or hash data.');
  }

  return Object.freeze({
    appId,
    clientId,
    clientSecret,
    appSlug,
    callbackUrl,
    privateKey,
    stateSecret
  });
}

export function issuePrivateCheckoutState({
  repoUrl,
  customerId,
  activationId,
  secret,
  now = new Date(),
  ttlMs = PRIVATE_CHECKOUT_STATE_TTL_MS
} = {}) {
  const repository = parseRepository(repoUrl);
  const customer = assertString(customerId, 'customerId', 256);
  const activation = assertString(activationId, 'activationId', 128);
  const clock = assertDate(now, 'now');
  const stateSecret = assertSecret(secret, 'secret');

  if (!Number.isSafeInteger(ttlMs) || ttlMs < 60_000 || ttlMs > PRIVATE_CHECKOUT_STATE_TTL_MS) {
    fail('GITHUB_APP_STATE_TTL_INVALID', 'Private checkout state TTL must be between 60 seconds and 10 minutes.');
  }

  const nonce = crypto.randomBytes(16).toString('hex');
  const expiresAt = new Date(clock.getTime() + ttlMs).toISOString();
  const payload = {
    contract: PRIVATE_CHECKOUT_STATE_CONTRACT,
    version: 1,
    repoUrl: repository.repoUrl,
    customerId: customer,
    activationId: activation,
    nonce,
    issuedAt: clock.toISOString(),
    expiresAt
  };
  const encoded = b64urlJson(payload);
  return Object.freeze({
    state: encoded + '.' + signState(encoded, stateSecret),
    issuedAt: clock.toISOString(),
    expiresAt,
    repoUrl: repository.repoUrl,
    customerId: customer,
    activationId: activation,
    nonce
  });
}

export function inspectPrivateCheckoutState(token, {secret, now = new Date()} = {}) {
  const stateSecret = assertSecret(secret, 'secret');
  const clock = assertDate(now, 'now');
  const payload = decodeSignedState(token, stateSecret);
  const expiresAt = parseExpiry(payload.expiresAt);
  const issuedAt = Date.parse(assertString(payload.issuedAt, 'issuedAt', 128));

  if (!Number.isFinite(issuedAt) || issuedAt > clock.getTime() + 300_000) {
    fail('GITHUB_APP_STATE_INVALID', 'Private checkout state issuedAt is invalid.');
  }
  if (expiresAt <= clock.getTime()) {
    fail('GITHUB_APP_STATE_EXPIRED', 'Private checkout state has expired.');
  }
  if (expiresAt - clock.getTime() > PRIVATE_CHECKOUT_STATE_TTL_MS + 60_000) {
    fail('GITHUB_APP_STATE_INVALID', 'Private checkout state lifetime exceeds the supported window.');
  }

  const repository = parseRepository(payload.repoUrl);
  const customerId = assertString(payload.customerId, 'customerId', 256);
  const activationId = assertString(payload.activationId, 'activationId', 128);
  const nonce = assertString(payload.nonce, 'nonce', 64);
  if (!/^[a-f0-9]{32}$/.test(nonce)) {
    fail('GITHUB_APP_STATE_INVALID', 'Private checkout state nonce is invalid.');
  }

  return Object.freeze({
    contract: PRIVATE_CHECKOUT_STATE_CONTRACT,
    version: 1,
    repoUrl: repository.repoUrl,
    customerId,
    activationId,
    nonce,
    issuedAt: new Date(issuedAt).toISOString(),
    expiresAt: new Date(expiresAt).toISOString()
  });
}

export async function consumePrivateCheckoutState(token, {secret, consume, now = new Date()} = {}) {
  if (typeof consume !== 'function') {
    fail('GITHUB_APP_REPLAY_GUARD_REQUIRED', 'Private checkout state consumption requires a durable single-use replay guard.');
  }
  const state = inspectPrivateCheckoutState(token, {secret, now});
  let accepted = false;
  try {
    accepted = await consume(state);
  } catch {
    fail('GITHUB_APP_REPLAY_GUARD_ERROR', 'Private checkout state replay guard could not be evaluated.');
  }
  if (accepted !== true) {
    fail('GITHUB_APP_STATE_REPLAYED', 'Private checkout state has already been consumed.');
  }
  return state;
}

export function buildGitHubAppInstallUrl({appSlug, state} = {}) {
  const slug = assertString(appSlug, 'appSlug', 128);
  const signedState = assertString(state, 'state', MAX_STATE_LENGTH);
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(slug)) {
    fail('GITHUB_APP_SLUG_INVALID', 'GitHub App slug contains unsupported characters.');
  }
  return 'https://github.com/apps/' + encodeURIComponent(slug) + '/installations/new?state=' + encodeURIComponent(signedState);
}


function derivePrivateCheckoutPkcePair(state, secret) {
  const stateSecret = assertSecret(secret, 'stateSecret');
  const seed = [
    'witness-private-checkout-pkce.v1',
    state.nonce,
    state.customerId,
    state.activationId,
    state.repoUrl
  ].join('\\u0000');
  const codeVerifier = crypto.createHmac('sha256', stateSecret)
    .update(seed, 'utf8')
    .digest('base64url');
  const codeChallenge = crypto.createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');
  return Object.freeze({
    codeVerifier,
    codeChallenge,
    method: 'S256'
  });
}

export function createGitHubAppPkcePair() {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  return Object.freeze({
    codeVerifier,
    codeChallenge,
    method: 'S256'
  });
}

export function buildGitHubAppUserAuthorizationUrlForState({
  clientId,
  callbackUrl,
  state,
  stateSecret,
  now = new Date()
} = {}) {
  const signedState = assertString(state, 'state', MAX_STATE_LENGTH);
  const inspected = inspectPrivateCheckoutState(signedState, {
    secret: stateSecret,
    now
  });
  const pkce = derivePrivateCheckoutPkcePair(inspected, stateSecret);
  return Object.freeze({
    url: buildGitHubAppUserAuthorizationUrl({
      clientId,
      callbackUrl,
      state: signedState,
      codeChallenge: pkce.codeChallenge
    }),
    codeChallenge: pkce.codeChallenge,
    method: pkce.method
  });
}

export function buildGitHubAppUserAuthorizationUrl({
  clientId,
  callbackUrl,
  state,
  codeChallenge
} = {}) {
  const client = assertString(clientId, 'clientId', 256);
  const callback = assertString(callbackUrl, 'callbackUrl', 2048);
  const signedState = assertString(state, 'state', MAX_STATE_LENGTH);
  const challenge = assertString(codeChallenge, 'codeChallenge', 128);

  let callbackUrlObject;
  try {
    callbackUrlObject = new URL(callback);
  } catch {
    fail('GITHUB_APP_CALLBACK_INVALID', 'GitHub App callback URL must be a valid HTTPS URL.');
  }

  if (
    callbackUrlObject.protocol !== 'https:' ||
    callbackUrlObject.username ||
    callbackUrlObject.password ||
    callbackUrlObject.port ||
    callbackUrlObject.search ||
    callbackUrlObject.hash
  ) {
    fail('GITHUB_APP_CALLBACK_INVALID', 'GitHub App callback URL must be an exact HTTPS URL without query or hash data.');
  }

  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
    fail('GITHUB_APP_PKCE_INVALID', 'GitHub App PKCE code challenge must be a 43-character S256 value.');
  }

  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', client);
  url.searchParams.set('redirect_uri', callbackUrlObject.toString());
  url.searchParams.set('state', signedState);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

async function readResponseText(response) {
  if (!response || typeof response.text !== 'function') {
    fail('GITHUB_APP_PROVIDER_RESPONSE_INVALID', 'GitHub returned an unreadable response.');
  }
  const text = await response.text();
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
    fail('GITHUB_APP_PROVIDER_RESPONSE_TOO_LARGE', 'GitHub response exceeded the safety limit.');
  }
  return text;
}

async function requestJson({
  endpoint,
  method = 'GET',
  token,
  body = undefined,
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000,
  accept = 'application/vnd.github+json'
} = {}) {
  if (typeof fetchImpl !== 'function') {
    fail('GITHUB_APP_FETCH_UNAVAILABLE', 'GitHub App verification requires fetch().');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 15000) {
    fail('GITHUB_APP_TIMEOUT_INVALID', 'GitHub App verification timeout must be between 1000 and 15000 milliseconds.');
  }

  const headers = {
    Accept: accept,
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    'User-Agent': 'WITNESS-Engine-Private-Repository-Verification'
  };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
        signal: controller.signal
      });
    } catch (error) {
      fail('GITHUB_APP_PROVIDER_ERROR', 'GitHub repository verification request failed.', {
        reason: error?.name === 'AbortError' ? 'timeout' : 'network'
      });
    }

    if (response.status >= 300 && response.status < 400) {
      fail('GITHUB_APP_PROVIDER_REDIRECT', 'GitHub repository verification rejected an unexpected redirect.');
    }

    const text = await readResponseText(response);
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        fail('GITHUB_APP_PROVIDER_RESPONSE_INVALID', 'GitHub returned an invalid JSON response.');
      }
    }

    if (response.status < 200 || response.status >= 300) {
      fail('GITHUB_APP_PROVIDER_REJECTED', 'GitHub rejected the private repository verification request.', {
        status: response.status
      });
    }

    return parsed ?? {};
  } finally {
    clearTimeout(timer);
  }
}

async function exchangeUserAccessToken({
  config,
  code,
  codeVerifier,
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000
} = {}) {
  const verificationCode = assertString(code, 'oauthCode', 4096);
  const verifier = assertString(codeVerifier, 'codeVerifier', 512);

  if (typeof fetchImpl !== 'function') {
    fail('GITHUB_APP_FETCH_UNAVAILABLE', 'GitHub App user authorization requires fetch().');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      const body = new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code: verificationCode,
        redirect_uri: config.callbackUrl,
        code_verifier: verifier
      }).toString();
      response = await fetchImpl(GITHUB_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'WITNESS-Engine-Private-Repository-Verification'
        },
        body,
        redirect: 'manual',
        signal: controller.signal
      });
    } catch (error) {
      fail('GITHUB_APP_PROVIDER_ERROR', 'GitHub user authorization exchange failed.', {
        reason: error?.name === 'AbortError' ? 'timeout' : 'network'
      });
    }

    if (response.status >= 300 && response.status < 400) {
      fail('GITHUB_APP_PROVIDER_REDIRECT', 'GitHub user authorization exchange rejected an unexpected redirect.');
    }

    const text = await readResponseText(response);
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      fail('GITHUB_APP_PROVIDER_RESPONSE_INVALID', 'GitHub user authorization exchange returned invalid JSON.');
    }

    if (response.status < 200 || response.status >= 300 || typeof parsed?.access_token !== 'string' || !parsed.access_token.trim()) {
      fail('GITHUB_APP_USER_AUTH_FAILED', 'GitHub user authorization could not be verified.');
    }

    return parsed.access_token.trim();
  } finally {
    clearTimeout(timer);
  }
}

async function resolveInstallation({
  appJwt,
  appId,
  installationId,
  repository,
  fetchImpl,
  timeoutMs
} = {}) {
  const id = assertPositiveInteger(installationId, 'installationId');
  const repositoryInstallation = await requestJson({
    endpoint: GITHUB_API_BASE + '/repos/' + encodeURIComponent(repository.owner) + '/' + encodeURIComponent(repository.repo) + '/installation',
    token: appJwt,
    fetchImpl,
    timeoutMs
  });

  if (assertPositiveInteger(repositoryInstallation.id, 'repositoryInstallation.id') !== id) {
    fail('GITHUB_APP_INSTALLATION_MISMATCH', 'The selected repository is bound to a different GitHub App installation.');
  }
  if (assertPositiveInteger(repositoryInstallation.app_id, 'repositoryInstallation.app_id') !== assertPositiveInteger(appId, 'appId')) {
    fail('GITHUB_APP_APPLICATION_MISMATCH', 'The selected repository is not bound to the configured WITNESS GitHub App.');
  }

  const installation = await requestJson({
    endpoint: GITHUB_API_BASE + '/app/installations/' + id,
    token: appJwt,
    fetchImpl,
    timeoutMs
  });

  if (assertPositiveInteger(installation.app_id, 'installation.app_id') !== assertPositiveInteger(appId, 'appId')) {
    fail('GITHUB_APP_APPLICATION_MISMATCH', 'The installation does not belong to the configured WITNESS GitHub App.');
  }

  if (installation.suspended_at || installation.suspended_by) {
    fail('GITHUB_APP_INSTALLATION_SUSPENDED', 'The GitHub App installation is suspended.');
  }

  return Object.freeze({
    id,
    accountId: assertPositiveInteger(installation.account?.id, 'installation.account.id'),
    accountLogin: assertString(installation.account?.login, 'installation.account.login', 256),
    repositorySelection: assertString(installation.repository_selection, 'installation.repository_selection', 64)
  });
}

export async function verifyPrivateCheckoutInstallationHint({
  stateToken,
  stateSecret,
  installationId,
  config,
  fetchImpl = globalThis.fetch,
  now = new Date(),
  timeoutMs = 5000
} = {}) {
  if (!config || typeof config !== 'object') {
    fail('GITHUB_APP_CONFIG_REQUIRED', 'GitHub App configuration is required.');
  }
  const state = inspectPrivateCheckoutState(stateToken, {
    secret: stateSecret,
    now
  });
  const repository = parseRepository(state.repoUrl);
  const appJwt = buildJwt({
    appId: config.appId,
    privateKey: config.privateKey,
    now
  });
  return resolveInstallation({
    appJwt,
    appId: config.appId,
    installationId,
    repository,
    fetchImpl,
    timeoutMs
  });
}

async function resolveUserContext({userToken, appId, installationId, repository, fetchImpl, timeoutMs} = {}) {
  const user = await requestJson({
    endpoint: GITHUB_API_BASE + '/user',
    token: userToken,
    fetchImpl,
    timeoutMs
  });

  const userId = assertPositiveInteger(user.id, 'user.id');
  const userLogin = assertString(user.login, 'user.login', 256);

  const installations = await requestJson({
    endpoint: GITHUB_API_BASE + '/user/installations?per_page=100&page=1',
    token: userToken,
    fetchImpl,
    timeoutMs
  });

  const match = Array.isArray(installations.installations)
    ? installations.installations.find((item) => Number(item?.id) === Number(installationId))
    : null;

  if (!match) {
    fail('GITHUB_APP_USER_INSTALLATION_MISMATCH', 'The authorized GitHub user is not authorized for this App installation.');
  }

  if (assertPositiveInteger(match.app_id, 'userInstallation.app_id') !== assertPositiveInteger(appId, 'appId')) {
    fail('GITHUB_APP_APPLICATION_MISMATCH', 'The authorized user installation belongs to a different GitHub App.');
  }

  const repositoryAccess = await requestJson({
    endpoint: GITHUB_API_BASE + '/repos/' + encodeURIComponent(repository.owner) + '/' + encodeURIComponent(repository.repo),
    token: userToken,
    fetchImpl,
    timeoutMs
  });

  const expectedFullName = repository.owner + '/' + repository.repo;
  if (String(repositoryAccess.full_name || '').toLowerCase() !== expectedFullName.toLowerCase()) {
    fail('GITHUB_APP_REPOSITORY_MISMATCH', 'The authorized GitHub user token resolved to a different repository.');
  }
  if (repositoryAccess.private !== true) {
    fail('GITHUB_APP_REPOSITORY_NOT_PRIVATE', 'The selected repository is not private.');
  }

  return Object.freeze({
    userId,
    userLogin,
    repositoryId: assertPositiveInteger(repositoryAccess.id, 'repository.id'),
    repositoryFullName: assertString(repositoryAccess.full_name, 'repository.full_name', 512)
  });
}

async function createScopedInstallationToken({
  appJwt,
  installationId,
  repositoryId,
  fetchImpl,
  timeoutMs
} = {}) {
  const result = await requestJson({
    endpoint: GITHUB_API_BASE + '/app/installations/' + encodeURIComponent(String(installationId)) + '/access_tokens',
    method: 'POST',
    token: appJwt,
    body: {
      repository_ids: [assertPositiveInteger(repositoryId, 'repositoryId')],
      permissions: {
        contents: 'read',
        metadata: 'read'
      }
    },
    fetchImpl,
    timeoutMs
  });

  if (typeof result.token !== 'string' || !result.token.trim()) {
    fail('GITHUB_APP_INSTALLATION_TOKEN_INVALID', 'GitHub did not return a valid installation access token.');
  }

  return result.token.trim();
}

async function readExactPrivateChallengeFile({
  installationToken,
  repository,
  filePath,
  expectedContent,
  fetchImpl,
  timeoutMs
} = {}) {
  const path = assertString(filePath, 'filePath', 512);
  if (!path.startsWith('.witness-checkout-') || !/^[a-z0-9._/-]+$/i.test(path)) {
    fail('GITHUB_APP_FILE_PATH_INVALID', 'Private repository verification file path is invalid.');
  }

  const result = await requestJson({
    endpoint: GITHUB_API_BASE + '/repos/' +
      encodeURIComponent(repository.owner) + '/' +
      encodeURIComponent(repository.repo) +
      '/contents/' + path.split('/').map(encodeURIComponent).join('/'),
    token: installationToken,
    fetchImpl,
    timeoutMs
  });

  if (result.type !== 'file' || result.encoding !== 'base64' || typeof result.content !== 'string') {
    fail('GITHUB_APP_FILE_INVALID', 'The private repository verification object is not an exact file.');
  }

  const body = Buffer.from(result.content.replace(/\n/g, ''), 'base64').toString('utf8');
  if (Buffer.byteLength(body, 'utf8') > MAX_FILE_BYTES) {
    fail('GITHUB_APP_FILE_TOO_LARGE', 'The private repository verification file exceeded the safety limit.');
  }
  if (body !== expectedContent) {
    fail('GITHUB_APP_CONTENT_MISMATCH', 'The private repository verification file content does not match the issued challenge.');
  }

  return body;
}

export async function verifyPrivateRepositoryChallenge({
  token,
  challengeSecret,
  stateToken,
  stateSecret,
  installationId,
  oauthCode,
  config,
  consume,
  fetchImpl = globalThis.fetch,
  now = new Date(),
  timeoutMs = 5000
} = {}) {
  const challenge = inspectCheckoutRepositoryChallenge(token, {
    secret: challengeSecret,
    now
  });
  const stateInspection = inspectPrivateCheckoutState(stateToken, {
    secret: stateSecret,
    now
  });

  if (stateInspection.repoUrl !== challenge.repoUrl) {
    fail('GITHUB_APP_STATE_REPOSITORY_MISMATCH', 'Private checkout state does not match the repository challenge.');
  }

  const state = await consumePrivateCheckoutState(stateToken, {
    secret: stateSecret,
    consume,
    now
  });

  if (!config || typeof config !== 'object') {
    fail('GITHUB_APP_CONFIG_REQUIRED', 'GitHub App configuration is required.');
  }

  const appJwt = buildJwt({
    appId: config.appId,
    privateKey: config.privateKey,
    now
  });

  const repository = parseRepository(state.repoUrl);
  const pkce = derivePrivateCheckoutPkcePair(state, stateSecret);
  const installation = await resolveInstallation({
    appJwt,
    appId: config.appId,
    installationId,
    repository,
    fetchImpl,
    timeoutMs
  });

  const userToken = await exchangeUserAccessToken({
    config,
    code: oauthCode,
    codeVerifier: pkce.codeVerifier,
    fetchImpl,
    timeoutMs
  });

  const userContext = await resolveUserContext({
    userToken,
    appId: config.appId,
    installationId: installation.id,
    repository,
    fetchImpl,
    timeoutMs
  });

  const installationToken = await createScopedInstallationToken({
    appJwt,
    installationId: installation.id,
    repositoryId: userContext.repositoryId,
    fetchImpl,
    timeoutMs
  });

  const body = await readExactPrivateChallengeFile({
    installationToken,
    repository,
    filePath: challenge.filePath,
    expectedContent: challenge.fileContent,
    fetchImpl,
    timeoutMs
  });

  const proofHash = crypto.createHash('sha256');
  proofHash.update(JSON.stringify({
    contract: PRIVATE_REPOSITORY_BINDING_CONTRACT,
    repoId: userContext.repositoryId,
    repoUrl: challenge.repoUrl,
    installationId: installation.id,
    userId: userContext.userId,
    customerId: state.customerId,
    activationId: state.activationId,
    contentSha256: crypto.createHash('sha256').update(body, 'utf8').digest('hex')
  }));

  return Object.freeze({
    schema: 'witness-repository-binding.v1',
    status: 'verified',
    repoUrl: state.repoUrl,
    method: 'github-app-installation-content',
    customerId: state.customerId,
    activationId: state.activationId,
    proofId: 'github-app:' + proofHash.digest('hex'),
    userId: userContext.userId,
    userLogin: userContext.userLogin,
    installationId: installation.id,
    installationAccountId: installation.accountId,
    installationAccountLogin: installation.accountLogin,
    repositoryId: userContext.repositoryId,
    repositoryFullName: userContext.repositoryFullName,
    verifiedAt: new Date(now).toISOString(),
    challengeExpiresAt: challenge.expiresAt,
    challengeFilePath: challenge.filePath
  });
}
