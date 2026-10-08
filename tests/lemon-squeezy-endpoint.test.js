import test from 'node:test';
import assert from 'node:assert/strict';

import { parseLemonSqueezyApiBaseUrl } from '../services/billing/lemon-squeezy-endpoint.js';
import { createLemonSqueezyCheckoutProvider } from '../services/billing/lemon-squeezy-checkout.js';
import { createLemonSqueezySubscriptionResolver } from '../services/billing/lemon-squeezy-adapter.js';
import { verifyLemonSqueezyLiveConfiguration } from '../services/billing/lemon-squeezy-live-preflight.js';

const fakeFetch = async () => new Response(JSON.stringify({data:{}}), {
  status: 200,
  headers: {'content-type':'application/vnd.api+json'}
});

test('Lemon endpoint parser accepts only the exact provider origin and expected path', () => {
  assert.equal(
    parseLemonSqueezyApiBaseUrl('https://api.lemonsqueezy.com', {name:'baseUrl'}).origin,
    'https://api.lemonsqueezy.com'
  );
  assert.equal(
    parseLemonSqueezyApiBaseUrl('https://api.lemonsqueezy.com/v1/', {name:'baseUrl',pathPrefix:'/v1'}).pathname,
    '/v1'
  );

  for (const value of [
    'http://api.lemonsqueezy.com',
    'https://api.lemonsqueezy.com.evil.example',
    'https://evil.example/api.lemonsqueezy.com',
    'https://user:pass@api.lemonsqueezy.com',
    'https://api.lemonsqueezy.com:8443',
    'https://api.lemonsqueezy.com/?redirect=https://evil.example'
  ]) {
    assert.throws(
      () => parseLemonSqueezyApiBaseUrl(value, {name:'baseUrl'}),
      /exact HTTPS Lemon Squeezy API URL/
    );
  }
});

test('Lemon subscription resolver refuses a non-provider base URL before any request', () => {
  assert.throws(
    () => createLemonSqueezySubscriptionResolver({
      apiKey: 'credential-never-send-this',
      baseUrl: 'https://attacker.example/v1',
      fetchImpl: fakeFetch
    }),
    (error) => error.code === 'LEMON_API_BASE_URL_INVALID'
  );
});

test('Lemon checkout provider refuses a non-provider base URL before any request', () => {
  assert.throws(
    () => createLemonSqueezyCheckoutProvider({
      apiKey: 'credential-never-send-this',
      storeId: 55,
      variantResolver: async () => 101,
      baseUrl: 'https://attacker.example',
      fetchImpl: fakeFetch
    }),
    (error) => error.code === 'CHECKOUT_BASE_URL_INVALID'
  );
});

test('Lemon live preflight refuses a non-provider HTTPS base URL before any request', async () => {
  await assert.rejects(
    verifyLemonSqueezyLiveConfiguration({
      apiKey: 'credential-never-send-this',
      storeId: 55,
      variantSpecs: [{id:101,priceMinor:49900,isSubscription:true}],
      baseUrl: 'https://attacker.example',
      fetchImpl: fakeFetch
    }),
    (error) => error.code === 'LEMON_PREFLIGHT_BASE_URL_INVALID'
  );
});
