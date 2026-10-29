import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/witness.js', import.meta.url));

async function launchable() {
  try { const {chromium} = await import('playwright'); const b = await chromium.launch({headless: true}); await b.close(); return true; } catch { return false; }
}

// The S18 shape: a toolbar cart count "0" above a catalog that shows a price the product record does not hold.
// On load the page also sends a POST, which the write guard must block in the scan and in every replay.
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shop</title></head><body>
<header style="display:flex;gap:8px"><button>menu</button><button><span>shopping_cart</span> <span>0</span></button></header>
<main id="grid">Loading</main>
<script>
fetch('/api/basket', {method: 'POST', body: '{}'}).catch(() => {});
fetch('/rest/products/search?q=').then(r => r.json()).then(r => { document.getElementById('grid').innerHTML = r.data.map(p => '<div><div>' + p.name + '</div><div>' + p.price.toFixed(2) + '</div></div>').join(''); });
</script></body></html>`;
const TRUTH = {schema: 'witness-business-truth.v1', checks: [{id: 'apple-juice-price', when: {pathPattern: '^/$'}, browser: {successPattern: 'Apple Juice \\(1000ml\\) 0\\.49'},
  api: {method: 'GET', path: '/api/Products/1', expectStatus: 200}, state: {assertions: [{path: 'data.price', equals: 0.49}]}, verification: {pollAttempts: 1}}]};
const POLICY = {schema: 'witness-write-allowlist.v1', entries: [], declaredReads: [{method: 'GET', path: '/rest/products/search', reason: 'catalog'}, {method: 'GET', path: '/api/Products/1', reason: 'state read'}]};

test('scan, then the generated replay script re-runs the check under the guard: reproduced, not reproduced once fixed, refused when tampered', async (t) => {
  if (!(await launchable())) { t.skip('Playwright Chromium is not installed'); return; }
  process.env.WITNESS_UNLICENSED_DEV = '1';
  const { createLocalAuthorization } = await import('../src/authorization.js');
  const { createDevelopmentLicense } = await import('../src/dev-license.js');
  const { scanApplication } = await import('../src/scanner.js');
  const state = {shownPrice: 0.49, storedPrice: 1.99, writes: [], requests: []};
  const server = http.createServer((req, res) => {
    state.requests.push(req.method + ' ' + req.url);
    if (req.method !== 'GET' && req.method !== 'HEAD') { state.writes.push(req.method + ' ' + req.url); res.writeHead(204); res.end(); return; }
    const json = (value) => { res.writeHead(200, {'content-type': 'application/json'}); res.end(JSON.stringify(value)); };
    if (req.url === '/robots.txt' || req.url === '/sitemap.xml') { res.writeHead(404); res.end(); return; }
    if (req.url === '/rest/products/search?q=') { json({data: [{id: 1, name: 'Apple Juice (1000ml)', price: state.shownPrice}]}); return; }
    if (req.url === '/api/Products/1') { json({data: {id: 1, name: 'Apple Juice (1000ml)', price: state.storedPrice}}); return; }
    res.writeHead(200, {'content-type': 'text/html'}); res.end(PAGE);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-replay-scan-'));
  try {
    await promisify(execFile)('git', ['init', '-q'], {cwd: root});
    const repoUrl = 'https://github.com/example/replay-fixture';
    const dev = createDevelopmentLicense({repoUrl});
    const licenseFile = path.join(root, 'license.json');
    const keyFile = path.join(root, 'license.pem');
    await fs.writeFile(licenseFile, JSON.stringify(dev.license));
    await fs.writeFile(keyFile, dev.publicKeyPem);
    const grant = await createLocalAuthorization({url: origin, repo: root, ttlHours: 1});
    const grantFile = path.join(root, 'grant.json');
    await fs.writeFile(grantFile, JSON.stringify(grant));
    const run = path.join(root, 'run');
    const result = await scanApplication({url: origin + '/', repo: root, authorization: grant, allowPrivate: true, output: run, personas: ['guest'], allowSafeActions: false, maxPages: 1,
      licenseFile, licensePublicKeyFile: keyFile, licenseRepoUrl: repoUrl, businessTruth: TRUTH, writeAllowlist: POLICY, getPolicy: 'declared-only'});
    const [f] = result.findings.filter(x => x.code === 'BUSINESS-TRUTH-001');
    assert.ok(f, 'the scan reports the contradiction');
    assert.deepEqual(state.writes, [], 'a write reached the server during the scan');
    const script = path.join(run, f.evidence.replayScript);
    // The replay script is run as a separate process, the way a customer would run it.
    const replay = (name) => new Promise(resolve => {
      const out = path.join(root, name);
      execFile(process.execPath, [script, '--grant', grantFile, '--local', '--repo', root, '--repo-url', repoUrl, '--license', licenseFile, '--license-public-key', keyFile, '--output', out],
        {env: {...process.env, WITNESS_BIN: BIN}}, async (error, stdout, stderr) => {
          const record = await fs.readFile(path.join(out, 'replay.json'), 'utf8').then(JSON.parse, () => null);
          resolve({code: error ? error.code : 0, stdout, stderr, record});
        });
    });
    const discovery = () => state.requests.filter(r => /\/(robots\.txt|sitemap\.xml)$/.test(r)).length;
    const discoveryAfterScan = discovery();

    const fault = await replay('replay-fault');
    assert.equal(fault.code, 0, fault.stdout + fault.stderr);
    assert.equal(fault.record.status, 'reproduced');
    assert.deepEqual(fault.record.original.failing, ['data.price']);
    assert.equal(fault.record.replay.bundleValid, true);
    assert.ok(fault.record.replay.writeGuard.blockedWrites >= 1, 'the replay ran under the write guard');
    assert.deepEqual(state.writes, [], 'a write reached the server during the replay');
    assert.equal(discovery(), discoveryAfterScan, 'the replay opened more than the recorded page');
    const replayEvidence = (await fs.readFile(path.join(root, 'replay-fault', 'evidence.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    const of = replayEvidence.find(e => e.type === 'replay.of');
    assert.equal(of.payload.checkId, 'apple-juice-price');
    assert.equal(of.payload.headHash, JSON.parse(await fs.readFile(path.join(run, 'manifest.json'), 'utf8')).headHash, 'the replay evidence names the bundle it replayed');

    state.storedPrice = 0.49;
    const stateFixed = await replay('replay-state-fixed');
    assert.equal(stateFixed.code, 20, stateFixed.stdout + stateFixed.stderr);
    assert.deepEqual([stateFixed.record.status, stateFixed.record.reason], ['not-reproduced', 'state-agrees']);

    state.storedPrice = 1.99; state.shownPrice = 1.99;
    const uiFixed = await replay('replay-ui-fixed');
    assert.equal(uiFixed.code, 20, uiFixed.stdout + uiFixed.stderr);
    assert.deepEqual([uiFixed.record.status, uiFixed.record.reason], ['not-reproduced', 'claim-not-shown']);

    const again = await replay('replay-fault');
    assert.equal(again.code, 22);
    assert.match(again.stdout, /REPLAY_OUTPUT_EXISTS/);

    const evidenceFile = path.join(run, 'evidence.jsonl');
    await fs.writeFile(evidenceFile, (await fs.readFile(evidenceFile, 'utf8')).replace('Apple Juice', 'Apple Juicy'));
    const requestsBefore = state.requests.length;
    const tampered = await replay('replay-tampered');
    assert.equal(tampered.code, 11);
    assert.match(tampered.stdout, /REPLAY_BUNDLE_INVALID/);
    assert.equal(state.requests.length, requestsBefore, 'a refused replay contacted the target');
    assert.deepEqual(state.writes, []);
  } finally {
    server.close(); server.closeAllConnections?.();
    delete process.env.WITNESS_UNLICENSED_DEV;
    await fs.rm(root, {recursive: true, force: true});
  }
});
