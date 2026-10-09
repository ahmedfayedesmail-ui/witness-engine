import test from 'node:test';
import assert from 'node:assert/strict';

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
