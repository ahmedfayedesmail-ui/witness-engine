import test from 'node:test';
import assert from 'node:assert/strict';
import {assertSafePreflightUrl} from '../src/preflight-network.js';

test('preflight network guard accepts public HTTPS URLs', async () => {
  const parsed=await assertSafePreflightUrl('https://example.com/health',{label:'Health'});
  assert.equal(parsed.protocol,'https:');
  assert.equal(parsed.origin,'https://example.com');
});

test('preflight network guard rejects non-HTTPS URLs', async () => {
  await assert.rejects(
    () => assertSafePreflightUrl('http://example.com/health',{label:'Health'}),
    /Health must use HTTPS/
  );
});

test('preflight network guard rejects literal restricted destinations', async () => {
  await assert.rejects(
    () => assertSafePreflightUrl('https://127.0.0.1/health',{label:'Health'}),
    /restricted network address/
  );
  await assert.rejects(
    () => assertSafePreflightUrl('https://[::1]/health',{label:'Health'}),
    /restricted network address/
  );
});
