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
    if (file.endsWith('terms.html')) {
      assert.match(content, /\$499 per repository per month/);
      assert.match(content, /\$1,499 per repository per month/);
      assert.match(content, /\$999 one-time per repository/);
      assert.doesNotMatch(content, /\$299/);
      assert.doesNotMatch(content, /\$999 per repository per month/);
      assert.doesNotMatch(content, /\$599 one-time/);
    }
  }
});
