import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { startDashboard } from '../src/dashboard.js';
import { PLAN_FEATURES } from '../src/entitlements.js';
import { createLicenseSigningBytes } from '../src/license.js';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

// The control plane binds to loopback, but other web pages can still reach it through
// DNS rebinding (foreign Host) or "simple" cross-site POSTs (text/plain, foreign Origin).

const REPO_URL = 'https://github.com/ahmedfayedesmail-ui/witness-engine';

async function startLicensedDashboard() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const now = Date.now();
  const envelope = {
    schema: 'witness-license.v1',
    kid: 'dashboard-guard-test',
    payload: {
      licenseId: 'lic_dashboard_guard', customerId: 'customer_dashboard_guard', plan: 'enterprise-shield', repoUrl: REPO_URL,
      issuedAt: new Date(now - 60_000).toISOString(), notBefore: new Date(now - 60_000).toISOString(),
      expiresAt: new Date(now + 30 * 86_400_000).toISOString(), features: [...PLAN_FEATURES['enterprise-shield']], status: 'active'
    },
    signature: ''
  };
  envelope.signature = crypto.sign(null, createLicenseSigningBytes(envelope), privateKey).toString('base64url');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-dashboard-guard-'));
  const licenseFile = path.join(dir, 'license.json');
  const publicKeyFile = path.join(dir, 'public.pem');
  await fs.writeFile(licenseFile, JSON.stringify(envelope));
  await fs.writeFile(publicKeyFile, publicKey.export({ type: 'spki', format: 'pem' }));
  const workspace = path.join(dir, 'workspace');
  const { server } = await startDashboard({
    host: '127.0.0.1', port: 0, workspace, licenseFile, licensePublicKeyFile: publicKeyFile, licenseRepoUrl: REPO_URL
  });
  return { dir, workspace, server, port: server.address().port };
}

function request(port, { method = 'GET', path: urlPath = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test('control plane rejects foreign Host headers (DNS rebinding)', async () => {
  const ctx = await startLicensedDashboard();
  try {
    const own = await request(ctx.port, { path: '/api/health', headers: { host: `127.0.0.1:${ctx.port}` } });
    assert.equal(own.status, 200);
    const localhost = await request(ctx.port, { path: '/api/health', headers: { host: `localhost:${ctx.port}` } });
    assert.equal(localhost.status, 200);
    for (const host of [`attacker.example:${ctx.port}`, 'attacker.example', `127.0.0.1:${ctx.port + 1}`]) {
      const rebound = await request(ctx.port, { path: '/api/evidence/runs', headers: { host } });
      assert.equal(rebound.status, 421, host);
    }
  } finally {
    ctx.server.close();
    await fs.rm(ctx.dir, { recursive: true, force: true });
  }
});

test('control plane rejects cross-site and non-JSON POSTs before acting on them', async () => {
  const ctx = await startLicensedDashboard();
  const target = path.join(ctx.dir, 'clobbered', 'grant.json');
  const body = JSON.stringify({ url: 'http://127.0.0.1:9', repo: ctx.dir, output: target });
  const host = `127.0.0.1:${ctx.port}`;
  try {
    const simple = await request(ctx.port, { method: 'POST', path: '/api/local-authorize', headers: { host, 'content-type': 'text/plain' }, body });
    assert.equal(simple.status, 415);
    const foreign = await request(ctx.port, { method: 'POST', path: '/api/local-authorize', headers: { host, origin: 'https://attacker.example', 'content-type': 'application/json' }, body });
    assert.equal(foreign.status, 403);
    const fetchMeta = await request(ctx.port, { method: 'POST', path: '/api/scan', headers: { host, 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }, body: '{}' });
    assert.equal(fetchMeta.status, 403);
    await assert.rejects(fs.stat(target), { code: 'ENOENT' });

    // The dashboard's own page posts same-origin JSON; that still reaches the route.
    const sameOrigin = await request(ctx.port, { method: 'POST', path: '/api/challenge', headers: { host, origin: `http://${host}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://example.com' }) });
    assert.equal(sameOrigin.status, 200);
    assert.ok(JSON.parse(sameOrigin.body).challenge);
  } finally {
    ctx.server.close();
    await fs.rm(ctx.dir, { recursive: true, force: true });
  }
});

test('job and report ids cannot traverse out of the jobs directory', async () => {
  const ctx = await startLicensedDashboard();
  const host = `127.0.0.1:${ctx.port}`;
  try {
    await fs.writeFile(path.join(ctx.workspace, 'secret.json'), JSON.stringify({ output: ctx.dir, secret: 'outside-jobs' }));
    await fs.writeFile(path.join(ctx.dir, 'report.html'), '<p>outside</p>');
    const job = await request(ctx.port, { path: '/api/jobs/..%2Fsecret', headers: { host } });
    assert.equal(job.status, 404);
    assert.doesNotMatch(job.body, /outside-jobs/);
    const report = await request(ctx.port, { path: '/report/..%2Fsecret', headers: { host } });
    assert.equal(report.status, 404);
    assert.doesNotMatch(report.body, /outside/);
  } finally {
    ctx.server.close();
    await fs.rm(ctx.dir, { recursive: true, force: true });
  }
});

test('served scan reports carry the script-free CSP header', async () => {
  const ctx = await startLicensedDashboard();
  const host = `127.0.0.1:${ctx.port}`;
  try {
    const runDir = path.join(ctx.dir, 'run');
    await fs.mkdir(runDir, { recursive: true });
    await fs.writeFile(path.join(runDir, 'report.html'), '<p>report</p>');
    await fs.writeFile(path.join(ctx.workspace, 'jobs', 'abc123.json'), JSON.stringify({ id: 'abc123', status: 'complete', output: runDir }));
    const res = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: ctx.port, path: '/report/abc123', headers: { host } }, response => {
        response.resume();
        response.on('end', () => resolve(response));
      }).on('error', reject);
    });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers['content-security-policy']), /default-src 'none'/);
  } finally {
    ctx.server.close();
    await fs.rm(ctx.dir, { recursive: true, force: true });
  }
});

test('oversized request bodies are rejected', async () => {
  const ctx = await startLicensedDashboard();
  const host = `127.0.0.1:${ctx.port}`;
  try {
    const big = JSON.stringify({ url: 'x'.repeat(1_100_000) });
    const res = await request(ctx.port, { method: 'POST', path: '/api/challenge', headers: { host, 'content-type': 'application/json' }, body: big });
    assert.equal(res.status, 400);
    assert.match(res.body, /too large/);
  } finally {
    ctx.server.close();
    await fs.rm(ctx.dir, { recursive: true, force: true });
  }
});
