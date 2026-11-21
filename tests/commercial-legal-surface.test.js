import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { COMMERCIAL_ADDONS, COMMERCIAL_PLANS } from '../src/commercial-config.js';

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
      assert.match(content, /\$99 per repository per month/);
      assert.match(content, /\$499 per repository per month for Enterprise Shield/);
      // Enterprise Shield is not on sale and the Protection Engine add-on is withdrawn (src/commercial-config.js).
      assert.match(content, /Enterprise Shield is not on sale yet\./);
      assert.match(content, /The Protection Engine Add-on is no longer offered separately\./);
      assert.doesNotMatch(content, /\$999/);
      assert.doesNotMatch(content, /\$299/);
      assert.doesNotMatch(content, /\$999 per repository per month/);
      assert.doesNotMatch(content, /\$599 one-time/);
    }
  }
});

test('homepage does not claim public source access when repository access is restricted', async () => {
  const content = await fs.readFile(new URL('../site/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(content, /Public repository/i);
  assert.doesNotMatch(content, /Public product code/i);
  assert.match(content, /Source and history are available to visitors with repository permission/i);
});

test('homepage offers nothing that cannot be bought and lists only what the plans deliver', async () => {
  const content = await fs.readFile(new URL('../site/index.html', import.meta.url), 'utf8');
  assert.notEqual(COMMERCIAL_PLANS['enterprise-shield'].availability, 'available');
  assert.equal(COMMERCIAL_ADDONS['protection-engine'].availability, 'withdrawn');
  for (const plan of ['pro', 'enterprise-shield']) assert.ok(content.includes('$' + new Intl.NumberFormat('en-US').format(COMMERCIAL_PLANS[plan].priceUsd)), plan);
  assert.match(content, /per repository \/ month · not on sale yet/);
  assert.match(content, /Nothing on this page can be bought yet: there is no checkout\./);
  assert.doesNotMatch(content, /enterpriseAddonToggle|Protection Engine Add-on|\$999|\$2,498/);
  assert.doesNotMatch(content, /Get Pro|Get Enterprise|Configure Enterprise|Ready for checkout URL/);
  // Not end to end on an application WITNESS did not write (docs/product-readiness/2026-10-30-commercial-packaging.md, section 3).
  assert.doesNotMatch(content, /Behavioral Causality|Time-Travel|Behavioral Archaeology|Counterfactual|Reachable Invalid-State|Causal Proof/);
});
