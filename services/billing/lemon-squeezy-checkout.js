import { LicenseAuthorityError } from '../../src/license-authority.js';
import { parseLemonSqueezyApiBaseUrl } from './lemon-squeezy-endpoint.js';

export const LEMON_SQUEEZY_CHECKOUT_CONTRACT = 'witness-lemonsqueezy-checkout.v1';
const DEFAULT_BASE_URL = 'https://api.lemonsqueezy.com';
const DEFAULT_TIMEOUT_MS = 8000;

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertString(value, name, max = 2048) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('CHECKOUT_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function assertInteger(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail('CHECKOUT_INPUT_INVALID', name + ' must be a positive integer.');
  }
  return value;
}

function assertEmail(value) {
  const email = assertString(value, 'customerEmail', 320).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    fail('CHECKOUT_EMAIL_INVALID', 'customerEmail is not a valid email address.');
  }
  return email;
}

function assertHttpsUrl(value, name) {
  let parsed;
  try {
    parsed = new URL(assertString(value, name));
  } catch {
    fail('CHECKOUT_URL_INVALID', name + ' must be a valid URL.');
  }
  if (parsed.protocol !== 'https:') {
    fail('CHECKOUT_URL_INSECURE', name + ' must use HTTPS.');
  }
  return parsed.toString();
}

function assertPlainObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('CHECKOUT_INPUT_INVALID', name + ' must be an object.');
  }
  return value;
}

function normalizeCustomData(value) {
  const source = assertPlainObject(value, 'checkoutMetadata');
  const allowed = [
    'witness_activation_id',
    'witness_license_id',
    'witness_customer_id',
    'witness_repository',
    'witness_plan',
    'witness_addon_ids'
  ];
  const custom = {};
  for (const key of allowed) {
    if (source[key] !== undefined) {
      const raw = source[key];
      if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') {
        fail('CHECKOUT_CUSTOM_DATA_INVALID', key + ' must be a primitive value.');
      }
      custom[key] = raw;
    }
  }
  for (const requiredKey of [
    'witness_activation_id',
    'witness_license_id',
    'witness_customer_id',
    'witness_repository',
    'witness_plan'
  ]) {
    if (typeof custom[requiredKey] !== 'string') {
      fail('CHECKOUT_CUSTOM_DATA_MISSING', requiredKey + ' is required.');
    }
  }
  return Object.freeze(custom);
}

export function createLemonSqueezyCheckoutProvider({
  apiKey,
  storeId,
  variantResolver,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const secret = assertString(apiKey, 'LEMON_SQUEEZY_API_KEY', 4096);
  const store = assertInteger(Number(storeId), 'storeId');
  if (typeof variantResolver !== 'function') {
    fail('CHECKOUT_VARIANT_RESOLVER_REQUIRED', 'A variant resolver is required.');
  }
  if (typeof fetchImpl !== 'function') {
    fail('CHECKOUT_FETCH_UNAVAILABLE', 'A fetch implementation is required.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) {
    fail('CHECKOUT_TIMEOUT_INVALID', 'Checkout request timeout must be between 1000 and 30000 milliseconds.');
  }

  let parsedBase;
  try {
    parsedBase = parseLemonSqueezyApiBaseUrl(baseUrl, {name:'baseUrl'});
  } catch (error) {
    fail('CHECKOUT_BASE_URL_INVALID', String(error?.message || error));
  }
  const endpoint = parsedBase.toString().replace(/\/$/, '') + '/v1/checkouts';

  return Object.freeze({
    contract: LEMON_SQUEEZY_CHECKOUT_CONTRACT,

    async create({
      activation,
      customerEmail,
      customerName = null,
      redirectUrl = null,
      receiptButtonText = null
    } = {}) {
      const source = assertPlainObject(activation, 'activation');
      const activationId = assertString(source.activationId, 'activation.activationId', 128);
      const licenseId = assertString(source.licenseId, 'activation.licenseId', 256);
      const customerId = assertString(source.customerId, 'activation.customerId', 256);
      const plan = assertString(source.plan, 'activation.plan', 128);
      const repoUrl = assertString(source.repoUrl, 'activation.repoUrl', 512);
      const email = assertEmail(customerEmail);
      const custom = normalizeCustomData(source.checkoutMetadata);

      if (custom.witness_activation_id !== activationId) {
        fail('CHECKOUT_ACTIVATION_MISMATCH', 'Checkout metadata activation id does not match the activation.');
      }
      if (custom.witness_license_id !== licenseId) {
        fail('CHECKOUT_LICENSE_MISMATCH', 'Checkout metadata license id does not match the activation.');
      }
      if (custom.witness_customer_id !== customerId) {
        fail('CHECKOUT_CUSTOMER_MISMATCH', 'Checkout metadata customer id does not match the activation.');
      }
      if (custom.witness_plan !== plan) {
        fail('CHECKOUT_PLAN_MISMATCH', 'Checkout metadata plan does not match the activation.');
      }
      if (custom.witness_repository !== repoUrl) {
        fail('CHECKOUT_REPOSITORY_MISMATCH', 'Checkout metadata repository does not match the activation.');
      }

      const variantId = assertInteger(
        Number(await variantResolver({
          provider: 'lemon-squeezy',
          plan,
          addOnIds: Array.isArray(source.addOnIds) ? source.addOnIds : []
        })),
        'variantId'
      );

      const checkoutData = {email, custom};
      if (customerName !== null && customerName !== undefined) {
        checkoutData.name = assertString(customerName, 'customerName', 320);
      }

      const productOptions = {};
      if (redirectUrl !== null && redirectUrl !== undefined) {
        productOptions.redirect_url = assertHttpsUrl(redirectUrl, 'redirectUrl');
      }
      if (receiptButtonText !== null && receiptButtonText !== undefined) {
        productOptions.receipt_button_text = assertString(receiptButtonText, 'receiptButtonText', 160);
      }

      const payload = {
        data: {
          type: 'checkouts',
          attributes: {
            checkout_data: checkoutData,
            ...(Object.keys(productOptions).length ? {product_options: productOptions} : {})
          },
          relationships: {
            store: {data: {type: 'stores', id: String(store)}},
            variant: {data: {type: 'variants', id: String(variantId)}}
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
              Accept: 'application/vnd.api+json',
              'Content-Type': 'application/vnd.api+json',
              Authorization: 'Bearer ' + secret
            },
            body: JSON.stringify(payload),
            signal: controller.signal
          });
        } catch (error) {
          fail('CHECKOUT_PROVIDER_NETWORK_ERROR', 'Lemon Squeezy checkout creation request failed.', {
            reason: error?.name === 'AbortError' ? 'timeout' : 'network'
          });
        }

        let body = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }

        if (!response.ok) {
          fail('CHECKOUT_PROVIDER_REJECTED', 'Lemon Squeezy rejected checkout creation.', {
            status: response.status,
            providerCode: typeof body?.errors?.[0]?.code === 'string' ? body.errors[0].code : null
          });
        }

        const data = body?.data;
        const checkoutId = data?.id === undefined || data?.id === null ? null : String(data.id);
        const checkoutUrl = data?.attributes?.url;
        if (!checkoutId || typeof checkoutUrl !== 'string' || !checkoutUrl.trim()) {
          fail('CHECKOUT_PROVIDER_RESPONSE_INVALID', 'Lemon Squeezy returned no usable checkout id and URL.');
        }

        return Object.freeze({
          status: 'created',
          checkoutId,
          checkoutUrl: assertHttpsUrl(checkoutUrl, 'checkoutUrl'),
          activationId,
          licenseId,
          customerId,
          plan,
          variantId,
          storeId: store
        });
      } finally {
        clearTimeout(timer);
      }
    }
  });
}
