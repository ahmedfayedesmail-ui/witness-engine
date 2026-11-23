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
import { verifyReleaseDecisionProof } from '../src/release-decision-proof.js';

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
  const protect = (bundleDir, name, {decisionPublicKey = path.join(dir, 'decision.pub.pem')} = {}) => {
    const r = spawnSync(process.execPath, [BIN, 'protect', '--bundle', bundleDir, '--workflow', workflow,
      '--license', path.join(dir, 'license.json'), '--license-public-key', path.join(dir, 'license.pem'), '--repo-url', REPO_URL,
      '--evidence-public-key', path.join(dir, 'evidence.pub.pem'), '--decision-signing-key', decisionKey, '--decision-signing-key-id', 'decision-test',
      '--decision-public-key', decisionPublicKey, '--output', path.join(dir, name + '.json')],
      {cwd: dir, encoding: 'utf8', timeout: 30_000, env: {...process.env, WITNESS_LICENSE_FILE: '', WITNESS_LICENSE_PUBLIC_KEY: '', WITNESS_LICENSE_PUBLIC_KEYS: ''}});
    if (r.error) throw r.error;
    return {code: r.status, stderr: r.stderr, decision: [0, 10].includes(r.status) ? JSON.parse(r.stdout).decision : null, output: path.join(dir, name + '.json')};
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
  // The signed decision names the bundle it was made over, and decision-verify --bundle checks it against a bundle you hold.
  const clean = path.join(dir, 'clean');
  const decision = JSON.parse(await fs.readFile(r.output, 'utf8'));
  assert.deepEqual([decision.source.evidenceSha256, decision.source.resultSha256],
    [sha256(await fs.readFile(path.join(clean, 'evidence.jsonl'))), sha256(await fs.readFile(path.join(clean, 'result.json')))]);
  const decisionVerify = (input, bundleDir) => {
    const v = spawnSync(process.execPath, [BIN, 'proof', 'decision-verify', '--input', input, '--decision-public-key', path.join(dir, 'decision.pub.pem'),
      '--bundle', bundleDir, '--evidence-public-key', path.join(dir, 'evidence.pub.pem')], {cwd: dir, encoding: 'utf8', timeout: 30_000});
    if (v.error) throw v.error;
    return {code: v.status, stderr: v.stderr, output: JSON.parse(v.stdout)};
  };
  let v = decisionVerify(r.output, clean);
  assert.deepEqual([v.code, v.output.valid, v.output.signature.valid, v.output.binding.bound], [0, true, true, true], v.stderr);
  // The failing bundle's decision does not name the clean bundle.
  v = decisionVerify(path.join(dir, 'failing.json'), clean);
  assert.deepEqual([v.code, v.output.valid, v.output.signature.valid, v.output.binding.reason], [11, false, true, 'bundle-digest-mismatch'], v.stderr);
  // A decision that does not verify with --decision-public-key is refused before it is written.
  await keyPair(dir, 'other-decision');
  r = protect(clean, 'wrong-key', {decisionPublicKey: path.join(dir, 'other-decision.pub.pem')});
  assert.equal(r.code, 2, r.stderr);
  assert.match(r.stderr, /does not verify with --decision-public-key/);
  assert.equal(await fs.access(r.output).then(() => true, () => false), false, 'no decision is written');
  r = protect(await bundle(path.join(dir, 'unbound'), scanResult([]), {signer, bind: false}), 'unbound');
  assert.equal(r.code, 2, r.stderr);
  assert.match(r.stderr, /does not bind result\.json/);
});

test('witness gate --strict decides only on the result.json a signed manifest names, and signs no decision for anything else', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-gate-binding-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const signer = await loadEvidencePublisherSigner({filePath: await keyPair(dir, 'evidence'), kid: 'evidence-test'});
  const decisionKey = await keyPair(dir, 'decision');
  const dev = createDevelopmentLicense({plan: 'enterprise-shield', repoUrl: REPO_URL});
  await fs.writeFile(path.join(dir, 'license.json'), JSON.stringify(dev.license));
  await fs.writeFile(path.join(dir, 'license.pem'), dev.publicKeyPem);
  const env = {...process.env, WITNESS_LICENSE_FILE: '', WITNESS_LICENSE_PUBLIC_KEY: '', WITNESS_LICENSE_PUBLIC_KEYS: '',
    WITNESS_EVIDENCE_PUBLIC_KEY_FILE: '', WITNESS_EVIDENCE_PUBLIC_KEYS: '', WITNESS_EVIDENCE_PUBLIC_KEY: ''};
  const gate = (source, name, {strict = true, evidenceKey = true} = {}) => {
    const proof = path.join(dir, name + '.decision.json');
    const r = spawnSync(process.execPath, [BIN, 'gate', ...source, ...(evidenceKey ? ['--evidence-public-key', path.join(dir, 'evidence.pub.pem')] : []),
      ...(strict ? ['--strict', '--license', path.join(dir, 'license.json'), '--license-public-key', path.join(dir, 'license.pem'), '--repo-url', REPO_URL,
        '--decision-proof', proof, '--decision-signing-key', decisionKey, '--decision-signing-key-id', 'decision-test'] : [])],
      {cwd: dir, encoding: 'utf8', timeout: 30_000, env});
    if (r.error) throw r.error;
    return {code: r.status, stderr: r.stderr, output: [0, 10].includes(r.status) ? JSON.parse(r.stdout) : null, proof};
  };
  const refused = async (r, pattern) => {
    assert.equal(r.code, 2, r.stderr);
    assert.match(r.stderr, pattern);
    assert.equal(await fs.access(r.proof).then(() => true, () => false), false, 'a refused gate signs no decision');
  };

  // The signed decision names the bundle it decided on: the digests of its evidence chain and of its result.json.
  const digests = async (bundleDir) => ({evidenceSha256: sha256(await fs.readFile(path.join(bundleDir, 'evidence.jsonl'))),
    resultSha256: sha256(await fs.readFile(path.join(bundleDir, 'result.json')))});
  const recorded = async (r) => { const {evidenceSha256, resultSha256} = JSON.parse(await fs.readFile(r.proof, 'utf8')).source; return {evidenceSha256, resultSha256}; };

  const failing = await bundle(path.join(dir, 'failing'), scanResult([contradiction]), {signer});
  for (const source of [['--bundle', failing], ['--result', path.join(failing, 'result.json')]]) {
    const r = gate(source, 'failing');
    assert.deepEqual([r.code, r.output?.status, r.output?.decision], [10, 'FAIL', 'BLOCK'], r.stderr);
    assert.deepEqual(await recorded(r), await digests(failing));
  }
  const clean = await bundle(path.join(dir, 'clean'), scanResult([]), {signer});
  let r = gate(['--bundle', clean], 'clean');
  assert.deepEqual([r.code, r.output?.decision], [0, 'PASS'], r.stderr);
  const proof = JSON.parse(await fs.readFile(r.proof, 'utf8'));
  assert.equal(verifyReleaseDecisionProof(proof, {publicKeys: {'decision-test': await fs.readFile(path.join(dir, 'decision.pub.pem'), 'utf8')}}).valid, true);
  assert.equal(proof.source.runId, JSON.parse(await fs.readFile(path.join(clean, 'result.json'), 'utf8')).runId);
  assert.deepEqual(await recorded(r), await digests(clean));

  // Hide the contradiction after the scan: the signed manifest still names the original digest, so the gate decides nothing.
  const file = path.join(failing, 'result.json');
  const edited = JSON.parse(await fs.readFile(file, 'utf8'));
  edited.findings = []; edited.summary = {...edited.summary, confirmedFindings: 0, high: 0};
  await fs.writeFile(file, JSON.stringify(edited, null, 2));
  await refused(gate(['--bundle', failing], 'edited'), /resultSha256 mismatch/);
  await refused(gate(['--result', file], 'edited-result'), /resultSha256 mismatch/);
  // --bundle reads only a verified result in reporting mode too.
  await refused(gate(['--bundle', failing], 'edited-reporting', {strict: false}), /resultSha256 mismatch/);
  // Re-pointing the manifest at the edited file changes what the publisher signed; dropping the signature leaves nothing that authenticates it.
  const manifestFile = path.join(failing, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
  manifest.resultSha256 = sha256(await fs.readFile(file));
  await fs.writeFile(manifestFile, JSON.stringify(manifest, null, 2));
  await refused(gate(['--bundle', failing], 'repointed'), /not publisher-authenticated/);
  delete manifest.publisherSignature;
  await fs.writeFile(manifestFile, JSON.stringify(manifest, null, 2));
  await refused(gate(['--bundle', failing], 'unsigned'), /publisher signature required/);
  await refused(gate(['--bundle', await bundle(path.join(dir, 'unbound'), scanResult([]), {signer, bind: false})], 'unbound'), /does not bind result\.json/);
  await refused(gate(['--bundle', clean], 'no-key', {evidenceKey: false}), /publisher-public-key-unavailable/);
  // A result.json outside its bundle, or a bundle file under another name, is not read in Strict mode.
  await fs.mkdir(path.join(dir, 'loose'));
  await fs.copyFile(path.join(clean, 'result.json'), path.join(dir, 'loose', 'result.json'));
  await fs.copyFile(path.join(clean, 'result.json'), path.join(clean, 'copy.json'));
  await refused(gate(['--result', path.join(dir, 'loose', 'result.json')], 'loose'), /Release gate needs an evidence bundle/);
  await refused(gate(['--result', path.join(clean, 'copy.json')], 'renamed'), /gate --strict reads a bundle/);
  // Reporting mode given --result reads the file as before and decides nothing.
  r = gate(['--result', path.join(dir, 'loose', 'result.json')], 'loose-reporting', {strict: false, evidenceKey: false});
  assert.deepEqual([r.code, r.output?.enforcement?.decision], [0, 'REPORT'], r.stderr);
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

test('blocked scan: with no browser runtime the manifest still names the digest of the result.json it wrote', async () => {
  const server = http.createServer((req, res) => {
    if (req.url !== '/') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'content-type': 'text/html'}); res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home</title></head><body><h1>Home</h1></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-result-binding-blocked-'));
  try {
    await promisify(execFile)('git', ['init', '-q'], {cwd: root});
    const dev = createDevelopmentLicense({plan: 'pro', repoUrl: REPO_URL});
    await fs.writeFile(path.join(root, 'license.json'), JSON.stringify(dev.license));
    await fs.writeFile(path.join(root, 'license.pem'), dev.publicKeyPem);
    // No Playwright browser, no install and no system Chromium: the scan takes its blocked path.
    const env = {...process.env, WITNESS_AUTO_INSTALL_BROWSER: '0', PLAYWRIGHT_BROWSERS_PATH: path.join(root, 'no-browsers'), WITNESS_CHROMIUM_PATH: path.join(root, 'no-chromium'),
      WITNESS_LICENSE_FILE: '', WITNESS_LICENSE_PUBLIC_KEY: '', WITNESS_LICENSE_PUBLIC_KEYS: ''};
    // Asynchronous, so the server keeps answering while the CLI runs.
    const cli = (args) => promisify(execFile)(process.execPath, [BIN, ...args], {cwd: root, env, timeout: 60_000})
      .then(r => ({code: 0, ...r}), e => { if (typeof e.code !== 'number') throw e; return {code: e.code, stdout: e.stdout, stderr: e.stderr}; });
    const grant = path.join(root, 'grant.json');
    let r = await cli(['target', 'authorize-local', '--url', origin, '--repo', root, '--output', grant]);
    assert.equal(r.code, 0, r.stderr);
    const output = path.join(root, 'run');
    r = await cli(['scan', '--url', origin + '/', '--grant', grant, '--local', '--repo', root, '--license', path.join(root, 'license.json'),
      '--license-public-key', path.join(root, 'license.pem'), '--repo-url', REPO_URL, '--max-pages', '1', '--output', output]);
    assert.equal(r.code, 12, r.stderr);
    const raw = await fs.readFile(path.join(output, 'result.json'));
    const result = JSON.parse(raw.toString('utf8'));
    assert.deepEqual([result.mode, result.summary.blocked], ['static-only-blocked', ['PLAYWRIGHT_NOT_INSTALLED']]);
    const manifest = JSON.parse(await fs.readFile(path.join(output, 'manifest.json'), 'utf8'));
    assert.deepEqual([manifest.status, manifest.resultSha256], ['blocked', sha256(raw)]);
    assert.equal((await verifyEvidenceBundle(output)).resultDigestValid, true);
    await fs.appendFile(path.join(output, 'result.json'), ' ');
    const v = await verifyEvidenceBundle(output);
    assert.deepEqual([v.valid, v.resultDigestValid], [false, false]);
  } finally {
    server.close();
    await fs.rm(root, {recursive: true, force: true});
  }
});
