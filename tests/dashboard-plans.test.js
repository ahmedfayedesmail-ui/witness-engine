import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { html } from '../src/dashboard.js';
import { COMMERCIAL_PLANS } from '../src/commercial-config.js';

// The control plane's plan card used to be a hard-coded copy of the plans with old prices
// ($299 / $999) after the recorded prices became $499 / $1,499. It must show the config.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the control plane plan card shows the commercial config, not a stored copy', async () => {
  const page = html();
  const match = page.match(/id="plans">([^<]*)<\/pre>/);
  assert.ok(match, 'plan card missing');
  const shown = JSON.parse(match[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  assert.deepEqual(shown, JSON.parse(JSON.stringify(COMMERCIAL_PLANS)));
  for (const plan of ['free', 'pro', 'enterprise-shield']) assert.equal(shown[plan].priceUsd, COMMERCIAL_PLANS[plan].priceUsd, plan);
  const source = await fs.readFile(path.join(ROOT, 'src', 'dashboard.js'), 'utf8');
  assert.doesNotMatch(source, /"priceUsd":\d/, 'dashboard source holds a literal price');
});
