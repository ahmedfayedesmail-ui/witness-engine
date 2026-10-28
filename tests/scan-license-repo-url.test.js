import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PLAN_FEATURES } from '../src/entitlements.js';
import { createLicenseSigningBytes } from '../src/license.js';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

// `witness scan --repo-url` must bind the license to the supplied repository
// when the working copy has no GitHub origin, instead of silently ignoring the
// flag. The license check runs before target authorization, so a correctly
// bound license reaches the authorization refusal (exit 2) and never scans.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'witness.js');
const REPO_URL = 'https://github.com/example-owner/example-repo';

async function licenseFixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-scan-repo-url-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const now = Date.now();
  const payload = {
    licenseId: 'lic_scan_repo_url_test',
    customerId: 'customer_scan_repo_url_test',
    plan: 'enterprise-shield',
    repoUrl: REPO_URL,
    issuedAt: new Date(now - 60_000).toISOString(),
    notBefore: new Date(now - 60_000).toISOString(),
    expiresAt: new Date(now + 86_400_000).toISOString(),
    features: [...PLAN_FEATURES['enterprise-shield']],
    status: 'active'
  };
  const envelope = { schema: 'witness-license.v1', kid: 'scan-repo-url-test', payload, signature: '' };
  envelope.signature = crypto.sign(null, createLicenseSigningBytes(envelope), privateKey).toString('base64url');
  const licenseFile = path.join(dir, 'license.json');
  const publicKeyFile = path.join(dir, 'public.pem');
  await writeFile(licenseFile, JSON.stringify(envelope), 'utf8');
  await writeFile(publicKeyFile, publicKey.export({ type: 'spki', format: 'pem' }), 'utf8');
  return { dir, licenseFile, publicKeyFile };
}

function scan(cwd, args) {
  const result = spawnSync(process.execPath, [BIN, 'scan', ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, WITNESS_LICENSE_FILE: '', WITNESS_LICENSE_PUBLIC_KEY: '', WITNESS_LICENSE_PUBLIC_KEYS: '' }
  });
  if (result.error) throw result.error;
  return { code: result.status, stderr: result.stderr };
}

test('scan honors --repo-url for license binding outside a GitHub working copy', async (t) => {
  const { dir, licenseFile, publicKeyFile } = await licenseFixture(t);
  const result = scan(dir, [
    '--url', 'http://127.0.0.1:9/',
    '--license', licenseFile,
    '--license-public-key', publicKeyFile,
    '--repo-url', REPO_URL,
    '--personas', 'guest',
    '--output', path.join(dir, 'run')
  ]);
  assert.doesNotMatch(result.stderr, /LICENSE_REPO_BINDING_UNAVAILABLE|LICENSE_REPO_MISMATCH/);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /authorization/i, 'license passed; the scan still refuses an unauthorized target');
});

test('scan --repo-url for a different repository is rejected as a license mismatch', async (t) => {
  const { dir, licenseFile, publicKeyFile } = await licenseFixture(t);
  const result = scan(dir, [
    '--url', 'http://127.0.0.1:9/',
    '--license', licenseFile,
    '--license-public-key', publicKeyFile,
    '--repo-url', 'https://github.com/example-owner/other-repo',
    '--personas', 'guest',
    '--output', path.join(dir, 'run')
  ]);
  assert.equal(result.code, 13);
  assert.match(result.stderr, /LICENSE_REPO_MISMATCH/);
});
