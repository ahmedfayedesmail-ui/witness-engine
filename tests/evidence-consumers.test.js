import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createEvidenceStore, readAuthenticatedResult, verifyEvidenceBundle } from '../src/evidence.js';
import { buildReleaseDecisionProof, signReleaseDecisionProof } from '../src/release-decision-proof.js';
import { writeSignedBundle } from './support/signed-bundle.mjs';

// What a signature on a decision proves, and what only a check against the bundle you hold proves.

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'witness.js');
const ENV = {...process.env, WITNESS_EVIDENCE_PUBLIC_KEY_FILE: '', WITNESS_EVIDENCE_PUBLIC_KEYS: '', WITNESS_EVIDENCE_PUBLIC_KEY: ''};

function cli(args) {
  const r = spawnSync(process.execPath, [BIN, ...args], {encoding: 'utf8', timeout: 30_000, env: ENV});
  if (r.error) throw r.error;
  return {code: r.status, stderr: r.stderr, output: r.stdout.trim().startsWith('{') ? JSON.parse(r.stdout) : null};
}

const scanResult = (runId) => ({schema: 'witness-scan.v5', runId, repository: {git: {head: 'a'.repeat(40)}}, pages: [], findings: [], summary: {confirmedFindings: 0, high: 0, blocked: []}});
async function digestsOf(bundleDir) {
  const {evidenceSha256, resultSha256} = JSON.parse(await fs.readFile(path.join(bundleDir, 'manifest.json'), 'utf8'));
  return {evidenceSha256, resultSha256};
}

test('decision-verify --bundle accepts only the bundle a signed release decision names', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-decision-binding-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const decisionPublicKey = path.join(dir, 'decision.pub.pem');
  await fs.writeFile(decisionPublicKey, publicKey.export({type: 'spki', format: 'pem'}));
  const decide = async (name, result, evidence) => {
    const proof = await signReleaseDecisionProof(buildReleaseDecisionProof({
      result, gate: {status: 'PASS', mode: 'strict', reasons: [], metrics: {}, policy: {}}, strict: true, evidence
    }), {privateKey, kid: 'decision-test'});
    const file = path.join(dir, name + '.decision.json');
    await fs.writeFile(file, JSON.stringify(proof, null, 2));
    return file;
  };
  const verify = (decision, bundle = null) => cli(['proof', 'decision-verify', '--input', decision, '--decision-public-key', decisionPublicKey,
    ...(bundle ? ['--bundle', bundle.bundleDir, '--evidence-public-key', bundle.publicKeyFile] : [])]);

  const a = await writeSignedBundle(path.join(dir, 'a'), scanResult('run-a'));
  const b = await writeSignedBundle(path.join(dir, 'b'), scanResult('run-b'));
  const decisionA = await decide('a', scanResult('run-a'), await digestsOf(a.bundleDir));

  // The signature alone shows the decision key signed the record, and no more than that.
  let r = verify(decisionA);
  assert.deepEqual([r.code, r.output.valid, r.output.scope], [0, true, 'signature'], r.stderr);
  r = verify(decisionA, a);
  assert.deepEqual([r.code, r.output.valid, r.output.scope, r.output.binding.bound], [0, true, 'signature-and-bundle', true], r.stderr);
  // Another authentic bundle is not the one the decision names.
  r = verify(decisionA, b);
  assert.deepEqual([r.code, r.output.valid, r.output.signature.valid, r.output.binding.reason], [11, false, true, 'bundle-digest-mismatch'], r.stderr);
  // A decision that names a bundle's digests under another run id does not bind it either.
  r = verify(await decide('relabelled', scanResult('run-other'), await digestsOf(a.bundleDir)), a);
  assert.deepEqual([r.code, r.output.binding.reason], [11, 'run-id-mismatch'], r.stderr);
  // A decision signed before the digests were recorded names no bundle: its signature verifies, and no bundle binds to it.
  const legacy = await decide('legacy', scanResult('run-a'), null);
  assert.equal(verify(legacy).code, 0);
  r = verify(legacy, a);
  assert.deepEqual([r.code, r.output.signature.valid, r.output.binding.reason], [11, true, 'source-names-no-bundle'], r.stderr);
  // A bundle whose result.json was edited does not verify, so nothing binds to it.
  const file = path.join(a.bundleDir, 'result.json');
  await fs.writeFile(file, JSON.stringify({...JSON.parse(await fs.readFile(file, 'utf8')), findings: [{code: 'X'}]}, null, 2));
  r = verify(decisionA, a);
  assert.deepEqual([r.code, r.output.binding.reason], [11, 'bundle-not-verified'], r.stderr);
  assert.match(r.output.binding.error, /resultSha256 mismatch/);
  // A decision edited after signing fails its signature, with or without a bundle.
  const edited = JSON.parse(await fs.readFile(decisionA, 'utf8'));
  edited.decision = 'BLOCK';
  await fs.writeFile(decisionA, JSON.stringify(edited, null, 2));
  assert.equal(verify(decisionA).code, 11);
  assert.equal(verify(decisionA, b).code, 11);
});

test('a bundle from an interrupted scan, never finalized, is not read by a command that decides', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-unfinalized-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const dir = path.join(root, 'bundle');
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const publicKeyFile = path.join(root, 'evidence.pub.pem');
  await fs.writeFile(publicKeyFile, publicKey.export({type: 'spki', format: 'pem'}));
  const store = await createEvidenceStore(dir, {runId: 'run-interrupted', startUrl: 'http://127.0.0.1:4100/'},
    {publisherSigner: {kid: 'evidence-test', sign: (bytes) => crypto.sign(null, bytes, privateKey).toString('base64url')}});
  await store.append('run.started', {});
  await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify(scanResult('run-interrupted')));
  // The chain is intact, but nothing names its digest or signs it.
  const v = await verifyEvidenceBundle(dir);
  assert.deepEqual([v.chainValid, v.evidenceDigestValid, v.authenticated], [true, false, false]);
  await assert.rejects(readAuthenticatedResult(dir, {publicKeyFile}), /not publisher-authenticated: publisher signature required/);
  const r = cli(['gate', '--bundle', dir, '--evidence-public-key', publicKeyFile]);
  assert.equal(r.code, 2, r.stderr);
  assert.match(r.stderr, /not publisher-authenticated/);
});

test('the gate says whether it read a verified bundle or a result.json it did not verify', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-gate-source-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const {bundleDir, publicKeyFile} = await writeSignedBundle(path.join(dir, 'run'), scanResult('run-gate-source'));
  let r = cli(['gate', '--bundle', bundleDir, '--evidence-public-key', publicKeyFile]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.output.evidenceSource, {bundleVerified: true, ...(await digestsOf(bundleDir))});
  r = cli(['gate', '--result', path.join(bundleDir, 'result.json')]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual([r.output.enforcement.decision, r.output.evidenceSource.bundleVerified], ['REPORT', false]);
});
