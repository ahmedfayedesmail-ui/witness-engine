import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createTargetGrantAuthority, defaultTargetGuard, TARGET_GRANT_SIGNING_PURPOSE } from '../services/target-grant-authority/service.js';
import { createTargetGrantHttpHandler, MAX_REQUEST_BYTES } from '../services/target-grant-authority/http-handler.js';
import { normalizeTarget, verifyAuthorizationGrant } from '../src/authorization.js';

// The Authority-side issuer for public-site grants: authentication, SSRF guard, single-use
// challenges, rate limits and token-free audit. Local only; it is not mounted under api/.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = 'https://shop.example.com';
const ALICE = 'alice-token-' + 'a'.repeat(24);
const BOB = 'bob-token-' + 'b'.repeat(24);
const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');

function setup(overrides = {}) {
  const {publicKey, privateKey} = crypto.generateKeyPairSync('ed25519');
  const kid = 'target-grant-test';
  const audit = [];
  const verified = [];
  const challengeStore = new Map();
  const authority = createTargetGrantAuthority({
    keyProvider: {
      async getSigner({purpose}) {
        assert.equal(purpose, TARGET_GRANT_SIGNING_PURPOSE);
        return {kid, sign: async (bytes) => crypto.sign(null, bytes, privateKey).toString('base64url')};
      }
    },
    principals: {alice: sha(ALICE), bob: sha(BOB)},
    targetGuard: async (url) => normalizeTarget(url),
    ownershipVerifier: async (origin, {method, challenge}) => {
      verified.push({origin, token: challenge.token});
      return {method, origin, verifiedAt: new Date().toISOString(), tokenHash: sha(challenge.token), proof: {type: method}};
    },
    audit: (entry) => audit.push(entry),
    challengeStore,
    ...overrides
  });
  return {authority, audit, verified, challengeStore, trusted: {[kid]: publicKey.export({type: 'spki', format: 'pem'})}};
}

const bearer = (token) => 'Bearer ' + token;

test('a verified challenge yields an Authority grant that the CLI accepts with the Authority key', async () => {
  const {authority, audit, trusted} = setup();
  const challenge = await authority.createChallenge({authorization: bearer(ALICE), url: TARGET + '/checkout'});
  assert.equal(challenge.origin, TARGET);
  const grant = await authority.issueGrant({authorization: bearer(ALICE), challengeId: challenge.challengeId, ttlHours: 2});
  assert.equal(grant.issuer.type, 'witness-authority');
  assert.equal(grant.provenance.principal, 'alice');
  assert.equal(grant.provenance.challengeId, challenge.challengeId);
  const result = verifyAuthorizationGrant(grant, {url: TARGET, requiredScopes: ['read', 'safe-exploration'], trustedAuthorityKeys: trusted});
  assert.equal(result.ownershipVerified, true);
  assert.equal(result.assurance, 'authority-verified');

  const serialized = JSON.stringify(audit);
  assert.doesNotMatch(serialized, new RegExp(ALICE));
  assert.doesNotMatch(serialized, new RegExp(challenge.token));
  assert.deepEqual(audit.map((entry) => entry.event), ['challenge-created', 'grant-issued']);
});

test('requests without a known bearer token are refused', async () => {
  const {authority} = setup();
  for (const authorization of [undefined, '', 'Basic abc', 'Bearer short', bearer('unknown-token-' + 'z'.repeat(24))]) {
    await assert.rejects(authority.createChallenge({authorization, url: TARGET}), (error) => error.status === 401, String(authorization));
  }
});

test('the default SSRF guard refuses non-HTTPS, non-default ports and restricted addresses', async () => {
  const cases = [
    ['http://shop.example.com', 'TARGET_HTTPS_REQUIRED'],
    ['https://shop.example.com:8443', 'TARGET_PORT_FORBIDDEN'],
    ['https://127.0.0.1', 'TARGET_RESTRICTED'],
    ['https://169.254.169.254', 'TARGET_RESTRICTED'],
    ['https://100.100.100.200', 'TARGET_RESTRICTED'],
    ['https://[::ffff:a9fe:a9fe]', 'TARGET_RESTRICTED'],
    ['https://[::1]', 'TARGET_RESTRICTED']
  ];
  for (const [url, code] of cases) await assert.rejects(defaultTargetGuard(url), (error) => error.code === code, url);

  const {authority} = setup({targetGuard: defaultTargetGuard});
  await assert.rejects(authority.createChallenge({authorization: bearer(ALICE), url: 'https://10.0.0.5'}), (error) => error.code === 'TARGET_RESTRICTED');
});

test('challenges are bound to their principal, single use and time limited', async () => {
  const {authority, challengeStore, verified} = setup();
  const challenge = await authority.createChallenge({authorization: bearer(ALICE), url: TARGET});
  await assert.rejects(authority.issueGrant({authorization: bearer(BOB), challengeId: challenge.challengeId}), (error) => error.code === 'CHALLENGE_PRINCIPAL_MISMATCH');
  await authority.issueGrant({authorization: bearer(ALICE), challengeId: challenge.challengeId});
  await assert.rejects(authority.issueGrant({authorization: bearer(ALICE), challengeId: challenge.challengeId}), (error) => error.code === 'CHALLENGE_CONSUMED');
  await assert.rejects(authority.issueGrant({authorization: bearer(ALICE), challengeId: 'tgc_missing'}), (error) => error.code === 'CHALLENGE_UNKNOWN');

  const stale = await authority.createChallenge({authorization: bearer(ALICE), url: TARGET});
  challengeStore.get(stale.challengeId).challenge.expiresAt = new Date(Date.now() - 1000).toISOString();
  await assert.rejects(authority.issueGrant({authorization: bearer(ALICE), challengeId: stale.challengeId}), (error) => error.code === 'CHALLENGE_EXPIRED');
  assert.equal(verified.length, 1);
});

test('failed ownership verification consumes the challenge and issues nothing', async () => {
  const {authority, audit} = setup({ownershipVerifier: async () => { throw new Error('Verification token was not found'); }});
  const challenge = await authority.createChallenge({authorization: bearer(ALICE), url: TARGET});
  await assert.rejects(authority.issueGrant({authorization: bearer(ALICE), challengeId: challenge.challengeId}), (error) => error.code === 'OWNERSHIP_NOT_VERIFIED' && error.status === 403);
  await assert.rejects(authority.issueGrant({authorization: bearer(ALICE), challengeId: challenge.challengeId}), (error) => error.code === 'CHALLENGE_CONSUMED');
  assert.equal(audit.at(-1).event, 'grant-denied');

  const mismatch = setup({ownershipVerifier: async (origin, {method}) => ({method, origin: 'https://other.example.com'})});
  const other = await mismatch.authority.createChallenge({authorization: bearer(ALICE), url: TARGET});
  await assert.rejects(mismatch.authority.issueGrant({authorization: bearer(ALICE), challengeId: other.challengeId}), (error) => error.code === 'OWNERSHIP_NOT_VERIFIED');
});

test('grant requests are bounded in lifetime and scope', async () => {
  const {authority} = setup();
  const first = await authority.createChallenge({authorization: bearer(ALICE), url: TARGET});
  await assert.rejects(authority.issueGrant({authorization: bearer(ALICE), challengeId: first.challengeId, ttlHours: 169}), (error) => error.code === 'TTL_INVALID');
  const second = await authority.createChallenge({authorization: bearer(ALICE), url: TARGET});
  await assert.rejects(authority.issueGrant({authorization: bearer(ALICE), challengeId: second.challengeId, scopes: ['read', 'destructive']}), (error) => error.code === 'GRANT_SCOPE_INVALID' && error.status === 400);
});

test('per-principal and per-origin rate limits apply', async () => {
  const {authority, audit} = setup({rateLimits: {challengesPerPrincipalPerHour: 2, grantsPerPrincipalPerHour: 5, challengesPerOriginPerHour: 5}});
  await authority.createChallenge({authorization: bearer(ALICE), url: TARGET});
  await authority.createChallenge({authorization: bearer(ALICE), url: TARGET});
  await assert.rejects(authority.createChallenge({authorization: bearer(ALICE), url: TARGET}), (error) => error.status === 429);
  assert.equal(audit.at(-1).event, 'rate-limited');

  const origin = setup({rateLimits: {challengesPerPrincipalPerHour: 10, grantsPerPrincipalPerHour: 10, challengesPerOriginPerHour: 1}});
  await origin.authority.createChallenge({authorization: bearer(ALICE), url: TARGET});
  await assert.rejects(origin.authority.createChallenge({authorization: bearer(BOB), url: TARGET}), (error) => error.status === 429);
});

test('HTTP handler enforces method, content type, size and authentication', async () => {
  const {authority, trusted} = setup();
  const server = http.createServer(createTargetGrantHttpHandler(authority));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (route, body, headers = {}) => fetch(base + route, {method: 'POST', headers: {'content-type': 'application/json', authorization: bearer(ALICE), ...headers}, body: typeof body === 'string' ? body : JSON.stringify(body)});
  try {
    assert.equal((await fetch(base + '/v1/target-grants/challenges')).status, 404);
    assert.equal((await post('/v1/target-grants/challenges', {url: TARGET}, {'content-type': 'text/plain'})).status, 415);
    assert.equal((await post('/v1/target-grants/challenges', {url: TARGET}, {authorization: ''})).status, 401);
    assert.equal((await post('/v1/target-grants/challenges', '{"url":"' + 'x'.repeat(MAX_REQUEST_BYTES) + '"}')).status, 413);
    assert.equal((await post('/v1/target-grants/challenges', '[1]')).status, 400);

    const challenge = await (await post('/v1/target-grants/challenges', {url: TARGET})).json();
    const response = await post('/v1/target-grants', {challengeId: challenge.challengeId, ttlHours: 1});
    assert.equal(response.status, 201);
    const {grant} = await response.json();
    assert.equal(verifyAuthorizationGrant(grant, {url: TARGET, trustedAuthorityKeys: trusted}).valid, true);
  } finally {
    server.close();
  }
});

test('the target-grant Authority is not mounted under api/ (not deployed)', async () => {
  const files = [];
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else files.push(full);
    }
  }
  await walk(path.join(ROOT, 'api'));
  for (const file of files) assert.doesNotMatch(await fs.readFile(file, 'utf8'), /target-grant-authority/, file);
});
