import test from 'node:test';
import assert from 'node:assert/strict';
import { detectContradictions } from '../src/contradictions.js';

test('detects visible success after failed network request', () => {
  const findings = detectContradictions({
    before: { url: 'https://example.test/checkout' },
    after: { url: 'https://example.test/checkout', text: 'Payment successful', textHash: '2' },
    network: [{ url: 'https://example.test/api/pay', status: 500 }]
  });
  assert.equal(findings[0].code, 'CONTRADICTION-001');
});
