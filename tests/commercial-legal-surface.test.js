import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const files = [
  '../site/terms.html',
  '../site/privacy.html',
  '../site/refund-policy.html'
];

test('public legal surface uses current Lemon Squeezy provider truth', async () => {
  for (const file of files) {
    const content = await fs.readFile(new URL(file, import.meta.url), 'utf8');
    assert.match(content, /Lemon Squeezy/);
    assert.doesNotMatch(content, /Paddle/i);
    assert.doesNotMatch(content, /Paymob/i);
    assert.doesNotMatch(content, /Stripe/i);
  }
});
