import crypto from 'node:crypto';
import { COMMERCIAL_ADDONS, COMMERCIAL_PLANS } from '../../src/commercial-config.js';
import { normalizeRepositoryUrl } from '../../src/license.js';
import { LicenseAuthorityError } from '../../src/license-authority.js';

export const PUBLIC_CHECKOUT_CONTRACT = 'witness-public-checkout.v1';

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

export function assertBoundedString(value, name, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('PUBLIC_CHECKOUT_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

export function assertCustomerEmail(value) {
  const email = assertBoundedString(value, 'customerEmail', 320).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    fail('PUBLIC_CHECKOUT_EMAIL_INVALID', 'customerEmail is not valid.');
  }
  return email;
}

export function assertPaidPlan(value) {
  const plan = assertBoundedString(value, 'plan', 128);
  if (!COMMERCIAL_PLANS[plan] || plan === 'free') {
    fail('PUBLIC_CHECKOUT_PLAN_INVALID', 'Only paid WITNESS plans can start public checkout.');
  }
  return plan;
}

export function normalizePublicRepository(value) {
  try {
    return normalizeRepositoryUrl(assertBoundedString(value, 'repoUrl', 512));
  } catch {
    fail('PUBLIC_CHECKOUT_REPOSITORY_INVALID', 'repoUrl must be an exact GitHub repository URL.');
  }
}

export function normalizePublicAddOns(value, plan) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 4) {
    fail('PUBLIC_CHECKOUT_ADDONS_INVALID', 'addOnIds must be a bounded array.');
  }
  const ids = [...new Set(value.map((id) => assertBoundedString(id, 'addOnId', 128)))].sort();
  for (const id of ids) {
    const addon = COMMERCIAL_ADDONS[id];
    if (!addon || !addon.requiresPlans.includes(plan)) {
      fail('PUBLIC_CHECKOUT_ADDON_INVALID', 'Requested add-on is not available for the selected plan.', {id, plan});
    }
  }
  if (ids.includes('protection-engine') && ids.length !== 1) {
    fail('PUBLIC_CHECKOUT_ADDONS_INVALID', 'Protection Engine must be the only add-on in this checkout.');
  }
  return ids;
}

function secretKey(secret, name) {
  const value = assertBoundedString(secret, name, 4096);
  if (Buffer.byteLength(value, 'utf8') < 32) {
    fail('PUBLIC_CHECKOUT_SECRET_WEAK', name + ' must be at least 32 UTF-8 bytes.');
  }
  return value;
}

function deriveOpaqueId(secret, prefix, value) {
  const digest = crypto.createHmac('sha256', secretKey(secret, 'checkoutChallengeSecret'))
    .update(value, 'utf8')
    .digest('hex')
    .slice(0, 48);
  return prefix + digest;
}

export function deriveCustomerId({secret, customerEmail, repoUrl}) {
  const email = assertCustomerEmail(customerEmail);
  const repo = normalizePublicRepository(repoUrl);
  return deriveOpaqueId(secret, 'cus_', email + '\u0000' + repo);
}

export function deriveActivationId({secret, idempotencyKey, customerEmail, repoUrl, plan, addOnIds = []}) {
  const key = assertBoundedString(idempotencyKey, 'idempotencyKey', 200);
  const email = assertCustomerEmail(customerEmail);
  const repo = normalizePublicRepository(repoUrl);
  const normalizedPlan = assertPaidPlan(plan);
  const addons = normalizePublicAddOns(addOnIds, normalizedPlan);
  return deriveOpaqueId(
    secret,
    'act_',
    key + '\u0000' + email + '\u0000' + repo + '\u0000' + normalizedPlan + '\u0000' + JSON.stringify(addons)
  );
}

export function assertAllowedBrowserRequest(req, publicSiteUrl) {
  const expected = new URL(publicSiteUrl).origin;
  const origin = req?.headers?.origin;
  if (origin && origin !== expected) {
    fail('PUBLIC_CHECKOUT_ORIGIN_DENIED', 'Browser origin is not allowed for this WITNESS checkout endpoint.');
  }

  const fetchSite = req?.headers?.['sec-fetch-site'];
  if (fetchSite && ['cross-site', 'none'].includes(String(fetchSite).toLowerCase())) {
    fail('PUBLIC_CHECKOUT_ORIGIN_DENIED', 'Cross-site browser requests are not allowed for WITNESS checkout.');
  }

  return true;
}

export function buildFixedCheckoutRedirect(publicSiteUrl) {
  let site;
  try {
    site = new URL(assertBoundedString(publicSiteUrl, 'publicSiteUrl', 512));
  } catch {
    fail('PUBLIC_CHECKOUT_SITE_URL_INVALID', 'publicSiteUrl is invalid.');
  }
  if (site.protocol !== 'https:' || site.search || site.hash) {
    fail('PUBLIC_CHECKOUT_SITE_URL_INVALID', 'publicSiteUrl must be a clean HTTPS origin URL.');
  }
  return site.origin + '/checkout/complete';
}

export function checkoutResponseSummary(result) {
  if (!result?.checkout?.checkoutUrl || !result.checkout.checkoutId) {
    fail('PUBLIC_CHECKOUT_RESULT_INVALID', 'Checkout service returned an invalid provider checkout.');
  }
  return Object.freeze({
    schema: PUBLIC_CHECKOUT_CONTRACT,
    status: result.status,
    checkoutId: result.checkout.checkoutId,
    checkoutUrl: result.checkout.checkoutUrl,
    activationId: result.activation?.activationId,
    plan: result.activation?.plan,
    repository: result.activation?.repoUrl
  });
}
