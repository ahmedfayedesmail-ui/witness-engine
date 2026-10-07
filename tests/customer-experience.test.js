import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

import {
  publicErrorResponse,
  publicRequestId
} from '../services/billing/public-http.js';

const root = new URL('../', import.meta.url);

async function read(path) {
  return readFile(new URL(path, root), 'utf8');
}

test('customer-facing website copy is clean, UTF-8 and proof-conservative', async () => {
  const [index, complete, download, gettingStarted, vercel] = await Promise.all([
    read('site/index.html'),
    read('site/checkout/complete.html'),
    read('site/license-download.html'),
    read('site/get-started.html'),
    read('vercel.json')
  ]);
  const vercelConfig = JSON.parse(vercel);

  for (const page of [index, complete, download, gettingStarted]) {
    assert.doesNotMatch(page, /Â|Ã|ðŸ|â˜|â€”|â€“|â€œ|â€˜|â€™|â€¦/);
  }

  assert.match(index, /Behavior · evidence · release control/);
  assert.match(index, /Live proof snapshot is temporarily unavailable/);
  assert.match(index, /E0–E5/);
  assert.match(index, /Get Pro · \$499\/mo/);
  assert.match(index, /Protection Engine Add-on · \$999 one-time/);

  assert.match(complete, /browser.*not.*proof of payment/i);
  assert.match(complete, /Please do not submit a second payment/i);
  assert.match(complete, /support@witness-engine\.com/);

  assert.match(download, /Secure customer delivery/);
  assert.match(download, /Verified\./);
  assert.match(download, /Download signed license/);
  assert.match(download, /time-limited and bound to this customer/i);
  assert.doesNotMatch(download, /sessionStorage/);

  assert.match(gettingStarted, /From license to first verified run\./);
  assert.match(gettingStarted, /npm install @witness-engine\/cli/);
  assert.match(gettingStarted, /witness license verify/);
  assert.match(gettingStarted, /witness target authorize-local/);
  assert.match(gettingStarted, /witness scan/);
  assert.match(gettingStarted, /Self-serve checkout currently proves control only through the public-repository challenge path/i);

  const headerText = vercelConfig.headers.flatMap(entry => entry.headers || []);
  const headerMap = new Map(headerText.map(entry => [entry.key.toLowerCase(), entry.value]));
  assert.equal(headerMap.get('x-content-type-options'), 'nosniff');
  assert.equal(headerMap.get('x-frame-options'), 'DENY');
  assert.equal(headerMap.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(headerMap.get('permissions-policy'), 'camera=(), microphone=(), geolocation=(), payment=()');
  assert.ok(vercelConfig.headers.some(entry => entry.source === '/license-download'));
  assert.ok(vercelConfig.headers.some(entry => entry.source === '/checkout/complete'));
});

test('public error responses provide a safe customer message and support reference', () => {
  const requestId = publicRequestId();
  assert.match(requestId, /^req_[a-f0-9]{24}$/);

  const result = publicErrorResponse(
    {code: 'PUBLIC_RATE_LIMITED', message: 'internal implementation detail'},
    requestId
  );

  assert.equal(result.status, 429);
  assert.equal(result.payload.ok, false);
  assert.equal(result.payload.error, 'PUBLIC_RATE_LIMITED');
  assert.match(result.payload.message, /too many attempts/i);
  assert.doesNotMatch(result.payload.message, /internal implementation detail/);
  assert.equal(result.payload.requestId, requestId);

  const internal = publicErrorResponse(
    {code: 'FULFILLMENT_UNEXPECTED_INTERNAL_STATE', message: 'database details'},
    requestId
  );
  assert.equal(internal.status, 500);
  assert.equal(internal.payload.error, 'FULFILLMENT_UNEXPECTED_INTERNAL_STATE');
  assert.match(internal.payload.message, /could not complete that request/i);
  assert.doesNotMatch(internal.payload.message, /database details/);
});
