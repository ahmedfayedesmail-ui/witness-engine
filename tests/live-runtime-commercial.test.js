import test from 'node:test';
import assert from 'node:assert/strict';

import {resolveLiveLemonVariant} from '../services/billing/live-runtime.js';

const env = {
  WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID: '202',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID: '303'
};

test('live Lemon variant resolver maps Pro to the Pro SKU', () => {
  assert.equal(resolveLiveLemonVariant({env, plan:'pro'}), '101');
});

test('live Lemon variant resolver maps Enterprise to the Enterprise SKU', () => {
  assert.equal(resolveLiveLemonVariant({env, plan:'enterprise-shield'}), '202');
});

test('live Lemon variant resolver maps Enterprise + Protection Engine to the add-on SKU', () => {
  assert.equal(
    resolveLiveLemonVariant({env, plan:'enterprise-shield', addOnIds:['protection-engine']}),
    '303'
  );
});

test('live Lemon variant resolver fails closed for unsupported plans', () => {
  assert.throws(
    () => resolveLiveLemonVariant({env, plan:'free'}),
    /Unsupported paid WITNESS plan/
  );
});
