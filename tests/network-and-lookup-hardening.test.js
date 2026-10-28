import './support/isolated-home.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isPrivateAddress, assertSafeNetworkTarget, createLocalAuthorization } from '../src/authorization.js';
import { assertCommercialPlanEntitlements, assertCommercialPolicy, assertCommercialAddOnEntitlement } from '../src/entitlements.js';
import { getCommercialPlan } from '../src/commercial-config.js';
import { readEvidenceArtifact } from '../src/evidence-dashboard.js';
import { createMemoryAuthorityStore, LicenseAuthority } from '../services/license-authority/core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// HD-10: restricted-address checks cover CGNAT/metadata, broadcast, multicast and
// reserved IPv4, and IPv6 forms (mapped, compatible, NAT64, bracketed) that reach them.
test('restricted IPv4 ranges beyond RFC 1918 are classified', () => {
  const expected = {
    '100.64.0.1': 'shared-address-space',
    '100.100.100.200': 'shared-address-space',
    '100.127.255.255': 'shared-address-space',
    '255.255.255.255': 'broadcast',
    '224.0.0.1': 'multicast',
    '239.255.255.250': 'multicast',
    '240.0.0.1': 'reserved',
    '198.18.0.1': 'benchmarking',
    '192.0.0.8': 'special-purpose'
  };
  for (const [address, kind] of Object.entries(expected)) assert.equal(isPrivateAddress(address), kind, address);
  for (const address of ['100.63.255.255', '100.128.0.1', '8.8.8.8', '1.1.1.1', '223.255.255.255']) {
    assert.equal(isPrivateAddress(address), null, address);
  }
});

test('IPv6 forms that reach restricted IPv4 or local scopes are classified', () => {
  const expected = {
    '::ffff:a9fe:a9fe': 'link-local',
    '::ffff:169.254.169.254': 'link-local',
    '::ffff:7f00:1': 'loopback',
    '64:ff9b::a9fe:a9fe': 'link-local',
    '::127.0.0.1': 'loopback',
    '[::1]': 'private',
    '::1': 'private',
    '::': 'unspecified',
    'fe80::1': 'link-local',
    'febf::1': 'link-local',
    'fd12:3456::1': 'private',
    'ff02::1': 'multicast'
  };
  for (const [address, kind] of Object.entries(expected)) assert.equal(isPrivateAddress(address), kind, address);
  for (const address of ['::ffff:8.8.8.8', '2001:4860:4860::8888', '[2606:4700::1111]']) {
    assert.equal(isPrivateAddress(address), null, address);
  }
});

test('literal restricted targets are refused before any DNS lookup', async () => {
  for (const url of ['http://100.100.100.200/', 'http://[::ffff:a9fe:a9fe]/latest/meta-data', 'http://[64:ff9b::a9fe:a9fe]/', 'http://255.255.255.255/']) {
    await assert.rejects(assertSafeNetworkTarget(url), /restricted network address/, url);
  }
  // Bracketed loopback is an IP literal, not a hostname to resolve.
  const target = await assertSafeNetworkTarget('http://[::1]:8080/', { allowPrivate: true });
  assert.equal(target.hostname, '[::1]');
});

test('local-repository authorization no longer accepts public IP literals', async () => {
  await assert.rejects(
    createLocalAuthorization({ url: 'http://8.8.8.8/', repo: ROOT }),
    /restricted to local\/private development targets/
  );
  const grant = await createLocalAuthorization({ url: 'http://[::1]:8787', repo: ROOT, ttlHours: 1 });
  assert.equal(grant.authorizationType, 'local-repository');
});

// HD-12: plan and add-on names such as "constructor" must be unsupported, not inherited values.
test('inherited property names are unsupported plans and add-ons', async () => {
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.throws(() => assertCommercialPlanEntitlements({ plan: name, features: [] }), error => error.code === 'LICENSE_PLAN_UNSUPPORTED', name);
    assert.throws(() => assertCommercialPolicy({ plan: name }), error => error.code === 'LICENSE_PLAN_UNSUPPORTED', name);
    assert.throws(() => assertCommercialAddOnEntitlement({ plan: 'enterprise-shield' }, name), error => error.code === 'LICENSE_ADDON_UNSUPPORTED', name);
    assert.throws(() => getCommercialPlan(name), /Unsupported commercial plan/, name);
  }
  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: { async getSigner() { return { kid: 'k', async sign() { return ''; } }; } },
    clock: () => new Date('2026-10-01T12:00:00.000Z')
  });
  await assert.rejects(
    authority.createLicense({ licenseId: 'lic_proto', customerId: 'c', plan: 'constructor', repoUrl: 'https://github.com/example/app' }),
    error => typeof error.code === 'string' && !(error instanceof TypeError)
  );
});

// HD-12: evidence artifacts are read only from real paths inside the runs directory.
test('evidence artifacts behind a linked run directory are refused', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-artifact-link-'));
  try {
    const runsDir = path.join(dir, 'runs');
    const outside = path.join(dir, 'outside');
    await fs.mkdir(path.join(runsDir, 'real-run'), { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(runsDir, 'real-run', 'result.json'), '{}');
    await fs.writeFile(path.join(outside, 'secret.json'), JSON.stringify({ secret: crypto.randomUUID() }));
    // A junction needs no elevated rights on Windows; elsewhere it is a directory symlink.
    await fs.symlink(outside, path.join(runsDir, 'linked-run'), 'junction');

    const ok = await readEvidenceArtifact(runsDir, 'real-run', 'result.json');
    assert.equal(ok.stat.isFile(), true);
    await assert.rejects(readEvidenceArtifact(runsDir, 'linked-run', 'secret.json'), /Invalid artifact path/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('symlinked evidence artifact files are refused', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-artifact-symlink-'));
  try {
    const runDir = path.join(dir, 'runs', 'run-1');
    await fs.mkdir(runDir, { recursive: true });
    await fs.writeFile(path.join(dir, 'secret.json'), '{}');
    try {
      await fs.symlink(path.join(dir, 'secret.json'), path.join(runDir, 'link.json'), 'file');
    } catch (error) {
      if (error.code === 'EPERM') { t.skip('file symlinks need elevated rights on this Windows account'); return; }
      throw error;
    }
    await assert.rejects(readEvidenceArtifact(path.join(dir, 'runs'), 'run-1', 'link.json'), /not a regular file/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// HD-12: the public site sends baseline security headers.
test('vercel config sets security headers for every route', async () => {
  const config = JSON.parse(await fs.readFile(path.join(ROOT, 'vercel.json'), 'utf8'));
  const all = config.headers.find(entry => entry.source === '/(.*)');
  const headers = Object.fromEntries(all.headers.map(({ key, value }) => [key.toLowerCase(), value]));
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['x-frame-options'], 'DENY');
  assert.ok(headers['referrer-policy']);
});
