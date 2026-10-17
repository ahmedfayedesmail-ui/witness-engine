import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { createEvidenceStore, verifyEvidenceBundle } from '../src/evidence.js';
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
  const result = {
    schema: 'witness-scan.v5',
    runId: 'velora-monster-test',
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
  const resultJson=JSON.stringify(result,null,2);
  await fs.writeFile(path.join(dir,'result.json'),resultJson);
  await evidence.finalize({status:'complete',resultSha256:crypto.createHash('sha256').update(resultJson).digest('hex')});
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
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

test('public proof publishing rejects a result.json changed after the signed manifest', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-public-proof-tamper-'));
  try {
    await createSignedRun(dir, {privateKey});
    const resultPath=path.join(dir,'result.json');
    const result=JSON.parse(await fs.readFile(resultPath,'utf8'));
    result.summary.confirmedFindings=0;
    await fs.writeFile(resultPath,JSON.stringify(result,null,2));

    await assert.rejects(
      publishPublicProofFromBundle(dir, {
        publicKeys: {'proof-test-key': publicKey},
        signer: {kid:'proof-test-key',sign:bytes=>crypto.sign(null,bytes,privateKey).toString('base64url')}
      }),
      /manifest resultSha256 mismatch/
    );
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test('public proof publishing rejects a signed manifest over a broken evidence chain', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-public-proof-chain-'));
  const signer={kid:'proof-test-key',sign:bytes=>crypto.sign(null,bytes,privateKey).toString('base64url')};
  try {
    const store=await createEvidenceStore(dir,{runId:'run-broken-chain'},{publisherSigner:signer});
    await store.append('run.started',{source:'fixture'});
    const evidencePath=path.join(dir,'evidence.jsonl');
    const raw=await fs.readFile(evidencePath,'utf8');
    await fs.writeFile(evidencePath,raw.replace('"fixture"','"changed"'));
    const result={
      schema:'witness-scan.v5',runId:'run-broken-chain',
      summary:{pagesVisited:1,statesObserved:1,actionsInventoried:1,safeActionsExecuted:0,confirmedFindings:0,businessTruthChecks:0,businessTruthContradictions:0,high:0,medium:0,low:0}
    };
    const resultJson=JSON.stringify(result,null,2);
    await fs.writeFile(path.join(dir,'result.json'),resultJson);
    await store.finalize({status:'complete',resultSha256:crypto.createHash('sha256').update(resultJson).digest('hex')});

    const verification=await verifyEvidenceBundle(dir,{publicKeys:{'proof-test-key':publicKey},requireSignature:true,requireResultDigest:true});
    assert.equal(verification.authenticated,true);
    assert.equal(verification.valid,false);
    assert.equal(verification.chainValid,false);
    await assert.rejects(
      publishPublicProofFromBundle(dir,{publicKeys:{'proof-test-key':publicKey},signer}),
      /not publisher-authenticated/
    );
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test('public proof signature covers the complete snapshot and fails closed on tampering', () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const unsigned = {
    schema: 'witness-public-proof.v1',
    generatedAt: '2026-10-01T00:00:00.000Z',
    source: {runId:'run-1', evidenceSha256:'a'.repeat(64), evidencePublisherSignature:{schema:'witness-evidence-publisher-signature.v1',algorithm:'Ed25519',kid:'proof-test-key',signature:'b'.repeat(86)}},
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
