import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Authority runtime configuration contract tests
// Validates fail-closed behavior for signing-key configuration

test('Authority fails when both KEY_PEM and KEY_FILE configured', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'witness-authority-'));
  const keyPath = join(tmpDir, 'test.pem');
  await writeFile(keyPath, 'fake-key');

  try {
    const { createConfiguredAuthority } = await import('../services/license-authority/runtime.js');
    await assert.rejects(
      () => createConfiguredAuthority({
        databaseUrl: 'postgresql://fake',
        keyPem: 'fake-pem',
        keyPath,
        kid: 'test-1'
      }),
      /not both/i,
      'Should reject ambiguous configuration'
    );
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('Authority fails when neither KEY_PEM nor KEY_FILE configured', async () => {
  const { createConfiguredAuthority } = await import('../services/license-authority/runtime.js');
  await assert.rejects(
    () => createConfiguredAuthority({
      databaseUrl: 'postgresql://fake',
      keyPem: '',
      keyPath: '',
      kid: 'test-1'
    }),
    /KEY_PEM or.*KEY_FILE is required/i,
    'Should reject missing key'
  );
});

test('Authority fails when KEY_PEM malformed', async () => {
  const { createPemEd25519KeyProvider } = await import('../services/license-authority/pem-key-provider.js');
  assert.throws(
    () => createPemEd25519KeyProvider({ keyPem: 'not-a-pem', kid: 'test-1' }),
    /valid Ed25519 private key/i,
    'Should reject malformed PEM'
  );
});

test('Authority fails when KEY_FILE missing', async () => {
  const { createPemEd25519KeyProvider, LICENSE_LEASE_SIGNING_PURPOSE } = await import('../services/license-authority/pem-key-provider.js');
  const provider = createPemEd25519KeyProvider({ keyPath: '/nonexistent/key.pem', kid: 'test-1' });
  await assert.rejects(
    async () => await provider.getSigner({ purpose: LICENSE_LEASE_SIGNING_PURPOSE }),
    /could not be read/i,
    'Should reject missing file'
  );
});

test('Authority fails when KEY_ID missing', async () => {
  const { createConfiguredAuthority } = await import('../services/license-authority/runtime.js');
  await assert.rejects(
    () => createConfiguredAuthority({
      databaseUrl: 'postgresql://fake',
      keyPem: '-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----',
      kid: ''
    }),
    /KEY_ID is required/i,
    'Should reject missing KEY_ID'
  );
});
