import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { COMMERCIAL_PLANS, COMMERCIAL_ADDONS } from '../src/commercial-config.js';

test('launch quickstart pricing matches executable commercial contract', async () => {
  const doc = await fs.readFile(new URL('../docs/quick-start-guide.md', import.meta.url), 'utf8');
  const usd = value => new Intl.NumberFormat('en-US').format(value);
  assert.ok(doc.includes(`Pro ($${usd(COMMERCIAL_PLANS.pro.priceUsd)}/month per repository)`));
  assert.ok(doc.includes(`Enterprise Shield ($${usd(COMMERCIAL_PLANS['enterprise-shield'].priceUsd)}/month per repository)`));
  // What is not on sale (commercial-config availability) is said so, and the withdrawn add-on has no price.
  assert.notEqual(COMMERCIAL_PLANS['enterprise-shield'].availability, 'available');
  assert.match(doc, /Enterprise Shield \(\$[\d,]+\/month per repository\)\*\*, which is not on sale yet/);
  assert.equal(COMMERCIAL_ADDONS['protection-engine'].availability, 'withdrawn');
  assert.match(doc, /Protection Engine Add-on is not sold separately/);
  assert.doesNotMatch(doc, new RegExp('\\$' + usd(COMMERCIAL_ADDONS['protection-engine'].priceUsd) + ' one-time'));
  assert.doesNotMatch(doc, /Pro \(\$299\/month\)/);
  assert.doesNotMatch(doc, /Enterprise Shield \(\$999\/month\)/);
});
