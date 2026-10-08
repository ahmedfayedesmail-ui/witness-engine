import { LicenseAuthorityError } from '../../src/license-authority.js';
import { parseLemonSqueezyApiBaseUrl } from './lemon-squeezy-endpoint.js';

export const LEMON_SQUEEZY_LIVE_PREFLIGHT_CONTRACT = 'witness-lemonsqueezy-live-preflight.v1';
const DEFAULT_BASE_URL = 'https://api.lemonsqueezy.com';
const DEFAULT_TIMEOUT_MS = 8000;

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertString(value, name, max = 4096) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('LEMON_PREFLIGHT_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function assertPositiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail('LEMON_PREFLIGHT_INPUT_INVALID', name + ' must be a positive integer.');
  }
  return value;
}

function assertSpec(spec, index) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    fail('LEMON_PREFLIGHT_SPEC_INVALID', 'Variant specification #' + index + ' must be an object.');
  }
  const id = assertPositiveInteger(Number(spec.id), 'variantSpecs[' + index + '].id');
  const priceMinor = assertPositiveInteger(Number(spec.priceMinor), 'variantSpecs[' + index + '].priceMinor');
  if (typeof spec.isSubscription !== 'boolean') {
    fail('LEMON_PREFLIGHT_SPEC_INVALID', 'variantSpecs[' + index + '].isSubscription must be boolean.');
  }
  return Object.freeze({id, priceMinor, isSubscription: spec.isSubscription, label: spec.label ? String(spec.label) : null});
}

async function fetchJson(fetchImpl, url, headers, timeoutMs, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(url, {method: 'GET', headers, redirect: 'error', signal: controller.signal});
    } catch (error) {
      fail('LEMON_PREFLIGHT_NETWORK_ERROR', 'Lemon Squeezy ' + label + ' request failed.', {
        reason: error?.name === 'AbortError' ? 'timeout' : 'network'
      });
    }

    let body = null;
    try {
      body = await response.json();
    } catch {
      fail('LEMON_PREFLIGHT_RESPONSE_INVALID', 'Lemon Squeezy ' + label + ' response was not valid JSON.');
    }

    if (!response.ok) {
      fail('LEMON_PREFLIGHT_PROVIDER_REJECTED', 'Lemon Squeezy rejected the ' + label + ' preflight request.', {
        status: response.status,
        providerCode: typeof body?.errors?.[0]?.code === 'string' ? body.errors[0].code : null
      });
    }

    return body;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyLemonSqueezyLiveConfiguration({
  apiKey,
  storeId,
  variantSpecs,
  expectedCurrency = 'USD',
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const secret = assertString(apiKey, 'apiKey');
  const store = assertPositiveInteger(Number(storeId), 'storeId');
  if (!Array.isArray(variantSpecs) || !variantSpecs.length) {
    fail('LEMON_PREFLIGHT_SPEC_INVALID', 'At least one live variant specification is required.');
  }
  const specs = variantSpecs.map(assertSpec);
  const ids = new Set(specs.map((spec) => spec.id));
  if (ids.size !== specs.length) {
    fail('LEMON_PREFLIGHT_SPEC_INVALID', 'Variant specifications must have unique ids.');
  }
  const currency = assertString(expectedCurrency, 'expectedCurrency', 16).toUpperCase();
  if (typeof fetchImpl !== 'function') {
    fail('LEMON_PREFLIGHT_FETCH_UNAVAILABLE', 'A fetch implementation is required.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) {
    fail('LEMON_PREFLIGHT_TIMEOUT_INVALID', 'Preflight request timeout must be between 1000 and 30000 milliseconds.');
  }

  let base;
  try {
    base = parseLemonSqueezyApiBaseUrl(baseUrl, {name:'baseUrl'});
  } catch (error) {
    fail('LEMON_PREFLIGHT_BASE_URL_INVALID', String(error?.message || error));
  }
  const headers = Object.freeze({
    Accept: 'application/vnd.api+json',
    'Content-Type': 'application/vnd.api+json',
    Authorization: 'Bearer ' + secret
  });

  const storeBody = await fetchJson(
    fetchImpl,
    base.toString().replace(/\/$/, '') + '/v1/stores/' + store,
    headers,
    timeoutMs,
    'store'
  );
  const storeData = storeBody?.data;
  if (!storeData || storeData.type !== 'stores' || String(storeData.id) !== String(store)) {
    fail('LEMON_PREFLIGHT_STORE_MISMATCH', 'Lemon Squeezy returned the wrong store identity.');
  }
  const storeCurrency = String(storeData?.attributes?.currency || '').toUpperCase();
  if (storeCurrency !== currency) {
    fail('LEMON_PREFLIGHT_CURRENCY_MISMATCH', 'Lemon Squeezy store currency does not match WITNESS commercial currency.', {
      expectedCurrency: currency,
      receivedCurrency: storeCurrency || null
    });
  }

  const variants = [];
  for (const spec of specs) {
    const body = await fetchJson(
      fetchImpl,
      base.toString().replace(/\/$/, '') + '/v1/variants/' + spec.id,
      headers,
      timeoutMs,
      'variant ' + spec.id
    );
    const data = body?.data;
    if (!data || data.type !== 'variants' || String(data.id) !== String(spec.id)) {
      fail('LEMON_PREFLIGHT_VARIANT_MISMATCH', 'Lemon Squeezy returned the wrong variant identity.', {variantId: spec.id});
    }
    const attributes = data.attributes || {};
    const receivedPrice = Number(attributes.price);
    if (!Number.isSafeInteger(receivedPrice) || receivedPrice !== spec.priceMinor) {
      fail('LEMON_PREFLIGHT_PRICE_MISMATCH', 'Lemon Squeezy variant price does not match the WITNESS commercial contract.', {
        variantId: spec.id,
        expectedPriceMinor: spec.priceMinor,
        receivedPrice: Number.isSafeInteger(receivedPrice) ? receivedPrice : null
      });
    }
    if (attributes.is_subscription !== spec.isSubscription) {
      fail('LEMON_PREFLIGHT_SUBSCRIPTION_MISMATCH', 'Lemon Squeezy variant billing type does not match the WITNESS commercial contract.', {
        variantId: spec.id,
        expectedSubscription: spec.isSubscription,
        receivedSubscription: Boolean(attributes.is_subscription)
      });
    }
    if (attributes.test_mode !== false) {
      fail('LEMON_PREFLIGHT_TEST_MODE', 'The configured live variant is still marked as test mode.', {variantId: spec.id});
    }
    if (String(attributes.status || '').toLowerCase() !== 'published') {
      fail('LEMON_PREFLIGHT_VARIANT_NOT_PUBLISHED', 'The configured live variant is not published.', {
        variantId: spec.id,
        status: attributes.status || null
      });
    }
    variants.push(Object.freeze({
      id: spec.id,
      label: spec.label,
      priceMinor: receivedPrice,
      isSubscription: attributes.is_subscription,
      status: attributes.status,
      testMode: attributes.test_mode
    }));
  }

  return Object.freeze({
    contract: LEMON_SQUEEZY_LIVE_PREFLIGHT_CONTRACT,
    verified: true,
    store: Object.freeze({
      id: store,
      name: typeof storeData?.attributes?.name === 'string' ? storeData.attributes.name : null,
      currency: storeCurrency
    }),
    variants: Object.freeze(variants)
  });
}
