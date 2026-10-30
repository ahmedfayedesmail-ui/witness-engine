import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createEvidenceStore, verifyEvidenceBundle } from '../src/evidence.js';
import { loadEvidencePublisherSigner } from '../src/evidence-signing.js';
import { createDevelopmentLicense } from '../src/dev-license.js';

// These tests mint development licenses, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'witness.js');
const REPO_URL = 'https://github.com/example-owner/result-binding';
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

async function keyPair(dir, name) {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  await fs.writeFile(path.join(dir, name + '.pem'), privateKey.export({type: 'pkcs8', format: 'pem'}));
  await fs.writeFile(path.join(dir, name + '.pub.pem'), publicKey.export({type: 'spki', format: 'pem'}));
  return path.join(dir, name + '.pem');
}

// A bundle finished the way a scan finishes one: result.json first, then the manifest naming its digest.
async function bundle(dir, result, {signer = null, bind = true} = {}) {
  const store = await createEvidenceStore(dir, {runId: result.runId, startUrl: 'http://127.0.0.1:4100/'}, {publisherSigner: signer});
  await store.append('run.completed', {summary: result.summary});
  const raw = JSON.stringify(result, null, 2);
  await fs.writeFile(path.join(dir, 'result.json'), raw);
  await store.finalize({status: 'complete', summary: result.summary, ...(bind ? {resultSha256: sha256(raw)} : {})});
  return dir;
}

const contradiction = {code: 'BUSINESS-TRUTH-001', severity: 'high', confidence: 'confirmed', page: 'http://127.0.0.1:4100/', persona: 'guest'};
const scanResult = (findings) => ({schema: 'witness-scan.v5', runId: 'run-' + crypto.randomUUID(), repository: {git: {head: 'a'.repeat(40)}},
  pages: [{persona: 'guest', url: 'http://127.0.0.1:4100/', state: 'neutral', actions: [], transitions: []}],
  findings, summary: {confirmedFindings: findings.length, high: findings.length, blocked: []}});

test('a manifest that names the result digest binds result.json; an edited or missing result.json fails verification', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-result-binding-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const bound = await bundle(path.join(dir, 'bound'), scanResult([contradiction]));
  let v = await verifyEvidenceBundle(bound);
  assert.deepEqual([v.valid, v.resultDigestValid, v.failures], [true, true, []]);
  const file = path.join(bound, 'result.json');
  const edited = JSON.parse(await fs.readFile(file, 'utf8')); edited.findings = [];
  await fs.writeFile(file, JSON.stringify(edited, null, 2));
  v = await verifyEvidenceBundle(bound);
  assert.deepEqual([v.valid, v.authenticated, v.resultDigestValid, v.chainValid], [false, false, false, true]);
  assert.ok(v.failures.includes('manifest resultSha256 mismatch'), v.failures.join('; '));
  await fs.rm(file);
  v = await verifyEvidenceBundle(bound);
  assert.ok(v.failures.includes('result.json missing'), v.failures.join('; '));
  // Manifests from before scans recorded the digest name none: there is nothing to check, reported as null.
  v = await verifyEvidenceBundle(await bundle(path.join(dir, 'legacy'), scanResult([]), {bind: false}));
  assert.deepEqual([v.valid, v.resultDigestValid], [true, null]);
});

test('witness protect decides on the result.json the signed manifest names, and refuses an edited, re-pointed or unbound one', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-protect-binding-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const signer = await loadEvidencePublisherSigner({filePath: await keyPair(dir, 'evidence'), kid: 'evidence-test'});
  const decisionKey = await keyPair(dir, 'decision');
  const dev = createDevelopmentLicense({plan: 'enterprise-shield', repoUrl: REPO_URL, addOnIds: ['protection-engine']});
  await fs.writeFile(path.join(dir, 'license.json'), JSON.stringify(dev.license));
  await fs.writeFile(path.join(dir, 'license.pem'), dev.publicKeyPem);
  const workflow = path.join(dir, 'workflow.json');
  await fs.writeFile(workflow, JSON.stringify({schema: 'witness-critical-workflows.v1', workflows: [{id: 'home', label: 'Home renders', steps: [{id: 'home', label: 'Home', persona: 'guest', route: '/'}]}]}));
  const protect = (bundleDir, name) => {
    const r = spawnSync(process.execPath, [BIN, 'protect', '--bundle', bundleDir, '--workflow', workflow,
      '--license', path.join(dir, 'license.json'), '--license-public-key', path.join(dir, 'license.pem'), '--repo-url', REPO_URL,
      '--evidence-public-key', path.join(dir, 'evidence.pub.pem'), '--decision-signing-key', decisionKey, '--decision-signing-key-id', 'decision-test',
      '--decision-public-key', path.join(dir, 'decision.pub.pem'), '--output', path.join(dir, name + '.json')],
      {cwd: dir, encoding: 'utf8', timeout: 30_000, env: {...process.env, WITNESS_LICENSE_FILE: '', WITNESS_LICENSE_PUBLIC_KEY: '', WITNESS_LICENSE_PUBLIC_KEYS: ''}});
    if (r.error) throw r.error;
    return {code: r.status, stderr: r.stderr, decision: [0, 10].includes(r.status) ? JSON.parse(r.stdout).decision : null};
  };

  const failing = await bundle(path.join(dir, 'failing'), scanResult([contradiction]), {signer});
  let r = protect(failing, 'failing');
  assert.deepEqual([r.code, r.decision], [10, 'BLOCK_RELEASE'], r.stderr);
  // Hide the contradiction in result.json after the scan: the signed manifest still names the original digest.
  const file = path.join(failing, 'result.json');
  const edited = JSON.parse(await fs.readFile(file, 'utf8'));
  edited.findings = []; edited.summary = {...edited.summary, confirmedFindings: 0, high: 0};
  await fs.writeFile(file, JSON.stringify(edited, null, 2));
  r = protect(failing, 'edited');
  assert.equal(r.code, 2, r.stderr);
  assert.match(r.stderr, /resultSha256 mismatch/);
  // Re-pointing the manifest at the edited file changes what the publisher signed.
  const manifestFile = path.join(failing, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
  manifest.resultSha256 = sha256(await fs.readFile(file));
  await fs.writeFile(manifestFile, JSON.stringify(manifest, null, 2));
  r = protect(failing, 'repointed');
  assert.equal(r.code, 2, r.stderr);
  assert.match(r.stderr, /not publisher-authenticated/);
  r = protect(await bundle(path.join(dir, 'clean'), scanResult([]), {signer}), 'clean');
  assert.deepEqual([r.code, r.decision], [0, 'ALLOW_RELEASE'], r.stderr);
  r = protect(await bundle(path.join(dir, 'unbound'), scanResult([]), {signer, bind: false}), 'unbound');
  assert.equal(r.code, 2, r.stderr);
  assert.match(r.stderr, /does not bind result\.json/);
});

async function launchable() {
  try { const {chromium} = await import('playwright'); const b = await chromium.launch({headless: true}); await b.close(); return true; } catch { return false; }
}

test('scan: the manifest names the digest of the result.json it wrote, and a Pro auto scan runs one persona', async (t) => {
  if (!(await launchable())) { t.skip('Playwright Chromium is not installed'); return; }
  const { createLocalAuthorization } = await import('../src/authorization.js');
  const { scanApplication } = await import('../src/scanner.js');
  const server = http.createServer((req, res) => {
    if (req.url !== '/') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'content-type': 'text/html'}); res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home</title></head><body><h1>Home</h1></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-result-binding-scan-'));
  try {
    await promisify(execFile)('git', ['init', '-q'], {cwd: root});
    const dev = createDevelopmentLicense({plan: 'pro', repoUrl: REPO_URL});
    await fs.writeFile(path.join(root, 'license.json'), JSON.stringify(dev.license));
    await fs.writeFile(path.join(root, 'license.pem'), dev.publicKeyPem);
    const output = path.join(root, 'run');
    const result = await scanApplication({url: origin + '/', repo: root, authorization: await createLocalAuthorization({url: origin, repo: root, ttlHours: 1}), allowPrivate: true,
      output, personas: ['auto'], maxPages: 1, licenseFile: path.join(root, 'license.json'), licensePublicKeyFile: path.join(root, 'license.pem'), licenseRepoUrl: REPO_URL});
    assert.deepEqual(result.personas, ['guest']);
    assert.equal(result.meta.personaSelection?.reason, 'plan-without-multi-persona-collision');
    const entries = (await fs.readFile(path.join(output, 'evidence.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
    assert.deepEqual(entries.find(e => e.type === 'personas.reduced')?.payload?.selected, ['guest']);
    const manifest = JSON.parse(await fs.readFile(path.join(output, 'manifest.json'), 'utf8'));
    assert.equal(manifest.resultSha256, sha256(await fs.readFile(path.join(output, 'result.json'))));
    assert.equal((await verifyEvidenceBundle(output)).resultDigestValid, true);
    await fs.appendFile(path.join(output, 'result.json'), ' ');
    const v = await verifyEvidenceBundle(output);
    assert.deepEqual([v.valid, v.resultDigestValid], [false, false]);
  } finally {
    server.close();
    await fs.rm(root, {recursive: true, force: true});
  }
});
