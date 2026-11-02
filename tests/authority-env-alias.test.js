import { test } from 'node:test';
import assert from 'node:assert/strict';

test('Authority accepts WITNESS_AUTHORITY_PRIVATE_KEY as alias for WITNESS_AUTHORITY_KEY_PEM', async () => {
  const originalPem = process.env.WITNESS_AUTHORITY_KEY_PEM;
  const originalPrivate = process.env.WITNESS_AUTHORITY_PRIVATE_KEY;
  const originalKeyId = process.env.WITNESS_AUTHORITY_KEY_ID;

  delete process.env.WITNESS_AUTHORITY_KEY_PEM;
  process.env.WITNESS_AUTHORITY_PRIVATE_KEY = `-----BEGIN PRIVATE KEY-----
MC4CAQAwBQYDK2VwBCIEIK8xHT8fyQH1fR6iuV4qdmY7OGLlHwNL9/+H2pYI8e6D
-----END PRIVATE KEY-----`;
  process.env.WITNESS_AUTHORITY_KEY_ID = 'test-alias-1';

  try {
    const { createConfiguredAuthority } = await import('../services/license-authority/runtime.js');
    const { authority } = await createConfiguredAuthority({
      databaseUrl: 'postgresql://localhost/nonexistent_test_db'
    });
    assert.ok(authority, 'Authority should construct with WITNESS_AUTHORITY_PRIVATE_KEY');
  } finally {
    if (originalPem !== undefined) process.env.WITNESS_AUTHORITY_KEY_PEM = originalPem;
    else delete process.env.WITNESS_AUTHORITY_KEY_PEM;
    if (originalPrivate !== undefined) process.env.WITNESS_AUTHORITY_PRIVATE_KEY = originalPrivate;
    else delete process.env.WITNESS_AUTHORITY_PRIVATE_KEY;
    if (originalKeyId !== undefined) process.env.WITNESS_AUTHORITY_KEY_ID = originalKeyId;
    else delete process.env.WITNESS_AUTHORITY_KEY_ID;
  }
});

test('Authority prefers WITNESS_AUTHORITY_KEY_PEM when both aliases are present', async () => {
  const originalPem = process.env.WITNESS_AUTHORITY_KEY_PEM;
  const originalPrivate = process.env.WITNESS_AUTHORITY_PRIVATE_KEY;
  const originalKeyId = process.env.WITNESS_AUTHORITY_KEY_ID;

  process.env.WITNESS_AUTHORITY_KEY_PEM = `-----BEGIN PRIVATE KEY-----
MC4CAQAwBQYDK2VwBCIEIK8xHT8fyQH1fR6iuV4qdmY7OGLlHwNL9/+H2pYI8e6D
-----END PRIVATE KEY-----`;
  process.env.WITNESS_AUTHORITY_PRIVATE_KEY = 'ignored-value';
  process.env.WITNESS_AUTHORITY_KEY_ID = 'test-prefer-1';

  try {
    const { createConfiguredAuthority } = await import('../services/license-authority/runtime.js');
    const { authority } = await createConfiguredAuthority({
      databaseUrl: 'postgresql://localhost/nonexistent_test_db'
    });
    assert.ok(authority, 'Authority should construct, preferring WITNESS_AUTHORITY_KEY_PEM');
  } finally {
    if (originalPem !== undefined) process.env.WITNESS_AUTHORITY_KEY_PEM = originalPem;
    else delete process.env.WITNESS_AUTHORITY_KEY_PEM;
    if (originalPrivate !== undefined) process.env.WITNESS_AUTHORITY_PRIVATE_KEY = originalPrivate;
    else delete process.env.WITNESS_AUTHORITY_PRIVATE_KEY;
    if (originalKeyId !== undefined) process.env.WITNESS_AUTHORITY_KEY_ID = originalKeyId;
    else delete process.env.WITNESS_AUTHORITY_KEY_ID;
  }
});
