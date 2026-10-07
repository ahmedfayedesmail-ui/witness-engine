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
  const [index, complete, download] = await Promise.all([
    read('site/index.html'),
    read('site/checkout/complete.html'),
    read('site/license-download.html')
  ]);

  for (const page of [index, complete, download]) {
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
});
