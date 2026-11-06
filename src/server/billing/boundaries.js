import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';

export const BILLING_IDEMPOTENCY_CONTRACT = 'witness-billing-idempotency.v1';

function isFunction(value, name) {
  if (typeof value !== 'function') {
    throw new LicenseAuthorityError('BILLING_DEPENDENCY_INVALID', 'Billing dependency method "' + name + '" must be a function.');
  }
}

export function assertBillingIdempotencyBoundary(store) {
  if (!store || typeof store !== 'object') {
    throw new LicenseAuthorityError('BILLING_IDEMPOTENCY_STORE_INVALID', 'Billing idempotency persistence must be an object.');
  }
  for (const method of ['get', 'put', 'transaction']) isFunction(store[method], method);
  return store;
}
