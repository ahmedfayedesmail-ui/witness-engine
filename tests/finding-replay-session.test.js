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

// The catalog is shown only to a signed-in session (cookie sid=ok); anyone else gets a sign-in page.
const CATALOG = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shop</title></head><body><main id="grid">Loading</main>
<script>fetch('/rest/products/search?q=').then(r => r.json()).then(r => { document.getElementById('grid').innerHTML = r.data.map(p => '<div><div>' + p.name + '</div><div>' + p.price.toFixed(2) + '</div></div>').join(''); });</script></body></html>`;
const SIGN_IN = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in</title></head><body><h1>Please log in to continue</h1></body></html>';
const TRUTH = {schema: 'witness-business-truth.v1', checks: [{id: 'account-price', when: {pathPattern: '^/$'}, browser: {successPattern: 'Apple Juice \\(1000ml\\) 0\\.49'},
  api: {method: 'GET', path: '/api/Products/1', expectStatus: 200}, state: {assertions: [{path: 'data.price', equals: 0.49}]}, verification: {pollAttempts: 1}}]};
const POLICY = {schema: 'witness-write-allowlist.v1', entries: [], declaredReads: [{method: 'GET', path: '/rest/products/search', reason: 'catalog'}, {method: 'GET', path: '/api/Products/1', reason: 'state read'}]};
const session = (value) => JSON.stringify({cookies: [{name: 'sid', value, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax'}], origins: []});

test('a finding from a signed-in persona replays only with a session; an expired session is undecided, not fixed', async (t) => {
  if (!(await launchable())) { t.skip('Playwright Chromium is not installed'); return; }
  process.env.WITNESS_UNLICENSED_DEV = '1';
  const { createLocalAuthorization } = await import('../src/authorization.js');
  const { createDevelopmentLicense } = await import('../src/dev-license.js');
  const { scanApplication } = await import('../src/scanner.js');
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.method + ' ' + req.url);
    const json = (value) => { res.writeHead(200, {'content-type': 'application/json'}); res.end(JSON.stringify(value)); };
    if (req.url === '/robots.txt' || req.url === '/sitemap.xml') { res.writeHead(404); res.end(); return; }
    if (req.url === '/rest/products/search?q=') { json({data: [{id: 1, name: 'Apple Juice (1000ml)', price: 0.49}]}); return; }
    if (req.url === '/api/Products/1') { json({data: {id: 1, name: 'Apple Juice (1000ml)', price: 1.99}}); return; }
    res.writeHead(200, {'content-type': 'text/html'}); res.end(/(^|;\s*)sid=ok(;|$)/.test(req.headers.cookie || '') ? CATALOG : SIGN_IN);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-replay-session-'));
  try {
    await promisify(execFile)('git', ['init', '-q'], {cwd: root});
    const repoUrl = 'https://github.com/example/replay-session-fixture';
    const dev = createDevelopmentLicense({repoUrl});
    const licenseFile = path.join(root, 'license.json');
    const keyFile = path.join(root, 'license.pem');
    await fs.writeFile(licenseFile, JSON.stringify(dev.license));
    await fs.writeFile(keyFile, dev.publicKeyPem);
    const grant = await createLocalAuthorization({url: origin, repo: root, ttlHours: 1});
    const grantFile = path.join(root, 'grant.json');
    await fs.writeFile(grantFile, JSON.stringify(grant));
    const valid = path.join(root, 'session-valid.json');
    const expired = path.join(root, 'session-expired.json');
    await fs.writeFile(valid, session('ok'));
    await fs.writeFile(expired, session('expired'));
    const run = path.join(root, 'run');
    const result = await scanApplication({url: origin + '/', repo: root, authorization: grant, allowPrivate: true, output: run, personas: ['customer'], personaProfiles: {customer: valid},
      allowSafeActions: false, maxPages: 1, licenseFile, licensePublicKeyFile: keyFile, licenseRepoUrl: repoUrl, businessTruth: TRUTH, writeAllowlist: POLICY, getPolicy: 'declared-only'});
    const [f] = result.findings.filter(x => x.code === 'BUSINESS-TRUTH-001');
    assert.ok(f, 'the signed-in scan reports the contradiction');
    const script = path.join(run, f.evidence.replayScript);
    const replay = (name, extra) => new Promise(resolve => {
      const out = path.join(root, name);
      execFile(process.execPath, [script, '--grant', grantFile, '--local', '--repo', root, '--repo-url', repoUrl, '--license', licenseFile, '--license-public-key', keyFile, '--output', out, ...extra],
        {env: {...process.env, WITNESS_BIN: BIN}}, async (error, stdout, stderr) => {
          const text = await fs.readFile(path.join(out, 'replay.json'), 'utf8').catch(() => null);
          resolve({code: error ? error.code : 0, stdout, stderr, text, record: text ? JSON.parse(text) : null});
        });
    });

    const before = requests.length;
    const missing = await replay('replay-no-session', []);
    assert.equal(missing.code, 22);
    assert.match(missing.stdout, /REPLAY_PROFILE_REQUIRED/);
    assert.equal(requests.length, before, 'a refused replay contacted the target');

    const signedIn = await replay('replay-signed-in', ['--profile', valid]);
    assert.equal(signedIn.code, 0, signedIn.stdout + signedIn.stderr);
    assert.equal(signedIn.record.status, 'reproduced');
    assert.equal(signedIn.record.replay.profileProvided, true);
    assert.doesNotMatch(signedIn.text, /session-valid/, 'the session file path reached replay.json');

    const lapsed = await replay('replay-expired', ['--profile', expired]);
    assert.equal(lapsed.code, 21, lapsed.stdout + lapsed.stderr);
    assert.deepEqual([lapsed.record.status, lapsed.record.reason], ['undecided', 'session-not-authenticated']);
  } finally {
    server.close(); server.closeAllConnections?.();
    delete process.env.WITNESS_UNLICENSED_DEV;
    await fs.rm(root, {recursive: true, force: true});
  }
});
