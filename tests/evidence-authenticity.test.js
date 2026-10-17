import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  EVIDENCE_PUBLISHER_SIGNATURE_SCHEMA,
  signEvidenceManifest,
  verifyEvidenceManifestSignature
} from '../src/evidence-signing.js';
import {createEvidenceStore, verifyEvidenceBundle} from '../src/evidence.js';

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'witness-evidence-auth-'));
}

function keyPair() {
  return crypto.generateKeyPairSync('ed25519');
}

function signerFrom(privateKey, kid = 'publisher-test-1') {
  return Object.freeze({
    kid,
    sign: (bytes) => crypto.sign(null, bytes, privateKey).toString('base64url')
  });
}

test('signed evidence finalization binds the manifest to the evidence log', async () => {
  const dir = await tempDir();
  const {privateKey, publicKey} = keyPair();
  const store = await createEvidenceStore(dir, {runId:'run_001'}, {
    publisherSigner: signerFrom(privateKey)
  });

  await store.append('run.started', {url:'https://example.test'});
  await store.append('finding.confirmed', {code:'TEST-001'});
  const manifest = await store.finalize({status:'complete'});

  assert.equal(manifest.publisherSignature.schema, EVIDENCE_PUBLISHER_SIGNATURE_SCHEMA);
  assert.equal(manifest.publisherSignature.algorithm, 'Ed25519');
  assert.equal(manifest.publisherSignature.kid, 'publisher-test-1');
  assert.match(manifest.evidenceSha256, /^[a-f0-9]{64}$/);

  const verification = await verifyEvidenceBundle(dir, {
    publicKeys: {'publisher-test-1': publicKey}
  });
  assert.equal(verification.valid, true);
  assert.equal(verification.authenticated, true);
  assert.equal(verification.chainValid, true);
  assert.equal(verification.evidenceDigestValid, true);
  assert.equal(verification.publisherSignature.valid, true);
});

test('manifest tampering invalidates publisher authenticity', async () => {
  const dir = await tempDir();
  const {privateKey, publicKey} = keyPair();
  const store = await createEvidenceStore(dir, {runId:'run_002'}, {
    publisherSigner: signerFrom(privateKey)
  });
  await store.append('run.started', {ok:true});
  await store.finalize({status:'complete'});

  const manifestPath = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  manifest.status = 'forged';
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  const verification = await verifyEvidenceBundle(dir, {
    publicKeys: {'publisher-test-1': publicKey}
  });
  assert.equal(verification.valid, false);
  assert.equal(verification.authenticated, false);
  assert.equal(verification.publisherSignature.reason, 'publisher-signature-invalid');
});

test('evidence log tampering is detected through both the hash chain and signed digest', async () => {
  const dir = await tempDir();
  const {privateKey, publicKey} = keyPair();
  const store = await createEvidenceStore(dir, {runId:'run_003'}, {
    publisherSigner: signerFrom(privateKey)
  });
  await store.append('run.started', {ok:true});
  await store.finalize({status:'complete'});

  const evidencePath = path.join(dir, 'evidence.jsonl');
  const raw = await fs.readFile(evidencePath, 'utf8');
  await fs.writeFile(evidencePath, raw.replace('"ok":true', '"ok":false'));

  const verification = await verifyEvidenceBundle(dir, {
    publicKeys: {'publisher-test-1': publicKey}
  });
  assert.equal(verification.valid, false);
  assert.equal(verification.authenticated, false);
  assert.equal(verification.evidenceDigestValid, false);
  assert.ok(verification.failures.some((value) => value.includes('hash mismatch')));
  assert.ok(verification.failures.includes('manifest evidenceSha256 mismatch'));
});

test('result.json tampering invalidates the authenticated bundle result', async () => {
  const dir = await tempDir();
  const {privateKey, publicKey} = keyPair();
  const store = await createEvidenceStore(dir, {runId:'run_result_001'}, {
    publisherSigner: signerFrom(privateKey)
  });
  await store.append('run.started', {ok:true});
  const result = JSON.stringify({runId:'run_result_001',status:'REVIEW'});
  await fs.writeFile(path.join(dir,'result.json'),result);
  await store.finalize({status:'complete',resultSha256:crypto.createHash('sha256').update(result).digest('hex')});

  const intact = await verifyEvidenceBundle(dir, {
    publicKeys: {'publisher-test-1': publicKey},
    requireResultDigest: true
  });
  assert.equal(intact.valid,true);
  assert.equal(intact.authenticated,true);
  assert.equal(intact.resultDigestValid,true);

  await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({runId:'run_result_001',status:'PASS'}));
  const verification = await verifyEvidenceBundle(dir, {
    publicKeys: {'publisher-test-1': publicKey},
    requireResultDigest: true
  });
  assert.equal(verification.resultDigestValid,false);
  assert.equal(verification.authenticated,false);
});

test('claim verification rejects signed legacy bundles without a result digest', async () => {
  const dir = await tempDir();
  const {privateKey, publicKey} = keyPair();
  const store = await createEvidenceStore(dir, {runId:'run_result_legacy'}, {
    publisherSigner: signerFrom(privateKey)
  });
  await store.append('run.completed',{ok:true});
  await store.finalize({status:'complete'});

  const verification = await verifyEvidenceBundle(dir, {
    publicKeys: {'publisher-test-1': publicKey},
    requireResultDigest: true
  });
  assert.equal(verification.valid,false);
  assert.equal(verification.authenticated,false);
  assert.equal(verification.resultDigestPresent,false);
  assert.ok(verification.failures.includes('manifest resultSha256 required'));
});

test('unknown publisher key id fails closed for a signed manifest', async () => {
  const dir = await tempDir();
  const {privateKey} = keyPair();
  const store = await createEvidenceStore(dir, {runId:'run_004'}, {
    publisherSigner: signerFrom(privateKey, 'publisher-test-2')
  });
  await store.append('run.started', {ok:true});
  await store.finalize({status:'complete'});

  const verification = await verifyEvidenceBundle(dir, {
    publicKeys: {'publisher-test-1': keyPair().publicKey}
  });
  assert.equal(verification.valid, false);
  assert.equal(verification.publisherSignature.reason, 'publisher-public-key-unavailable');
});

test('signature requirement rejects legacy unsigned evidence bundles', async () => {
  const dir = await tempDir();
  const store = await createEvidenceStore(dir, {runId:'run_005'});
  await store.append('run.started', {ok:true});
  await store.finalize({status:'complete'});

  const verification = await verifyEvidenceBundle(dir, {requireSignature:true});
  assert.equal(verification.valid, false);
  assert.equal(verification.authenticated, false);
  assert.ok(verification.failures.includes('publisher signature required'));
});

test('direct publisher signature verification succeeds with the matching Ed25519 public key', () => {
  const {privateKey, publicKey} = keyPair();
  const manifest = {
    schema:'witness-evidence.v1',
    createdAt:'2026-10-01T00:00:00.000Z',
    meta:{runId:'run_006'},
    entries:1,
    headHash:'a'.repeat(64),
    evidenceSha256:'b'.repeat(64)
  };
  const signature = signEvidenceManifest(manifest, {
    privateKey,
    kid:'publisher-test-3'
  });
  const checked = verifyEvidenceManifestSignature(
    {...manifest, publisherSignature:signature},
    {publicKeys:{'publisher-test-3':publicKey}}
  );
  assert.equal(checked.present, true);
  assert.equal(checked.valid, true);
  assert.equal(checked.kid, 'publisher-test-3');
});
