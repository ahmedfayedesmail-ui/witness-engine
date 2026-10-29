import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

async function launchable() {
  try { const {chromium} = await import('playwright'); const b = await chromium.launch({headless: true}); await b.close(); return true; } catch { return false; }
}

const page = (thirdParty) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Profile</title></head><body>
<h1>Profile</h1><button id="a">Continue</button><button id="b">Next</button><button id="c">More</button><button id="d">Open</button><p id="s">Ready</p>
<script>
const s = document.getElementById('s');
document.getElementById('a').addEventListener('click', async () => { await fetch('/api/state').catch(() => {}); s.textContent = 'Saved successfully'; });
document.getElementById('b').addEventListener('click', async () => { await fetch('/api/state').catch(() => {}); s.textContent = 'Not saved. Please retry.'; });
document.getElementById('c').addEventListener('click', async () => { await fetch(${JSON.stringify(thirdParty)} + '/collect').catch(() => {}); s.textContent = 'Profile updated'; });
document.getElementById('d').addEventListener('click', () => { fetch('/api/write', {method: 'POST'}).catch(() => {}); });
</script></body></html>`;

test('scan: negation, unrelated failures, overlapping codes and guard-blocked actions', async (t) => {
  if (!(await launchable())) { t.skip('Playwright Chromium is not installed'); return; }
  process.env.WITNESS_UNLICENSED_DEV = '1';
  const { createLocalAuthorization } = await import('../src/authorization.js');
  const { createDevelopmentLicense } = await import('../src/dev-license.js');
  const { scanApplication } = await import('../src/scanner.js');
  // A different site for the browser: the page is served from 127.0.0.1, the tracker is addressed as localhost.
  const tracker = http.createServer((req, res) => { res.writeHead(404, {'access-control-allow-origin': '*'}); res.end(); });
  await new Promise(resolve => tracker.listen(0, '127.0.0.1', resolve));
  const thirdParty = 'http://localhost:' + tracker.address().port;
  const server = http.createServer((req, res) => {
    if (req.url === '/api/state') { res.writeHead(500, {'content-type': 'application/json'}); res.end('{"ok":false}'); return; }
    if (req.url === '/robots.txt' || req.url === '/sitemap.xml') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'content-type': 'text/html'}); res.end(page(thirdParty));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-contradiction-scan-'));
  try {
    await promisify(execFile)('git', ['init', '-q'], {cwd: root});
    const repoUrl = 'https://github.com/example/contradiction-fixture';
    const dev = createDevelopmentLicense({repoUrl});
    const licenseFile = path.join(root, 'license.json');
    const keyFile = path.join(root, 'license.pem');
    await fs.writeFile(licenseFile, JSON.stringify(dev.license));
    await fs.writeFile(keyFile, dev.publicKeyPem);
    const grant = await createLocalAuthorization({url: origin, repo: root, ttlHours: 1});
    const result = await scanApplication({
      url: origin + '/profile', repo: root, authorization: grant, allowPrivate: true, output: path.join(root, 'run'), personas: ['guest'],
      allowSafeActions: true, maxPages: 1, licenseFile, licensePublicKeyFile: keyFile, licenseRepoUrl: repoUrl
    });

    const transitions = result.pages.flatMap(p => p.transitions || []);
    const clicked = new Set(transitions.map(tr => tr.action?.selector));
    for (const selector of ['#a', '#b', '#c', '#d']) assert.ok(clicked.has(selector), `scan did not click ${selector}: ${[...clicked].join(', ')}`);
    const third = transitions.find(tr => tr.action?.selector === '#c');
    assert.ok((third.network || []).some(r => String(r.url).startsWith(thirdParty) && (Number(r.status) >= 400 || r.error)), 'the third-party failure was not observed');

    const codesFor = (selector) => result.findings.filter(f => f.evidence?.action?.selector === selector).map(f => f.code).sort();
    // Plain success after a failed first-party request: confirmed, and TRUTH-001 is folded into it.
    // CONTRADICTION-002 does not report the same occurrence a second time.
    assert.deepEqual(codesFor('#a'), ['CONTRADICTION-001']);
    assert.deepEqual(result.findings.find(f => f.code === 'CONTRADICTION-001').evidence.alsoMatched, ['TRUTH-001']);
    // "Not saved. Please retry." after the same failure is a clear error, not a contradiction.
    assert.deepEqual(codesFor('#b'), []);
    // "Profile updated" with only a failed third-party read: nothing to contradict.
    assert.deepEqual(codesFor('#c'), []);
    // The write guard blocked the action's POST: not reported as "no observable change".
    assert.deepEqual(codesFor('#d'), []);
    assert.equal(result.findings.filter(f => f.code === 'TRUTH-001').length, 0);
    assert.equal(result.summary.confirmedFindings, result.findings.filter(f => ['confirmed', 'reproduced'].includes(f.confidence)).length);
    assert.equal(result.summary.confirmedFindings + result.summary.observedFindings, result.findings.length);
  } finally {
    server.close();
    tracker.close();
    delete process.env.WITNESS_UNLICENSED_DEV;
    await fs.rm(root, {recursive: true, force: true});
  }
});
