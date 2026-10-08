import test from 'node:test';
import assert from 'node:assert/strict';
import { LEMON_SQUEEZY_MAX_WEBHOOK_BODY_BYTES, readRawBody } from '../api/webhooks/lemonsqueezy.js';

test('Lemon Squeezy webhook handler source disables automatic body parsing for raw signature verification', async()=>{
  const fs=await import('node:fs/promises');
  const source=await fs.readFile(new URL('../api/webhooks/lemonsqueezy.js', import.meta.url),'utf8');
  assert.match(source,/bodyParser:\s*false/);
  assert.match(source,/x-signature/i);
  assert.match(source,/x-event-name/i);
  assert.match(source,/readRawBody/);
  assert.match(source,/verifyLemonSqueezySignature/);
  assert.match(source,/LEMON_SIGNATURE_INVALID/);
  const signatureGateIndex = source.indexOf('signingSecrets: [signingSecret]');
  const runtimeConstructionIndex = source.indexOf('runtime = await createLiveBillingRuntime');
  assert.ok(signatureGateIndex >= 0);
  assert.ok(runtimeConstructionIndex >= 0);
  assert.ok(
    signatureGateIndex < runtimeConstructionIndex,
    'webhook signature authentication must occur before live DB runtime construction'
  );
});

test('Lemon webhook raw body reader accepts an exact bounded body', async () => {
  const body = Buffer.alloc(1024, 0x61);
  const request = {
    headers: {'content-length': String(body.length)},
    async *[Symbol.asyncIterator]() {
      yield body.subarray(0, 8);
      yield body.subarray(8);
    }
  };

  const actual = await readRawBody(request, {maxBytes: 1024});
  assert.deepEqual(actual, body);
  assert.equal(LEMON_SQUEEZY_MAX_WEBHOOK_BODY_BYTES, 1024 * 1024);
});

test('Lemon webhook raw body reader rejects oversized Content-Length before consuming the stream', async () => {
  let consumed = false;
  const request = {
    headers: {'content-length': '1025'},
    async *[Symbol.asyncIterator]() {
      consumed = true;
      yield Buffer.alloc(1);
    }
  };

  await assert.rejects(
    readRawBody(request, {maxBytes: 1024}),
    error => error?.code === 'LEMON_WEBHOOK_BODY_TOO_LARGE'
  );
  assert.equal(consumed, false);
});

test('Lemon webhook raw body reader enforces the aggregate byte limit for chunked requests', async () => {
  const request = {
    headers: {},
    async *[Symbol.asyncIterator]() {
      yield Buffer.alloc(512, 0x61);
      yield Buffer.alloc(513, 0x62);
    }
  };

  await assert.rejects(
    readRawBody(request, {maxBytes: 1024}),
    error => error?.code === 'LEMON_WEBHOOK_BODY_TOO_LARGE'
  );
});

