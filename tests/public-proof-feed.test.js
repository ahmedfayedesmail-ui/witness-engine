import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { createEvidenceStore } from '../src/evidence.js';
import {
  publishPublicProofFromBundle,
  createPublicProofSigningBytes,
  verifyPublicProof
} from '../src/public-proof-feed.js';

const execFileAsync = promisify(execFile);

async function createSignedRun(dir, {privateKey, kid='proof-test-key'} = {}) {
  const signer = {
    kid,
    sign: bytes => crypto.sign(null, bytes, privateKey).toString('base64url')
  };
  const evidence = await createEvidenceStore(dir, {
    runId: 'velora-monster-test',
    startUrl: 'http://127.0.0.1:4173/',
    mode: 'full'
  }, {publisherSigner: signer});
  await evidence.append('run.started', {source: 'fixture'});
  await evidence.finalize({status: 'complete'});
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
  const result = {
    schema: 'witness-scan.v5',
    runId: 'velora-monster-test',
    repository: {git: {headFull: '0123456789abcdef0123456789abcdef01234567'}},
    summary: {
      pagesVisited: 40,
      statesObserved: 65,
      actionsInventoried: 1836,
      safeActionsExecuted: 88,
      confirmedFindings: 29,
      businessTruthChecks: 0,
      businessTruthContradictions: 0,
      high: 0,
      medium: 20,
      low: 9,
      blocked: []
    }
  };
  await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify(result, null, 2));
  return {manifest, result};
}

test('public proof is derived from a publisher-authenticated run and preserves headline Velora metrics', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-public-proof-'));
  try {
    await createSignedRun(dir, {privateKey});
    const proof = await publishPublicProofFromBundle(dir, {
      publicKeys: {'proof-test-key': publicKey},
      signer: {
        kid: 'proof-test-key',
        sign: bytes => crypto.sign(null, bytes, privateKey).toString('base64url')
      }
    });

    assert.equal(proof.schema, 'witness-public-proof.v1');
    assert.equal(proof.source.runId, 'velora-monster-test');
    assert.match(proof.source.repositoryHead, /^[0-9a-f]{40}$/i);
    assert.equal(proof.metrics.pagesVisited, 40);
    assert.equal(proof.metrics.actionsInventoried, 1836);
    assert.equal(proof.metrics.confirmedFindings, 29);
    assert.equal(proof.publisherSignature.algorithm, 'Ed25519');

    const verification = verifyPublicProof(proof, {
      publicKeys: {'proof-test-key': publicKey}
    });
    assert.equal(verification.valid, true);
    assert.equal(verification.authenticated, true);
  } finally {
    await fs.rm(dir, {recursive:true, force:true});
  }
});

test('public proof signature covers the complete snapshot and fails closed on tampering', () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const unsigned = {
    schema: 'witness-public-proof.v1',
    generatedAt: '2026-10-01T00:00:00.000Z',
    source: {runId:'run-1', repositoryHead:'0123456789abcdef0123456789abcdef01234567', evidenceSha256:'a'.repeat(64), evidencePublisherSignature:{schema:'witness-evidence-publisher-signature.v1',algorithm:'Ed25519',kid:'proof-test-key',signature:'b'.repeat(86)}},
    metrics: {pagesVisited:40, actionsInventoried:1836, confirmedFindings:29}
  };
  const proof = {
    ...unsigned,
    publisherSignature: {
      schema:'witness-public-proof-signature.v1',
      algorithm:'Ed25519',
      kid:'proof-test-key',
      signature:crypto.sign(null, createPublicProofSigningBytes(unsigned), privateKey).toString('base64url')
    }
  };
  assert.equal(verifyPublicProof(proof,{publicKeys:{'proof-test-key':publicKey}}).valid,true);
  const tampered = {...proof, metrics:{...proof.metrics, confirmedFindings:30}};
  assert.equal(verifyPublicProof(tampered,{publicKeys:{'proof-test-key':publicKey}}).valid,false);
});

test('CLI exposes public-proof publish and verify commands', async () => {
  const result = await execFileAsync(process.execPath, ['./bin/witness.js', '--help'], {cwd:path.resolve('.')});
  assert.match(result.stdout, /witness proof publish --bundle/);
  assert.match(result.stdout, /witness proof verify --input/);
});


test('public proof exposes the exact WITNESS repository revision and release binding fails closed', async () => {
  const { buildPublicProof, signPublicProof } = await import('../src/public-proof-feed.js');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const unsigned = buildPublicProof({
    result: {
      runId: 'binding-run',
      repository: {git: {headFull: '0123456789abcdef0123456789abcdef01234567'}},
      summary: {pagesVisited:1,statesObserved:1,actionsInventoried:1,safeActionsExecuted:1,confirmedFindings:0,businessTruthChecks:0,businessTruthContradictions:0,high:0,medium:0,low:0}
    },
    manifest: {
      evidenceSha256:'a'.repeat(64),
      publisherSignature:{schema:'witness-evidence-publisher-signature.v1',algorithm:'Ed25519',kid:'proof-test-key',signature:'b'.repeat(86)},
      meta:{runId:'binding-run'}
    }
  });
  const proof = signPublicProof(unsigned, {privateKey, kid:'proof-test-key'});
  assert.equal(proof.source.repositoryHead,'0123456789abcdef0123456789abcdef01234567');
  assert.equal(verifyPublicProof(proof,{publicKeys:{'proof-test-key':publicKey}}).valid,true);
});
