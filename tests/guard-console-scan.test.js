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

// On load the page sends a POST (aborted by the write guard, which makes Chromium log
// "net::ERR_BLOCKED_BY_CLIENT") and logs one console error of its own.
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Catalog</title></head><body><h1>Catalog</h1>
<script>
fetch('/api/catalog', {method: 'POST', body: '{}'}).catch(() => {});
fetch('/api/catalog', {method: 'POST', body: '{}'}).catch(() => {});
setTimeout(() => console.error('catalog widget crashed'), 50);
</script></body></html>`;

test('scan: requests aborted by the write guard are not reported as application console errors', async (t) => {
  if (!(await launchable())) { t.skip('Playwright Chromium is not installed'); return; }
  process.env.WITNESS_UNLICENSED_DEV = '1';
  const { createLocalAuthorization } = await import('../src/authorization.js');
  const { createDevelopmentLicense } = await import('../src/dev-license.js');
  const { scanApplication } = await import('../src/scanner.js');
  const writes = [];
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') writes.push(req.method + ' ' + req.url);
    if (req.url === '/robots.txt' || req.url === '/sitemap.xml') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'content-type': 'text/html'}); res.end(PAGE);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-guard-console-'));
  try {
    await promisify(execFile)('git', ['init', '-q'], {cwd: root});
    const repoUrl = 'https://github.com/example/guard-console-fixture';
    const dev = createDevelopmentLicense({repoUrl});
    const licenseFile = path.join(root, 'license.json');
    const keyFile = path.join(root, 'license.pem');
    await fs.writeFile(licenseFile, JSON.stringify(dev.license));
    await fs.writeFile(keyFile, dev.publicKeyPem);
    const grant = await createLocalAuthorization({url: origin, repo: root, ttlHours: 1});
    const result = await scanApplication({
      url: origin + '/', repo: root, authorization: grant, allowPrivate: true, output: path.join(root, 'run'), personas: ['guest'],
      allowSafeActions: false, maxPages: 1, licenseFile, licensePublicKeyFile: keyFile, licenseRepoUrl: repoUrl
    });
    assert.deepEqual(writes, [], 'a write reached the server');
    assert.ok(result.writeGuard.blockedWrites >= 1, 'the guard did not block the POST');
    const consoleFindings = result.findings.filter(f => f.code === 'CONSOLE-001');
    // The guard's own aborts are not evidence about the application.
    assert.equal(consoleFindings.filter(f => /ERR_BLOCKED_BY_CLIENT/.test(f.evidence?.message || '')).length, 0);
    // The application's own console error is still reported.
    assert.deepEqual(consoleFindings.map(f => f.evidence.message), ['catalog widget crashed']);
    const [page] = result.pages;
    assert.equal(page.consoleErrors.some(m => /ERR_BLOCKED_BY_CLIENT/.test(m)), false);
    assert.ok(page.guardBlockedConsoleErrors >= 1, 'guard-caused console messages are counted, not dropped silently');
  } finally {
    server.close();
    delete process.env.WITNESS_UNLICENSED_DEV;
    await fs.rm(root, {recursive: true, force: true});
  }
});
