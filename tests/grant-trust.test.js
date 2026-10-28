import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  createLocalAuthorization,
  grantSigningBytes,
  issueRemoteAuthorization,
  validateAuthorization,
  verifyAuthorizationGrant
} from '../src/authorization.js';
import { loadInstallIdentity } from '../src/install-identity.js';
import { assertScanTarget } from '../src/target-guard.js';

// HD-03: local grants are operator-attested and signed by this installation's key; public-site
// grants validate only against WITNESS Authority keys. Grants never carry their own trust.

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'witness-grant-trust-'));
process.env.WITNESS_HOME = home;
process.on('exit', () => fs.rmSync(home, {recursive: true, force: true}));

const LOCAL = 'http://127.0.0.1:8787';
const PUBLIC = 'https://shop.example.com';

function authoritySigner(kid = 'authority-grant-test') {
  const {publicKey, privateKey} = crypto.generateKeyPairSync('ed25519');
  return {
    signer: {kid, sign: async (bytes) => crypto.sign(null, bytes, privateKey).toString('base64url')},
    trusted: {[kid]: publicKey.export({type: 'spki', format: 'pem'})}
  };
}

const verification = {method: 'https-file', origin: PUBLIC, verifiedAt: new Date().toISOString(), tokenHash: 'a'.repeat(64), proof: {type: 'https-file', url: PUBLIC + '/.well-known/witness-verification.txt'}};

// Re-signs a grant with this installation's key, to build well-signed but invalid grants.
function resignLocal(grant) {
  const identity = loadInstallIdentity({create: false});
  const copy = {...grant};
  delete copy.signing;
  return {...copy, signing: {algorithm: 'Ed25519', kid: identity.kid, signature: identity.sign(grantSigningBytes(copy))}};
}

test('local grants are operator-attested, never claim ownership, and record provenance', async () => {
  const grant = await createLocalAuthorization({url: LOCAL, repo: '.', ttlHours: 1});
  assert.equal(grant.schema, 'witness-authorization.v2');
  assert.equal(grant.assurance, 'operator-attested');
  assert.equal(grant.ownershipVerified, false);
  assert.match(grant.statement, /does not verify ownership/);
  assert.equal(grant.issuer.type, 'local-installation');
  assert.equal(grant.signing.publicKey, undefined);
  assert.deepEqual(verifyAuthorizationGrant(grant, {url: LOCAL}), {
    valid: true, issuerType: 'local-installation', issuerKid: grant.issuer.kid, authorizationType: 'local-repository',
    assurance: 'operator-attested', ownershipVerified: false, fingerprint: grant.fingerprint
  });
});

test('forged and legacy grants are rejected', async () => {
  const grant = await createLocalAuthorization({url: LOCAL, repo: '.', ttlHours: 1});
  // Signed with an attacker key under this installation's kid, embedding the attacker key.
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const forged = {...grant, scopes: ['read', 'safe-exploration', 'reproduction']};
  delete forged.signing;
  forged.signing = {algorithm: 'Ed25519', kid: grant.issuer.kid, publicKey: publicKey.export({type: 'spki', format: 'pem'}), signature: crypto.sign(null, grantSigningBytes(forged), privateKey).toString('base64url')};
  assert.throws(() => validateAuthorization(forged, {url: LOCAL}), error => error.code === 'GRANT_SIGNATURE_INVALID');

  assert.throws(() => validateAuthorization({...grant, scopes: [...grant.scopes, 'destructive']}, {url: LOCAL}), error => error.code === 'GRANT_SIGNATURE_INVALID');
  assert.throws(() => validateAuthorization({...grant, signing: {...grant.signing, kid: 'other'}}, {url: LOCAL}), error => error.code === 'GRANT_SIGNATURE_INVALID');
  assert.throws(() => validateAuthorization({...grant, schema: 'witness-authorization.v1'}, {url: LOCAL}), error => error.code === 'GRANT_LEGACY_UNTRUSTED');
  assert.throws(() => validateAuthorization({...grant, issuer: {type: 'self', kid: grant.issuer.kid}}, {url: LOCAL}), error => error.code === 'GRANT_ISSUER_UNKNOWN');
});

test('a local grant from another installation is not trusted here', async () => {
  const grant = await createLocalAuthorization({url: LOCAL, repo: '.', ttlHours: 1});
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'witness-grant-other-'));
  process.env.WITNESS_HOME = other;
  try {
    assert.throws(() => validateAuthorization(grant, {url: LOCAL}), error => error.code === 'GRANT_ISSUER_UNKNOWN');
  } finally {
    process.env.WITNESS_HOME = home;
    fs.rmSync(other, {recursive: true, force: true});
  }
});

test('grants are enforced for scope, origin and validity window', async () => {
  const grant = await createLocalAuthorization({url: LOCAL, repo: '.', ttlHours: 1, scopes: ['read']});
  assert.throws(() => validateAuthorization(grant, {url: LOCAL, requiredScopes: ['read', 'safe-exploration']}), error => error.code === 'GRANT_SCOPE_MISSING');
  assert.throws(() => validateAuthorization(grant, {url: 'http://127.0.0.1:9999'}), error => error.code === 'GRANT_ORIGIN_MISMATCH');
  assert.throws(() => validateAuthorization(grant, {url: LOCAL, nowValue: new Date(Date.now() + 2 * 3_600_000)}), error => error.code === 'GRANT_EXPIRED');
  assert.throws(() => validateAuthorization(grant, {url: LOCAL, nowValue: new Date(Date.now() - 3_600_000)}), error => error.code === 'GRANT_NOT_YET_VALID');

  await assert.rejects(createLocalAuthorization({url: LOCAL, repo: '.', ttlHours: 169}), error => error.code === 'GRANT_TTL_INVALID');
  await assert.rejects(createLocalAuthorization({url: LOCAL, repo: '.', scopes: ['read', 'destructive']}), error => error.code === 'GRANT_SCOPE_INVALID');
  const tooLong = resignLocal({...grant, expiresAt: new Date(Date.parse(grant.issuedAt) + 200 * 3_600_000).toISOString()});
  assert.throws(() => validateAuthorization(tooLong, {url: LOCAL}), error => error.code === 'GRANT_TTL_INVALID');
  const badScope = resignLocal({...grant, scopes: ['read', 'destructive']});
  assert.throws(() => validateAuthorization(badScope, {url: LOCAL}), error => error.code === 'GRANT_SCOPE_INVALID');
});

test('local grants cannot cover public sites or claim verified ownership', async () => {
  await assert.rejects(createLocalAuthorization({url: PUBLIC, repo: '.'}), /restricted to local\/private development targets/);
  const grant = await createLocalAuthorization({url: LOCAL, repo: '.', ttlHours: 1});
  const publicTarget = resignLocal({...grant, target: {origin: PUBLIC, protocol: 'https:', hostname: 'shop.example.com', port: null}});
  assert.throws(() => validateAuthorization(publicTarget, {url: PUBLIC}), error => error.code === 'GRANT_TARGET_INVALID');
  const claimsOwnership = resignLocal({...grant, ownershipVerified: true});
  assert.throws(() => validateAuthorization(claimsOwnership, {url: LOCAL}), error => error.code === 'GRANT_TYPE_MISMATCH');
  const relabelled = resignLocal({...grant, authorizationType: 'domain-verified'});
  assert.throws(() => validateAuthorization(relabelled, {url: LOCAL}), error => error.code === 'GRANT_TYPE_MISMATCH');
});

test('public-site grants need the Authority and validate only against Authority keys', async () => {
  await assert.rejects(issueRemoteAuthorization({url: PUBLIC, verification}), error => error.code === 'GRANT_AUTHORITY_REQUIRED');
  const {signer, trusted} = authoritySigner();
  await assert.rejects(issueRemoteAuthorization({url: LOCAL, verification: {...verification, origin: LOCAL}, signer}), error => error.code === 'GRANT_TARGET_INVALID');

  const grant = await issueRemoteAuthorization({url: PUBLIC, verification, signer, ttlHours: 1});
  assert.equal(grant.assurance, 'authority-verified');
  assert.equal(grant.ownershipVerified, true);
  assert.throws(() => validateAuthorization(grant, {url: PUBLIC}), error => error.code === 'GRANT_ISSUER_UNTRUSTED');
  assert.equal(verifyAuthorizationGrant(grant, {url: PUBLIC, trustedAuthorityKeys: trusted}).ownershipVerified, true);

  const impostor = authoritySigner(signer.kid);
  const forged = await issueRemoteAuthorization({url: PUBLIC, verification, signer: impostor.signer, ttlHours: 1});
  assert.throws(() => validateAuthorization(forged, {url: PUBLIC, trustedAuthorityKeys: trusted}), error => error.code === 'GRANT_SIGNATURE_INVALID');
});

test('development mode does not relax target authorization', async () => {
  process.env.WITNESS_UNLICENSED_DEV = '1';
  try {
    const {signer} = authoritySigner();
    const grant = await issueRemoteAuthorization({url: PUBLIC, verification, signer, ttlHours: 1});
    assert.throws(() => validateAuthorization(grant, {url: PUBLIC}), error => error.code === 'GRANT_ISSUER_UNTRUSTED');
    const local = await createLocalAuthorization({url: LOCAL, repo: '.', ttlHours: 1});
    assert.throws(() => validateAuthorization({...local, schema: 'witness-authorization.v1'}, {url: LOCAL}), error => error.code === 'GRANT_LEGACY_UNTRUSTED');
    await assert.rejects(assertScanTarget({url: PUBLIC, authorization: grant}), error => ['GRANT_ISSUER_UNTRUSTED'].includes(error.code) || /restricted|DNS/.test(error.message));
  } finally {
    delete process.env.WITNESS_UNLICENSED_DEV;
  }
});

test('scan target guard rejects an untrusted grant for a local target', async () => {
  const {signer} = authoritySigner();
  const grant = await createLocalAuthorization({url: LOCAL, repo: '.', ttlHours: 1});
  const tampered = {...grant, target: {...grant.target, origin: 'http://127.0.0.1:9999'}};
  await assert.rejects(assertScanTarget({url: 'http://127.0.0.1:9999', authorization: tampered}), error => error.code === 'GRANT_SIGNATURE_INVALID');
  assert.equal(typeof signer.kid, 'string');
});
