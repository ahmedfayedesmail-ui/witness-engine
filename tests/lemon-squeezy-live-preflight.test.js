import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LEMON_SQUEEZY_LIVE_PREFLIGHT_CONTRACT,
  verifyLemonSqueezyLiveConfiguration
} from '../services/billing/lemon-squeezy-live-preflight.js';

const specs = [
  {id: 101, priceMinor: 49900, isSubscription: true, label: 'Pro'},
  {id: 202, priceMinor: 149900, isSubscription: true, label: 'Enterprise Shield'},
  {id: 303, priceMinor: 99900, isSubscription: false, label: 'Protection Engine'}
];

function fakeFetch(payloads = {}) {
  return async (url) => {
    const parsed = new URL(url);
    const key = parsed.pathname;
    const payload = payloads[key];
    if (!payload) return new Response(JSON.stringify({errors: [{code: 'not_found'}]}), {status: 404});
    return new Response(JSON.stringify(payload), {status: 200, headers: {'content-type': 'application/vnd.api+json'}});
  };
}

function validPayloads() {
  return {
    '/v1/stores/55': {
      data: {type: 'stores', id: '55', attributes: {name: 'WITNESS Engine', currency: 'USD'}}
    },
    '/v1/variants/101': {
      data: {type: 'variants', id: '101', attributes: {price: 49900, is_subscription: true, test_mode: false, status: 'published'}}
    },
    '/v1/variants/202': {
      data: {type: 'variants', id: '202', attributes: {price: 149900, is_subscription: true, test_mode: false, status: 'published'}}
    },
    '/v1/variants/303': {
      data: {type: 'variants', id: '303', attributes: {price: 99900, is_subscription: false, test_mode: false, status: 'published'}}
    }
  };
}

test('live preflight verifies the store and exact published live variants without payment mutation', async () => {
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls += 1;
    assert.equal(options.method, 'GET');
    assert.match(options.headers.Authorization, /^Bearer /);
    return fakeFetch(validPayloads())(url, options);
  };
  const result = await verifyLemonSqueezyLiveConfiguration({
    apiKey: 'secret-not-returned',
    storeId: 55,
    variantSpecs: specs,
    fetchImpl
  });
  assert.equal(result.contract, LEMON_SQUEEZY_LIVE_PREFLIGHT_CONTRACT);
  assert.equal(result.verified, true);
  assert.equal(result.store.id, 55);
  assert.equal(result.store.currency, 'USD');
  assert.deepEqual(result.variants.map((v) => v.id), [101, 202, 303]);
  assert.equal(calls, 4);
  assert.equal(JSON.stringify(result).includes('secret-not-returned'), false);
});

test('wrong store identity fails closed', async () => {
  await assert.rejects(
    verifyLemonSqueezyLiveConfiguration({
      apiKey: 'x',
      storeId: 55,
      variantSpecs: specs,
      fetchImpl: fakeFetch({
        ...validPayloads(),
        '/v1/stores/55': {data: {type: 'stores', id: '999', attributes: {currency: 'USD'}}}
      })
    }),
    (error) => error.code === 'LEMON_PREFLIGHT_STORE_MISMATCH'
  );
});

test('currency mismatch fails closed before variant use', async () => {
  let variantCalls = 0;
  const payloads = validPayloads();
  const baseFetch = fakeFetch({
    ...payloads,
    '/v1/stores/55': {data: {type: 'stores', id: '55', attributes: {currency: 'EUR'}}}
  });
  const fetchImpl = async (url, options) => {
    if (new URL(url).pathname.startsWith('/v1/variants/')) variantCalls += 1;
    return baseFetch(url, options);
  };
  await assert.rejects(
    verifyLemonSqueezyLiveConfiguration({
      apiKey: 'x',
      storeId: 55,
      variantSpecs: specs,
      fetchImpl
    }),
    (error) => error.code === 'LEMON_PREFLIGHT_CURRENCY_MISMATCH'
  );
  assert.equal(variantCalls, 0);
});

test('price, subscription type, test mode and publication state are all enforced', async () => {
  for (const [path, code] of [
    ['/v1/variants/101', 'LEMON_PREFLIGHT_PRICE_MISMATCH'],
    ['/v1/variants/202', 'LEMON_PREFLIGHT_SUBSCRIPTION_MISMATCH'],
    ['/v1/variants/303', 'LEMON_PREFLIGHT_TEST_MODE']
  ]) {
    const payloads = validPayloads();
    if (code === 'LEMON_PREFLIGHT_PRICE_MISMATCH') payloads[path].data.attributes.price = 1;
    if (code === 'LEMON_PREFLIGHT_SUBSCRIPTION_MISMATCH') payloads[path].data.attributes.is_subscription = false;
    if (code === 'LEMON_PREFLIGHT_TEST_MODE') payloads[path].data.attributes.test_mode = true;
    await assert.rejects(
      verifyLemonSqueezyLiveConfiguration({
        apiKey: 'x',
        storeId: 55,
        variantSpecs: specs,
        fetchImpl: fakeFetch(payloads)
      }),
      (error) => error.code === code
    );
  }

  const unpublished = validPayloads();
  unpublished['/v1/variants/202'].data.attributes.status = 'draft';
  await assert.rejects(
    verifyLemonSqueezyLiveConfiguration({
      apiKey: 'x',
      storeId: 55,
      variantSpecs: specs,
      fetchImpl: fakeFetch(unpublished)
    }),
    (error) => error.code === 'LEMON_PREFLIGHT_VARIANT_NOT_PUBLISHED'
  );
});

test('network, malformed response and insecure API base fail closed', async () => {
  await assert.rejects(
    verifyLemonSqueezyLiveConfiguration({
      apiKey: 'x',
      storeId: 55,
      variantSpecs: specs,
      fetchImpl: async () => { throw new Error('offline'); }
    }),
    (error) => error.code === 'LEMON_PREFLIGHT_NETWORK_ERROR'
  );

  await assert.rejects(
    verifyLemonSqueezyLiveConfiguration({
      apiKey: 'x',
      storeId: 55,
      variantSpecs: specs,
      fetchImpl: async () => new Response('not-json', {status: 200})
    }),
    (error) => error.code === 'LEMON_PREFLIGHT_RESPONSE_INVALID'
  );

  await assert.rejects(
    verifyLemonSqueezyLiveConfiguration({
      apiKey: 'x',
      storeId: 55,
      variantSpecs: specs,
      baseUrl: 'http://api.lemonsqueezy.com',
      fetchImpl: fakeFetch(validPayloads())
    }),
    (error) => error.code === 'LEMON_PREFLIGHT_BASE_URL_INSECURE'
  );
});

test('invalid specs and duplicate variant ids fail before provider access', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; throw new Error('must not call'); };

  await assert.rejects(
    verifyLemonSqueezyLiveConfiguration({
      apiKey: 'x',
      storeId: 55,
      variantSpecs: [{id: 1, priceMinor: 100, isSubscription: true}, {id: 1, priceMinor: 200, isSubscription: false}],
      fetchImpl
    }),
    (error) => error.code === 'LEMON_PREFLIGHT_SPEC_INVALID'
  );
  assert.equal(called, false);
});

test('returned preflight evidence contains no provider credential material', async () => {
  const secret = 'very-secret-live-api-key';
  const result = await verifyLemonSqueezyLiveConfiguration({
    apiKey: secret,
    storeId: 55,
    variantSpecs: specs,
    fetchImpl: fakeFetch(validPayloads())
  });
  assert.equal(Object.prototype.hasOwnProperty.call(result, 'apiKey'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result, 'headers'), false);
  assert.equal(JSON.stringify(result).includes(secret), false);
});
