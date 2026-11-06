import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';
import { COMMERCIAL_PLANS } from '@/lib/witness/commercial-config.js';
import { LIVE_BILLING_MODE, REHEARSAL_BILLING_MODE, assertAuthorityKeyForBillingMode } from './live-activation-gate.js';

export const LEMON_SQUEEZY_CHECKOUT_CONTRACT = 'witness-lemonsqueezy-checkout.v1';
export const DEFAULT_CHECKOUT_TTL_HOURS = 72;
const MAX_CHECKOUT_TTL_HOURS = 24 * 30;
const CUSTOM_KEY = /^witness_[a-z_]{1,48}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function positiveIdText(value, name) {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^\d+$/.test(text.trim()) || !Number.isSafeInteger(Number(text)) || Number(text) <= 0) {
    fail('LEMON_CHECKOUT_CONFIG_INVALID', name + ' must be a positive integer.');
  }
  return text.trim();
}

function parseCheckout(payload, testMode) {
  const data = payload?.data;
  const attributes = data?.attributes;
  if (!data || data.type !== 'checkouts' || !['string', 'number'].includes(typeof data.id) || !attributes || typeof attributes !== 'object') {
    fail('LEMON_CHECKOUT_RESPONSE_INVALID', 'Lemon Squeezy returned an unexpected checkout resource.');
  }
  let url = null;
  try {
    url = new URL(attributes.url);
  } catch {
    url = null;
  }
  if (!url || url.protocol !== 'https:') {
    fail('LEMON_CHECKOUT_RESPONSE_INVALID', 'Lemon Squeezy returned a checkout URL that is not HTTPS.');
  }
  if (attributes.test_mode !== testMode) {
    fail('LEMON_CHECKOUT_MODE_MISMATCH', testMode
      ? 'Lemon Squeezy created a live checkout where a test checkout was requested.'
      : 'Lemon Squeezy created a test checkout where a live checkout was requested.');
  }
  return Object.freeze({
    checkoutId: String(data.id),
    url: attributes.url,
    expiresAt: typeof attributes.expires_at === 'string' ? attributes.expires_at : null,
    testMode
  });
}

// Creates Lemon Squeezy checkouts through the API (POST /v1/checkouts). The WITNESS checkout data is set here, by the
// server, in checkout_data.custom, rather than as custom parameters on a checkout URL, which the buyer can change.
// The checkout offers only the variant of the plan, and expires.
export function createLemonSqueezyCheckoutClient({
  apiKey,
  storeId,
  variants,
  testMode = false,
  ttlHours = DEFAULT_CHECKOUT_TTL_HOURS,
  baseUrl = 'https://api.lemonsqueezy.com/v1',
  fetchImpl = globalThis.fetch,
  clock = () => new Date(),
  timeoutMs = 8000
} = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    fail('LEMON_API_KEY_REQUIRED', 'A Lemon Squeezy API key is required to create checkouts.');
  }
  const store = positiveIdText(storeId, 'storeId');
  if (!variants || typeof variants !== 'object' || Array.isArray(variants) || !Object.keys(variants).length) {
    fail('LEMON_CHECKOUT_CONFIG_INVALID', 'At least one plan variant is required to create checkouts.');
  }
  const planVariants = Object.freeze(Object.fromEntries(
    Object.entries(variants).map(([plan, id]) => [plan, positiveIdText(id, 'The variant of ' + plan)])
  ));
  if (typeof testMode !== 'boolean') fail('LEMON_CHECKOUT_CONFIG_INVALID', 'testMode must be true or false.');
  if (!Number.isSafeInteger(ttlHours) || ttlHours < 1 || ttlHours > MAX_CHECKOUT_TTL_HOURS) {
    fail('LEMON_CHECKOUT_CONFIG_INVALID', 'ttlHours must be between 1 and ' + MAX_CHECKOUT_TTL_HOURS + '.');
  }
  if (typeof fetchImpl !== 'function') {
    fail('LEMON_FETCH_UNAVAILABLE', 'A fetch implementation is required to create Lemon Squeezy checkouts.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) {
    fail('LEMON_FETCH_TIMEOUT_INVALID', 'The checkout request timeout must be between 1000 and 30000 milliseconds.');
  }
  let base = null;
  try {
    base = new URL(baseUrl);
  } catch {
    base = null;
  }
  if (!base || base.protocol !== 'https:') {
    fail('LEMON_CHECKOUT_CONFIG_INVALID', 'The Lemon Squeezy API must be reached over HTTPS.');
  }
  const endpoint = base.href.replace(/\/$/, '') + '/checkouts';

  async function createCheckout({plan, email, custom} = {}) {
    if (typeof plan !== 'string' || !Object.hasOwn(planVariants, plan)) {
      fail('LEMON_CHECKOUT_PLAN_UNAVAILABLE', 'No Lemon Squeezy variant is configured for this plan.', {plan: String(plan)});
    }
    if (typeof email !== 'string' || email.length > 320 || !EMAIL.test(email)) {
      fail('LEMON_CHECKOUT_INPUT_INVALID', 'A valid buyer email is required.');
    }
    if (!custom || typeof custom !== 'object' || Array.isArray(custom) || !Object.keys(custom).length) {
      fail('LEMON_CHECKOUT_INPUT_INVALID', 'The WITNESS checkout data is required.');
    }
    for (const [key, value] of Object.entries(custom)) {
      if (!CUSTOM_KEY.test(key) || typeof value !== 'string' || !value || value.length > 512) {
        fail('LEMON_CHECKOUT_INPUT_INVALID', 'Checkout data may hold only WITNESS string fields.', {key});
      }
    }
    const now = clock();
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      fail('LEMON_CLOCK_INVALID', 'The checkout clock must return a valid Date.');
    }
    const variantId = planVariants[plan];
    const body = {
      data: {
        type: 'checkouts',
        attributes: {
          checkout_data: {email, custom: {...custom}},
          product_options: {enabled_variants: [Number(variantId)]},
          expires_at: new Date(now.getTime() + ttlHours * 3_600_000).toISOString(),
          test_mode: testMode
        },
        relationships: {
          store: {data: {type: 'stores', id: store}},
          variant: {data: {type: 'variants', id: variantId}}
        }
      }
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Accept': 'application/vnd.api+json',
            'Content-Type': 'application/vnd.api+json',
            'Authorization': 'Bearer ' + apiKey.trim()
          },
          body: JSON.stringify(body),
          signal: controller.signal
        });
      } catch (error) {
        fail('LEMON_CHECKOUT_REQUEST_FAILED', 'The Lemon Squeezy checkout request failed.', {
          reason: error?.name === 'AbortError' ? 'timeout' : 'network'
        });
      }
      if (!response || response.ok !== true) {
        fail('LEMON_CHECKOUT_REJECTED', 'Lemon Squeezy did not create the checkout.', {status: response?.status ?? null});
      }
      let payload;
      try {
        payload = await response.json();
      } catch {
        fail('LEMON_CHECKOUT_RESPONSE_INVALID', 'Lemon Squeezy returned an unreadable checkout response.');
      }
      return parseCheckout(payload, testMode);
    } finally {
      clearTimeout(timer);
    }
  }

  return Object.freeze({
    contract: LEMON_SQUEEZY_CHECKOUT_CONTRACT,
    plans: Object.freeze(Object.keys(planVariants)),
    testMode,
    ttlHours,
    createCheckout
  });
}

const PLAN_VARIANT_ENV = Object.freeze({
  pro: 'WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID',
  'enterprise-shield': 'WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID'
});

// The owner console creates checkouts when the API key, the store and the variant of a plan on sale are set. Only
// plans on sale are offered (commercial-config availability); today that is Pro. Returns null when not configured.
// The mode comes from WITNESS_BILLING_MODE, never from a caller: rehearsal creates Lemon Squeezy test-mode links, anything
// else live ones. The Authority key must match it, so a test checkout never prepares an activation for a production key.
export function createLemonSqueezyCheckoutClientFromEnv({env = process.env, testMode: _ignored, ...options} = {}) {
  const testMode = env.WITNESS_BILLING_MODE === REHEARSAL_BILLING_MODE;
  const apiKey = env.WITNESS_LEMONSQUEEZY_API_KEY;
  const storeId = env.WITNESS_LEMONSQUEEZY_STORE_ID;
  const variants = {};
  for (const [plan, name] of Object.entries(PLAN_VARIANT_ENV)) {
    const value = env[name];
    if (COMMERCIAL_PLANS[plan]?.availability === 'available' && typeof value === 'string' && value.trim()) variants[plan] = value.trim();
  }
  if (typeof apiKey !== 'string' || !apiKey.trim() || typeof storeId !== 'string' || !storeId.trim() || !Object.keys(variants).length) {
    return null;
  }
  // Checked only when links can be created: a console without checkout settings is unaffected.
  if (typeof env.WITNESS_AUTHORITY_KEY_ID === 'string' && env.WITNESS_AUTHORITY_KEY_ID.trim()) {
    assertAuthorityKeyForBillingMode(env.WITNESS_AUTHORITY_KEY_ID.trim(), testMode ? REHEARSAL_BILLING_MODE : LIVE_BILLING_MODE);
  }
  return createLemonSqueezyCheckoutClient({apiKey, storeId, variants, ...options, testMode});
}
