import { validateBillingEvent } from './contracts.js';

export const BILLING_ADAPTER_CONTRACT = 'witness-billing-adapter.v1';
export const BILLING_EVENT_VERIFIER_CONTRACT = 'witness-billing-event-verifier.v1';

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertFunction(value, name) {
  if (typeof value !== 'function') {
    throw new Error('BILLING_ADAPTER_INVALID: ' + name + ' must be a function.');
  }
}

function assertNoSecretMaterial(value, label) {
  for (const forbidden of ['secret', 'apiKey', 'privateKey', 'signingSecret', 'credentials', 'password']) {
    if (Object.prototype.hasOwnProperty.call(value, forbidden)) {
      throw new Error('BILLING_ADAPTER_SECRET_EXPOSURE: ' + label + ' must not expose provider secret material to the billing boundary.');
    }
  }
}

export function assertBillingVerifierBoundary(verifier) {
  if (!isObject(verifier)) {
    throw new Error('BILLING_VERIFIER_INVALID: verifier must be an object.');
  }
  assertFunction(verifier.verify, 'verify');
  assertNoSecretMaterial(verifier, 'billing verifier');
  return verifier;
}

export function assertBillingAdapterBoundary(adapter) {
  if (!isObject(adapter)) {
    throw new Error('BILLING_ADAPTER_INVALID: adapter must be an object.');
  }
  if (typeof adapter.provider !== 'string' || !adapter.provider.trim() || adapter.provider.length > 64) {
    throw new Error('BILLING_ADAPTER_INVALID: provider must be a bounded string.');
  }
  assertFunction(adapter.verifyEvent, 'verifyEvent');
  assertFunction(adapter.normalizeEvent, 'normalizeEvent');
  assertNoSecretMaterial(adapter, 'billing adapter');
  return adapter;
}

export async function verifyAndNormalizeBillingEvent(adapter, {
  rawBody,
  headers = {},
  receivedAt = new Date().toISOString()
} = {}) {
  assertBillingAdapterBoundary(adapter);

  const verification = await adapter.verifyEvent({rawBody, headers});
  if (!isObject(verification) || verification.verified !== true) {
    const error = new Error('BILLING_EVENT_VERIFICATION_FAILED: provider event signature/authentication was not verified.');
    error.code = 'BILLING_EVENT_VERIFICATION_FAILED';
    throw error;
  }

  const event = await adapter.normalizeEvent({
    rawBody,
    headers,
    verification,
    receivedAt
  });

  const checked = validateBillingEvent({
    ...event,
    provider: adapter.provider,
    receivedAt,
    verification: {
      verified: true,
      method: verification.method || 'provider-verifier',
      keyId: verification.keyId || null
    }
  });

  return Object.freeze({
    event: checked,
    verification: checked.verification
  });
}
