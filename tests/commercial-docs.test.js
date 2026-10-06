import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { COMMERCIAL_PLANS, COMMERCIAL_ADDONS } from '../src/commercial-config.js';

test('launch quickstart pricing matches executable commercial contract', async () => {
  const doc = await fs.readFile(new URL('../docs/quick-start-guide.md', import.meta.url), 'utf8');
  const usd = value => new Intl.NumberFormat('en-US').format(value);
  assert.ok(doc.includes(`Pro ($${usd(COMMERCIAL_PLANS.pro.priceUsd)}/month per repository)`));
  assert.ok(doc.includes(`Enterprise Shield ($${usd(COMMERCIAL_PLANS['enterprise-shield'].priceUsd)}/month per repository)`));
  assert.match(doc, new RegExp('Protection Engine Add-on.*\\$' + usd(COMMERCIAL_ADDONS['protection-engine'].priceUsd) + ' one-time'));
  assert.doesNotMatch(doc, /Pro \(\$299\/month\)/);
  assert.doesNotMatch(doc, /Enterprise Shield \(\$999\/month\)/);
});
