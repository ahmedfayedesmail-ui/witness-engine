import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { COMMERCIAL_PLANS, COMMERCIAL_ADDONS } from './commercial-config.js';
import { WitnessLicenseError, normalizeRepositoryUrl } from './license.js';
import { LicenseAuthorityError } from './license-authority.js';
import { verifyOwnerAuthorization } from './owner-authorization.js';
import { PRODUCTION_LICENSE_PUBLIC_KEYS, isUnlicensedDevMode } from './trust-roots.js';
import { LOOPBACK_BIND_HOSTS, loopbackHosts, requestGuard } from './loopback-guard.js';
import { issueManualOverride } from '../services/license-authority/manual-override.js';
import { loadLiveBillingConfig } from '../services/billing/live-activation-gate.js';

// The owner console: a loopback-only page for whoever runs the WITNESS Authority. It needs no
// customer license. Every request carries a signed one-time Owner grant, verified here on the
// server, so hiding a button is never the control. It shows licenses, activations, the Authority
// audit trail and health checks; it returns no key, nonce, lease or provider secret, and the only
// signed license it returns is one it has just issued.
export const OWNER_CONSOLE_SCHEMA = 'witness-owner-console.v1';
export const OWNER_CONSOLE_LOG_SCHEMA = 'witness-owner-console-log.v1';
export const OWNER_READ_SCOPE = 'owner:read';
export const OWNER_CHECKOUT_SCOPE = 'checkout:create';
export const OWNER_DELIVER_SCOPE = 'license:deliver';
const ISSUE_SCOPES = Object.freeze(['license:issue', 'manual-override']);
const MAX_BODY_BYTES = 64 * 1024;
const LIST_LIMITS = Object.freeze({licenses: 100, audit: 100, activations: 100, consoleLog: 50});

function text(value, max = 256) {
  return typeof value === 'string' ? value.slice(0, max) : null;
}

function scalar(value) {
  if (typeof value === 'string') return value.slice(0, 256);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return null;
}

function idList(value) {
  return Array.isArray(value) ? value.map((id) => text(id)).filter(Boolean) : [];
}

// Audit metadata the console shows. Anything else (a nonce, an event hash) stays on the server.
const AUDIT_METADATA_KEYS = Object.freeze([
  'grantId', 'subject', 'kid', 'generation', 'artifactSchema', 'billingStatus', 'issuance',
  'ownerSubject', 'ownerGrantId', 'plan', 'billingProvider', 'billingEventId', 'activationId', 'reason'
]);

export function licenseView(record) {
  return {
    licenseId: text(record?.licenseId),
    customerId: text(record?.customerId),
    plan: text(record?.plan),
    repoUrl: text(record?.repoUrl, 512),
    addOnIds: idList(record?.addOnIds),
    state: text(record?.state),
    generation: Number.isSafeInteger(record?.leaseGeneration) ? record.leaseGeneration : null,
    createdAt: text(record?.createdAt),
    updatedAt: text(record?.updatedAt)
  };
}

export function auditView(entry) {
  const source = entry?.metadata && typeof entry.metadata === 'object' ? entry.metadata : {};
  const metadata = {};
  for (const key of AUDIT_METADATA_KEYS) {
    const value = Object.hasOwn(source, key) ? scalar(source[key]) : null;
    if (value !== null) metadata[key] = value;
  }
  return {
    licenseId: text(entry?.licenseId),
    event: text(entry?.event),
    previousState: text(entry?.previousState),
    state: text(entry?.state),
    changedAt: text(entry?.changedAt),
    metadata
  };
}

// Provider error text can quote what it was sent; long opaque tokens are cut from it.
function redactTokens(value) {
  return typeof value === 'string' ? value.replace(/[A-Za-z0-9_\-+/=]{24,}/g, '[redacted]').slice(0, 200) : null;
}

// How much was refunded and when; never the event content.
function refundView(refunds) {
  const entries = Array.isArray(refunds) ? refunds.filter((entry) => entry && typeof entry === 'object') : [];
  if (!entries.length) return null;
  const latest = entries[entries.length - 1];
  return {
    count: entries.length,
    refundedMinor: entries.reduce((sum, entry) => sum + (Number.isSafeInteger(entry.refundedAmountMinor) ? entry.refundedAmountMinor : 0), 0),
    currency: text(latest.currency, 8),
    latestStatus: text(latest.status),
    latestAt: text(latest.refundedAt)
  };
}

export function activationView(record) {
  const payment = record?.latestPayment && typeof record.latestPayment === 'object' ? record.latestPayment : null;
  const delivery = record?.delivery && typeof record.delivery === 'object' ? record.delivery : null;
  return {
    activationId: text(record?.activationId),
    licenseId: text(record?.licenseId),
    customerId: text(record?.customerId),
    plan: text(record?.plan),
    repoUrl: text(record?.repoUrl, 512),
    addOnIds: idList(record?.addOnIds),
    status: text(record?.status),
    payments: Array.isArray(record?.paymentHistory) ? record.paymentHistory.length : 0,
    latestPayment: payment ? {
      provider: text(payment.provider),
      eventId: text(payment.eventId),
      billingReason: text(payment.billingReason),
      status: text(payment.status),
      currency: text(payment.currency, 8),
      amountMinor: Number.isSafeInteger(payment.amountMinor) ? payment.amountMinor : null,
      subscriptionId: text(payment.subscriptionId),
      entitlementExpiresAt: text(payment.entitlementExpiresAt)
    } : null,
    licenseIssued: Boolean(record?.license),
    cancellationReason: text(record?.cancellation?.reason),
    // Refunds recorded from the provider (owner decision O2): the delivered license stays valid until its expiry; after
    // a full refund a renewal payment is refused.
    refunds: refundView(record?.refunds),
    renewalBlocked: record?.renewal?.blocked === true,
    // The provider's own customer and subscription ids, bound on its first event (services/billing/fulfillment.js).
    providerAccount: record?.providerAccount && typeof record.providerAccount === 'object' ? {
      provider: text(record.providerAccount.provider),
      customerId: text(record.providerAccount.customerId),
      subscriptionId: text(record.providerAccount.subscriptionId),
      boundAt: text(record.providerAccount.boundAt)
    } : null,
    delivery: delivery ? {
      status: text(delivery.status),
      attempts: Number.isSafeInteger(delivery.attempts) ? delivery.attempts : 0,
      deliveredAt: text(delivery.deliveredAt),
      lastError: redactTokens(delivery.lastError)
    } : null,
    createdAt: text(record?.createdAt),
    updatedAt: text(record?.updatedAt)
  };
}

function offersView() {
  return [
    ...Object.values(COMMERCIAL_PLANS).map((plan) => ({
      id: plan.plan, kind: 'plan', displayName: plan.displayName, priceUsd: plan.priceUsd,
      billing: plan.billingInterval, availability: plan.availability, reason: plan.availabilityReason || null
    })),
    ...Object.values(COMMERCIAL_ADDONS).map((addOn) => ({
      id: addOn.id, kind: 'add-on', displayName: addOn.displayName, priceUsd: addOn.priceUsd,
      billing: addOn.billingType, availability: addOn.availability, reason: addOn.availabilityReason || null
    }))
  ];
}

function consoleLogView(entry) {
  return {
    at: text(entry?.at),
    route: text(entry?.route),
    outcome: text(entry?.outcome),
    code: text(entry?.code),
    grantId: text(entry?.grantId),
    subject: text(entry?.subject),
    licenseId: text(entry?.licenseId)
  };
}

// Codes from WITNESS errors and system errors (ECONNREFUSED) are shown; a driver's own text is not.
export function safeCode(error) {
  if ((error instanceof WitnessLicenseError || error instanceof LicenseAuthorityError) && /^[A-Z][A-Z0-9_]{2,63}$/.test(String(error.code))) return error.code;
  if (typeof error?.code === 'string' && /^E[A-Z]{3,20}$/.test(error.code)) return error.code;
  return 'UNEXPECTED_ERROR';
}

function healthChecks({env, fulfillmentStore, failures, activations, checkout = null, delivery = null}) {
  const checks = [];
  const productionKeys = Object.keys(PRODUCTION_LICENSE_PUBLIC_KEYS).length;
  checks.push(productionKeys
    ? {id: 'production-license-key', status: 'ok', message: productionKeys + ' production license key(s) pinned.'}
    : {id: 'production-license-key', status: 'blocker', message: 'No production license public key is pinned (src/trust-roots.js): no customer CLI accepts a license this Authority signs, except in development mode.'});
  checks.push(isUnlicensedDevMode(env)
    ? {id: 'development-mode', status: 'blocker', message: 'WITNESS_UNLICENSED_DEV=1 is set: untrusted license keys are accepted.'}
    : {id: 'development-mode', status: 'ok', message: 'Development mode is off.'});
  try {
    const billing = loadLiveBillingConfig({env, allowRehearsal: true});
    checks.push(billing.testMode
      ? {id: 'live-billing', status: 'warning', message: 'Lemon Squeezy test-mode rehearsal: licenses are signed with ' + billing.authority.keyId + ', which no customer CLI trusts. Nothing is sold.'}
      : {id: 'live-billing', status: 'ok', message: 'The live billing activation gate accepts this environment.'});
  } catch (error) {
    const name = typeof error?.details?.name === 'string' ? ' (' + error.details.name + ')' : '';
    checks.push({id: 'live-billing', status: 'warning', message: 'The live billing activation gate refuses this environment: ' + safeCode(error) + name + '.'});
  }
  if (checkout) {
    checks.push(checkout.configured
      ? {id: 'checkout', status: 'ok', message: 'Checkout links can be created for: ' + checkout.plans.join(', ') + (checkout.testMode ? ' (Lemon Squeezy test mode).' : '.')}
      : {id: 'checkout', status: 'warning', message: 'Checkout links cannot be created: set WITNESS_LEMONSQUEEZY_API_KEY, WITNESS_LEMONSQUEEZY_STORE_ID and WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID.'});
  }
  const unavailable = offersView().filter((offer) => offer.availability !== 'available');
  if (unavailable.length) {
    checks.push({id: 'offers', status: 'info', message: 'Not on sale: ' + unavailable.map((offer) => offer.displayName + ' (' + offer.availability + ')').join(', ') + '.'});
  }
  if (!fulfillmentStore) checks.push({id: 'fulfillment-store', status: 'warning', message: 'No fulfillment store is configured: activations are not shown.'});
  for (const failure of failures) {
    checks.push({id: 'read-' + failure.source, status: 'warning', message: 'Could not read ' + failure.source + ': ' + failure.code + '.'});
  }
  const failed = (activations || []).filter((activation) => activation.delivery?.status === 'failed').length;
  if (failed) {
    // The console says how to retry when it knows whether it can send a license email.
    const retry = delivery?.configured
      ? ' Retry each from "Retry a failed license email" with a license:deliver grant.'
      : delivery
        ? ' To retry from this console, set WITNESS_EMAIL_PROVIDER=resend, WITNESS_RESEND_API_KEY and WITNESS_LICENSE_EMAIL_FROM.'
        : '';
    checks.push({id: 'license-delivery', status: 'warning', message: failed + (failed === 1 ? ' license delivery has' : ' license deliveries have') + ' failed.' + retry});
  }
  const refunded = (activations || []).filter((activation) => activation.renewalBlocked).length;
  if (refunded) {
    checks.push({id: 'refunds', status: 'info', message: refunded + (refunded === 1 ? ' activation was' : ' activations were') + ' fully refunded. Each license already delivered stays valid until its expiry; a renewal payment is refused. Cancel the subscription in Lemon Squeezy, or issue a license by manual override if you decide to.'});
  }
  return checks;
}

// The last check before an overview leaves the server: nothing shaped like a key or a secret field.
const SECRET_SHAPES = /-----BEGIN [A-Z ]*PRIVATE KEY-----|"(?:signature|lease|payload|nonce|license|eventHash|secretValues|apiKey|webhookSecret|privateKey|customerEmail)":/;

export function assertOwnerViewSafe(view) {
  const body = JSON.stringify(view);
  if (SECRET_SHAPES.test(body)) {
    throw new LicenseAuthorityError('OWNER_CONSOLE_VIEW_UNSAFE', 'The owner overview contained a field that must not leave the server.');
  }
  return body;
}

function byUpdatedDesc(a, b) {
  const left = String(a.updatedAt || '');
  const right = String(b.updatedAt || '');
  return left < right ? 1 : left > right ? -1 : 0;
}

async function settle(source, read, failures) {
  try {
    return await read();
  } catch (error) {
    failures.push({source, code: safeCode(error)});
    return null;
  }
}

/**
 * Assemble the bounded, redacted owner-console overview.
 *
 * @param {object} options
 * @param {import('../services/license-authority/core.js').LicenseAuthority} options.authority
 * @param {import('./server/billing/postgres-fulfillment-store').PostgresFulfillmentStore|null} [options.fulfillmentStore]
 * @param {{tail(limit?: number): Promise<unknown[]>}|null} [options.consoleLog]
 * @param {{subject: string, grantId: string, kid: string, expiresAt: string}|null} [options.owner]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {Date} [options.now]
 * @param {unknown} [options.checkout]
 * @param {unknown} [options.delivery]
 */
export async function buildOwnerOverview({authority, fulfillmentStore = null, consoleLog = null, owner = null, env = process.env, now = new Date(), checkout = null, delivery = null} = {}) {
  const failures = [];
  const [licenses, audit, activations, consoleEntries] = await Promise.all([
    settle('licenses', () => authority.listLicenses({limit: LIST_LIMITS.licenses}), failures),
    settle('audit', () => authority.listAudit({limit: LIST_LIMITS.audit}), failures),
    fulfillmentStore ? settle('activations', () => fulfillmentStore.list({limit: LIST_LIMITS.activations}), failures) : null,
    consoleLog ? settle('console-log', () => consoleLog.tail(LIST_LIMITS.consoleLog), failures) : null
  ]);
  const activationViews = activations ? activations.map(activationView).sort(byUpdatedDesc).slice(0, LIST_LIMITS.activations) : null;
  const view = {
    schema: OWNER_CONSOLE_SCHEMA,
    generatedAt: now.toISOString(),
    owner: owner ? {subject: owner.subject, grantId: owner.grantId, kid: owner.kid, expiresAt: owner.expiresAt} : null,
    licenses: licenses ? licenses.map(licenseView) : null,
    activations: activationViews,
    audit: audit ? audit.map(auditView) : null,
    consoleLog: consoleEntries ? consoleEntries.map(consoleLogView) : null,
    offers: offersView(),
    health: healthChecks({env, fulfillmentStore, failures, activations: activationViews, checkout, delivery})
  };
  assertOwnerViewSafe(view);
  return view;
}

// Append-only JSONL log of console requests (mode 600). Writes are serialized, so checking a grant
// and recording its use are one step. One console process per log file.
export function createOwnerConsoleLog({file} = {}) {
  if (typeof file !== 'string' || !file.trim()) {
    throw new LicenseAuthorityError('OWNER_CONSOLE_LOG_REQUIRED', 'The owner console needs a log file.');
  }
  const resolved = path.resolve(file);
  let tail = Promise.resolve();
  const serialized = (work) => {
    const run = tail.then(work);
    tail = run.catch(() => {});
    return run;
  };

  async function readAll() {
    let raw;
    try {
      raw = await fs.readFile(resolved, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }
    const entries = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line));
      } catch {
        throw new LicenseAuthorityError('OWNER_CONSOLE_LOG_CORRUPT', 'The owner console log has an unreadable line; grant reuse cannot be checked without it.');
      }
    }
    return entries;
  }

  async function append(entry) {
    await fs.mkdir(path.dirname(resolved), {recursive: true});
    await fs.appendFile(resolved, JSON.stringify({schema: OWNER_CONSOLE_LOG_SCHEMA, ...entry}) + '\n', {mode: 0o600});
  }

  return Object.freeze({
    file: resolved,
    record(entry) {
      return serialized(() => append(entry));
    },
    // A grant the console spends itself (a read, a checkout link) is spent the first time the console accepts it.
    spendGrant(entry) {
      return serialized(async () => {
        const entries = await readAll();
        if (entries.some((prior) => prior.outcome === 'allowed' && prior.grantId === entry.grantId)) {
          throw new LicenseAuthorityError('OWNER_AUTH_REPLAYED', 'This Owner grant has already been used.');
        }
        await append({...entry, outcome: 'allowed'});
      });
    },
    tail(limit = LIST_LIMITS.consoleLog) {
      return serialized(async () => (await readAll()).slice(-limit));
    }
  });
}

const ERROR_STATUS = Object.freeze({
  OWNER_AUTH_REQUIRED: 401,
  OWNER_AUTH_SCHEMA_INVALID: 401,
  OWNER_AUTH_SCHEMA_UNSUPPORTED: 401,
  OWNER_AUTH_AUDIENCE_INVALID: 401,
  OWNER_AUTH_WINDOW_INVALID: 401,
  OWNER_AUTH_TTL_EXCEEDED: 401,
  OWNER_AUTH_SIGNATURE_INVALID: 401,
  OWNER_AUTH_KEY_ID_UNKNOWN: 401,
  OWNER_AUTH_EXPIRED: 401,
  OWNER_AUTH_NOT_YET_VALID: 401,
  OWNER_AUTH_SCOPE_INVALID: 403,
  OWNER_AUTH_SCOPE_DENIED: 403,
  OWNER_AUTH_REPLAYED: 409,
  OWNER_AUTH_PUBLIC_KEY_INVALID: 503,
  OWNER_AUTH_PUBLIC_KEY_UNAVAILABLE: 503,
  OWNER_CONSOLE_BODY_INVALID: 400,
  OWNER_CONSOLE_BODY_TOO_LARGE: 413,
  OWNER_CONSOLE_LOG_CORRUPT: 500,
  OWNER_CONSOLE_VIEW_UNSAFE: 500,
  OWNER_CHECKOUT_NOT_CONFIGURED: 503,
  LEMON_CHECKOUT_REQUEST_FAILED: 502,
  LEMON_CHECKOUT_REJECTED: 502,
  LEMON_CHECKOUT_RESPONSE_INVALID: 502,
  LEMON_CHECKOUT_MODE_MISMATCH: 502,
  OWNER_DELIVERY_NOT_CONFIGURED: 503,
  FULFILLMENT_ACTIVATION_NOT_FOUND: 404,
  FULFILLMENT_LICENSE_NOT_READY: 409,
  FULFILLMENT_DELIVERY_IN_FLIGHT: 409,
  FULFILLMENT_DELIVERY_CANCELLED: 409,
  FULFILLMENT_DELIVERY_SUPERSEDED: 409,
  FULFILLMENT_DELIVERY_NOT_ACCEPTED: 502,
  RESEND_DELIVERY_NETWORK_ERROR: 502,
  RESEND_DELIVERY_REJECTED: 502,
  RESEND_DELIVERY_RESPONSE_INVALID: 502
});

function errorResponse(error) {
  if (error instanceof WitnessLicenseError || error instanceof LicenseAuthorityError) {
    const body = {error: error.message, code: error.code};
    if (Array.isArray(error.details?.missingScopes)) body.missingScopes = error.details.missingScopes;
    if (Array.isArray(error.details?.extraScopes)) body.extraScopes = error.details.extraScopes;
    return {status: Object.hasOwn(ERROR_STATUS, error.code) ? ERROR_STATUS[error.code] : 400, body};
  }
  return {status: 500, body: {error: 'The owner console could not complete this request.', code: 'UNEXPECTED_ERROR'}};
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    req.on('error', reject);
    req.on('end', () => {
      if (size > MAX_BODY_BYTES) {
        reject(new LicenseAuthorityError('OWNER_CONSOLE_BODY_TOO_LARGE', 'The request body is larger than ' + MAX_BODY_BYTES + ' bytes.'));
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      let parsed;
      try {
        parsed = raw.trim() ? JSON.parse(raw) : {};
      } catch {
        parsed = null;
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        reject(new LicenseAuthorityError('OWNER_CONSOLE_BODY_INVALID', 'The request body must be a JSON object.'));
        return;
      }
      resolve(parsed);
    });
  });
}

function verifyGrant(body, {ownerPublicKeys, requiredScopes, clock}) {
  if (!body.ownerAuthorization) throw new WitnessLicenseError('OWNER_AUTH_REQUIRED', 'A signed Owner grant is required.');
  return verifyOwnerAuthorization(body.ownerAuthorization, {publicKeys: ownerPublicKeys, requiredScopes, now: clock()});
}

function pageCsp(nonce) {
  return [
    "default-src 'none'",
    "script-src 'nonce-" + nonce + "'",
    "style-src 'nonce-" + nonce + "'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ');
}

const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff'
});

function sendJson(res, status, body) {
  res.writeHead(status, JSON_HEADERS);
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

const CHECKOUT_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CHECKOUT_CUSTOMER_ID = /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$/;
// The fulfillment record's activation id rule (services/billing/fulfillment.js).
const DELIVERY_ACTIVATION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

// A checkout link is for one buyer, one GitHub repository and one plan that has a checkout variant.
function checkoutInput(body, plans) {
  const invalid = (message) => new LicenseAuthorityError('OWNER_CHECKOUT_INPUT_INVALID', message);
  const plan = typeof body.plan === 'string' ? body.plan.trim() : '';
  if (!plans.includes(plan)) {
    throw new LicenseAuthorityError('OWNER_CHECKOUT_PLAN_UNAVAILABLE', 'Checkout links can be created only for: ' + (plans.join(', ') || 'no plan') + '.');
  }
  const email = typeof body.customerEmail === 'string' ? body.customerEmail.trim().toLowerCase() : '';
  if (email.length > 320 || !CHECKOUT_EMAIL.test(email)) throw invalid('A valid buyer email is required.');
  let repoUrl;
  try {
    repoUrl = normalizeRepositoryUrl(typeof body.repoUrl === 'string' ? body.repoUrl : '');
  } catch {
    throw invalid('The repository must be an exact https://github.com/OWNER/REPO URL.');
  }
  let customerId = null;
  if (body.customerId !== undefined && body.customerId !== null && body.customerId !== '') {
    if (typeof body.customerId !== 'string' || !CHECKOUT_CUSTOMER_ID.test(body.customerId.trim())) {
      throw invalid('The customer id may hold letters, digits and . _ : @ + - (at most 128).');
    }
    customerId = body.customerId.trim();
  }
  return {plan, email, repoUrl, customerId};
}

export async function startOwnerConsole({
  host = '127.0.0.1',
  port = 4318,
  authority,
  ownerPublicKeys,
  fulfillmentStore = null,
  // Both set, the console creates checkout links (POST /api/owner/checkout); otherwise that route answers 503.
  // A fulfillment service with a delivery provider also retries a failed license email (POST /api/owner/deliver).
  fulfillmentService = null,
  checkoutClient = null,
  logFile,
  env = process.env,
  clock = () => new Date()
} = {}) {
  if (!LOOPBACK_BIND_HOSTS.includes(host)) {
    throw new LicenseAuthorityError('OWNER_CONSOLE_HOST_INVALID', 'The owner console binds only to loopback (127.0.0.1, localhost or ::1).');
  }
  if (!authority || typeof authority.listLicenses !== 'function' || typeof authority.listAudit !== 'function' ||
      typeof authority.createAndIssueLicense !== 'function') {
    throw new LicenseAuthorityError('OWNER_CONSOLE_AUTHORITY_REQUIRED', 'The owner console needs a configured Authority.');
  }
  if (!ownerPublicKeys || (typeof ownerPublicKeys !== 'string' &&
      (typeof ownerPublicKeys !== 'object' || !Object.keys(ownerPublicKeys).length))) {
    throw new LicenseAuthorityError('OWNER_CONSOLE_OWNER_KEY_REQUIRED', 'The owner console needs the Owner public key.');
  }
  if (fulfillmentStore !== null && typeof fulfillmentStore?.list !== 'function') {
    throw new LicenseAuthorityError('OWNER_CONSOLE_FULFILLMENT_STORE_INVALID', 'The fulfillment store cannot list activations.');
  }
  if (fulfillmentService !== null && (typeof fulfillmentService?.prepareActivation !== 'function' || typeof fulfillmentService?.cancelActivation !== 'function')) {
    throw new LicenseAuthorityError('OWNER_CONSOLE_FULFILLMENT_SERVICE_INVALID', 'The fulfillment service cannot prepare or cancel activations.');
  }
  if (checkoutClient !== null && (typeof checkoutClient?.createCheckout !== 'function' || !Array.isArray(checkoutClient?.plans))) {
    throw new LicenseAuthorityError('OWNER_CONSOLE_CHECKOUT_INVALID', 'The checkout client cannot create checkouts.');
  }
  const checkoutStatus = Object.freeze({
    configured: Boolean(fulfillmentService && checkoutClient),
    plans: checkoutClient ? [...checkoutClient.plans] : [],
    testMode: Boolean(checkoutClient?.testMode)
  });
  const deliveryStatus = Object.freeze({
    configured: fulfillmentService?.deliveryConfigured === true && typeof fulfillmentService.deliverLicense === 'function'
  });
  const consoleLog = createOwnerConsoleLog({file: logFile});

  async function overview(req, res, ctx) {
    const body = await readBody(req);
    ctx.owner = verifyGrant(body, {ownerPublicKeys, requiredScopes: [OWNER_READ_SCOPE], clock});
    // A read grant reads and nothing else, so an issuance grant cannot be spent on a read.
    const extraScopes = ctx.owner.scopes.filter((scope) => scope !== OWNER_READ_SCOPE);
    if (extraScopes.length) {
      throw new WitnessLicenseError('OWNER_AUTH_SCOPE_DENIED', 'A read grant carries only the owner:read scope; sign a separate grant to issue.', {extraScopes});
    }
    await consoleLog.spendGrant({at: clock().toISOString(), route: 'overview', grantId: ctx.owner.grantId, subject: ctx.owner.subject});
    const view = await buildOwnerOverview({authority, fulfillmentStore, consoleLog, owner: ctx.owner, env, now: clock(), checkout: checkoutStatus, delivery: deliveryStatus});
    sendJson(res, 200, assertOwnerViewSafe(view));
  }

  async function issue(req, res, ctx) {
    const body = await readBody(req);
    // Verified here as well as in issueManualOverride, so a refusal is logged with its grant.
    ctx.owner = verifyGrant(body, {ownerPublicKeys, requiredScopes: ISSUE_SCOPES, clock});
    const result = await issueManualOverride({
      authority,
      ownerAuthorization: body.ownerAuthorization,
      ownerPublicKeys,
      customerId: body.customerId,
      repoUrl: body.repoUrl,
      plan: body.plan,
      expiresAt: body.expiresAt,
      // Open-ended licenses are issued only from the CLI, with the perpetual-license scope.
      perpetual: false,
      addOnIds: []
    });
    let consoleLogged = true;
    try {
      await consoleLog.record({at: clock().toISOString(), route: 'issue', outcome: 'issued', grantId: ctx.owner.grantId, subject: ctx.owner.subject, licenseId: result.licenseId});
    } catch {
      // The Authority audit already records the issuance; the license is not withheld.
      consoleLogged = false;
    }
    sendJson(res, 200, {
      summary: {ok: true, billingStatus: result.billingStatus, licenseId: result.licenseId, plan: result.plan, repoUrl: result.repoUrl, expiresAt: result.expiresAt, consoleLogged},
      license: result.license
    });
  }

  async function checkout(req, res, ctx) {
    const body = await readBody(req);
    ctx.owner = verifyGrant(body, {ownerPublicKeys, requiredScopes: [OWNER_CHECKOUT_SCOPE], clock});
    // A checkout grant creates one checkout link and nothing else.
    const extraScopes = ctx.owner.scopes.filter((scope) => scope !== OWNER_CHECKOUT_SCOPE);
    if (extraScopes.length) {
      throw new WitnessLicenseError('OWNER_AUTH_SCOPE_DENIED', 'A checkout grant carries only the checkout:create scope.', {extraScopes});
    }
    if (!checkoutStatus.configured) {
      throw new LicenseAuthorityError('OWNER_CHECKOUT_NOT_CONFIGURED', 'Checkout links need the Lemon Squeezy API key, the store and the variant of a plan on sale.');
    }
    // Checked before the grant is spent, so a typo does not cost a grant.
    const input = checkoutInput(body, checkoutStatus.plans);
    await consoleLog.spendGrant({at: clock().toISOString(), route: 'checkout', grantId: ctx.owner.grantId, subject: ctx.owner.subject});

    const activationId = 'act_' + crypto.randomUUID().replace(/-/g, '');
    ctx.licenseId = 'lic_' + activationId;
    const prepared = await fulfillmentService.prepareActivation({
      activationId,
      customerId: input.customerId || 'cus_' + crypto.randomUUID().replace(/-/g, ''),
      customerEmail: input.email,
      plan: input.plan,
      repoUrl: input.repoUrl,
      // The owner attests that the buyer controls the repository; WITNESS has not checked it.
      repositoryBinding: {
        schema: 'witness-repository-binding.v1',
        status: 'verified',
        repoUrl: input.repoUrl,
        method: 'owner-attested',
        proofId: ctx.owner.grantId,
        verifiedAt: clock().toISOString()
      }
    });

    let created;
    try {
      created = await checkoutClient.createCheckout({plan: input.plan, email: input.email, custom: prepared.checkoutMetadata});
    } catch (error) {
      // No checkout exists to pay for this activation, so it is not left open.
      await fulfillmentService.cancelActivation({activationId, provider: 'lemon-squeezy', reason: 'checkout-not-created'}).catch(() => {});
      throw error;
    }

    let consoleLogged = true;
    try {
      await consoleLog.record({at: clock().toISOString(), route: 'checkout', outcome: 'checkout-created', grantId: ctx.owner.grantId, subject: ctx.owner.subject, licenseId: ctx.licenseId});
    } catch {
      // The activation exists either way; the link is not withheld.
      consoleLogged = false;
    }
    sendJson(res, 200, {
      summary: {
        ok: true,
        activationId,
        licenseId: ctx.licenseId,
        customerId: prepared.activation.customerId,
        plan: prepared.activation.plan,
        repoUrl: prepared.activation.repoUrl,
        checkoutUrl: created.url,
        checkoutExpiresAt: created.expiresAt,
        testMode: created.testMode,
        consoleLogged
      }
    });
  }

  async function deliver(req, res, ctx) {
    const body = await readBody(req);
    ctx.owner = verifyGrant(body, {ownerPublicKeys, requiredScopes: [OWNER_DELIVER_SCOPE], clock});
    // A delivery grant retries one license email and nothing else.
    const extraScopes = ctx.owner.scopes.filter((scope) => scope !== OWNER_DELIVER_SCOPE);
    if (extraScopes.length) {
      throw new WitnessLicenseError('OWNER_AUTH_SCOPE_DENIED', 'A delivery grant carries only the license:deliver scope.', {extraScopes});
    }
    if (!deliveryStatus.configured) {
      throw new LicenseAuthorityError('OWNER_DELIVERY_NOT_CONFIGURED', 'Retrying a license email needs WITNESS_EMAIL_PROVIDER=resend, WITNESS_RESEND_API_KEY and WITNESS_LICENSE_EMAIL_FROM.');
    }
    // Checked before the grant is spent, so a typo does not cost a grant.
    const activationId = typeof body.activationId === 'string' ? body.activationId.trim() : '';
    if (!DELIVERY_ACTIVATION_ID.test(activationId)) {
      throw new LicenseAuthorityError('OWNER_DELIVERY_INPUT_INVALID', 'An activation id from the Activations table is required.');
    }
    ctx.activationId = activationId;
    await consoleLog.spendGrant({at: clock().toISOString(), route: 'deliver', grantId: ctx.owner.grantId, subject: ctx.owner.subject, activationId});

    // Sends the license already signed for the activation to the email given at checkout. Nothing is signed again,
    // and a license already delivered is not sent twice.
    const result = await fulfillmentService.deliverLicense({activationId});
    ctx.licenseId = result.activation.licenseId;
    let consoleLogged = true;
    try {
      await consoleLog.record({
        at: clock().toISOString(),
        route: 'deliver',
        outcome: result.status === 'duplicate' ? 'already-delivered' : 'license-delivered',
        grantId: ctx.owner.grantId,
        subject: ctx.owner.subject,
        activationId,
        licenseId: ctx.licenseId
      });
    } catch {
      // The fulfillment record holds the delivery either way.
      consoleLogged = false;
    }
    sendJson(res, 200, {
      summary: {
        ok: true,
        status: result.status,
        activationId,
        licenseId: ctx.licenseId,
        delivery: result.delivery.status,
        attempts: result.delivery.attempts,
        deliveredAt: result.delivery.deliveredAt || null,
        consoleLogged
      }
    });
  }

  let allowedHosts = new Set();
  const server = http.createServer(async (req, res) => {
    const ctx = {owner: null, route: null, licenseId: null, activationId: null};
    try {
      const rejected = requestGuard(req, allowedHosts);
      if (rejected) {
        sendJson(res, rejected.status, {error: rejected.error});
        return;
      }
      const {pathname} = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && pathname === '/') {
        const nonce = crypto.randomBytes(16).toString('base64');
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': pageCsp(nonce),
          'cache-control': 'no-store',
          'x-frame-options': 'DENY',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer'
        });
        res.end(ownerConsoleHtml({nonce}));
        return;
      }
      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {ok: true, product: 'WITNESS', console: 'owner', schema: OWNER_CONSOLE_SCHEMA, bind: 'loopback-only'});
        return;
      }
      if (req.method === 'POST' && pathname === '/api/owner/overview') {
        ctx.route = 'overview';
        await overview(req, res, ctx);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/owner/issue') {
        ctx.route = 'issue';
        await issue(req, res, ctx);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/owner/checkout') {
        ctx.route = 'checkout';
        await checkout(req, res, ctx);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/owner/deliver') {
        ctx.route = 'deliver';
        await deliver(req, res, ctx);
        return;
      }
      sendJson(res, 404, {error: 'not found'});
    } catch (error) {
      const failure = errorResponse(error);
      if (ctx.route) {
        // Only a grant that verified is named in the log.
        await consoleLog.record({
          at: clock().toISOString(),
          route: ctx.route,
          outcome: String(failure.body.code).startsWith('OWNER_AUTH_') ? 'denied' : 'failed',
          code: failure.body.code,
          grantId: ctx.owner?.grantId || null,
          subject: ctx.owner?.subject || null,
          ...(ctx.activationId ? {activationId: ctx.activationId} : {}),
          ...(ctx.licenseId ? {licenseId: ctx.licenseId} : {})
        }).catch(() => {});
      }
      if (!res.headersSent) sendJson(res, failure.status, failure.body);
      else res.end();
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const boundPort = server.address().port;
  allowedHosts = loopbackHosts(boundPort);
  return {server, url: 'http://' + (host === '::1' ? '[::1]' : host) + ':' + boundPort, logFile: consoleLog.file};
}

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Everything the page shows is set with textContent; there is no inline handler and no innerHTML.
export function ownerConsoleHtml({nonce}) {
  const safeNonce = escapeHtml(nonce);
  const planOptions = Object.values(COMMERCIAL_PLANS).map((plan) =>
    '<option value="' + escapeHtml(plan.plan) + '">' + escapeHtml(plan.displayName) +
    (plan.availability === 'available' ? '' : ' (not on sale)') + '</option>'
  ).join('');
  const checkoutPlanOptions = Object.values(COMMERCIAL_PLANS)
    .filter((plan) => plan.availability === 'available' && plan.priceUsd > 0)
    .map((plan) => '<option value="' + escapeHtml(plan.plan) + '">' + escapeHtml(plan.displayName) + '</option>')
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WITNESS owner console</title>
<style nonce="${safeNonce}">
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;background:#f6f7f9;color:#15171a}
main{max-width:1180px;margin:0 auto;padding:28px}
h1{margin:0 0 4px}
h2{margin:0 0 12px;font-size:1.15rem}
.card{background:#fff;border:1px solid #d4d7dc;border-radius:12px;padding:18px;margin:16px 0}
.muted{color:#4b5563}
label{display:block;font-weight:600;margin:10px 0 6px}
input,select,textarea{width:100%;box-sizing:border-box;padding:9px;border:1px solid #6b7280;border-radius:8px;font:inherit}
textarea{font-family:ui-monospace,Consolas,monospace;font-size:.85rem}
button{margin-top:12px;padding:10px 14px;border:1px solid #111827;border-radius:8px;background:#111827;color:#fff;font:inherit;font-weight:600;cursor:pointer}
a{color:#1e40af;font-weight:600}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,a:focus-visible{outline:3px solid #2563eb;outline-offset:2px}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
@media(max-width:860px){.grid{grid-template-columns:1fr}}
.table-wrap{overflow-x:auto;margin-top:14px}
table{border-collapse:collapse;width:100%;font-size:.88rem}
caption{text-align:left;font-weight:600;padding:6px 0}
th,td{border-bottom:1px solid #e5e7eb;padding:6px 8px;text-align:left;vertical-align:top;word-break:break-word}
th{background:#f3f4f6}
.status{white-space:pre-wrap}
.s-ok{color:#166534}.s-info{color:#1e40af}.s-warning{color:#92400e;font-weight:600}.s-blocker{color:#991b1b;font-weight:700}
</style>
</head>
<body>
<main>
<h1>WITNESS owner console</h1>
<p class="muted">Loopback only. Every request needs its own signed one-time Owner grant, verified on the server. Nothing here returns a key, a nonce, a lease or a provider secret.</p>
<section class="card" aria-labelledby="overview-heading">
<h2 id="overview-heading">Overview</h2>
<label for="readGrant">Owner grant (scope owner:read only)</label>
<textarea id="readGrant" rows="5" spellcheck="false" autocomplete="off" placeholder="Paste the JSON written by: witness-auth grant --scope owner:read ..."></textarea>
<button type="button" id="loadOverview">Load overview</button>
<p id="overviewStatus" class="status" role="status" aria-live="polite">Not loaded.</p>
<div id="overview"></div>
</section>
<section class="card" aria-labelledby="issue-heading">
<h2 id="issue-heading">Issue a license (manual override)</h2>
<p class="muted">Bounded term, at most 366 days. Open-ended licenses are not issued here. Needs a grant with the license:issue and manual-override scopes.</p>
<div class="grid">
<div><label for="customerId">Customer ID</label><input id="customerId" autocomplete="off"></div>
<div><label for="repoUrl">Repository URL</label><input id="repoUrl" autocomplete="off" placeholder="https://github.com/OWNER/REPO"></div>
<div><label for="plan">Plan</label><select id="plan">${planOptions}</select></div>
<div><label for="expiresAt">Expires</label><input id="expiresAt" value="+30d" autocomplete="off" aria-describedby="expiresHelp"><span id="expiresHelp" class="muted">+N followed by m, h or d, or an ISO timestamp</span></div>
</div>
<label for="issueGrant">Owner grant (scopes license:issue and manual-override)</label>
<textarea id="issueGrant" rows="5" spellcheck="false" autocomplete="off"></textarea>
<button type="button" id="issueLicense">Issue license</button>
<p id="issueStatus" class="status" role="status" aria-live="polite">Nothing issued.</p>
<a id="download" hidden download="license.json">Download license.json</a>
</section>
<section class="card" aria-labelledby="checkout-heading">
<h2 id="checkout-heading">Create a checkout link</h2>
<p class="muted">Creates an activation and a Lemon Squeezy checkout for one buyer and one repository. The license is emailed to the address entered here once Lemon Squeezy confirms the payment. You attest that the buyer controls the repository; WITNESS does not check it. Needs a grant with the checkout:create scope only.</p>
<div class="grid">
<div><label for="checkoutEmail">Buyer email</label><input id="checkoutEmail" type="email" autocomplete="off"></div>
<div><label for="checkoutRepo">Repository URL</label><input id="checkoutRepo" autocomplete="off" placeholder="https://github.com/OWNER/REPO"></div>
<div><label for="checkoutPlan">Plan</label><select id="checkoutPlan">${checkoutPlanOptions}</select></div>
<div><label for="checkoutCustomer">Customer ID (optional)</label><input id="checkoutCustomer" autocomplete="off" aria-describedby="checkoutCustomerHelp"><span id="checkoutCustomerHelp" class="muted">Leave empty to generate one</span></div>
</div>
<label for="checkoutGrant">Owner grant (scope checkout:create only)</label>
<textarea id="checkoutGrant" rows="5" spellcheck="false" autocomplete="off"></textarea>
<button type="button" id="createCheckout">Create checkout link</button>
<p id="checkoutStatus" class="status" role="status" aria-live="polite">No checkout link created.</p>
<div id="checkoutResult" hidden><label for="checkoutUrl">Checkout link for the buyer</label><input id="checkoutUrl" readonly></div>
</section>
<section class="card" aria-labelledby="deliver-heading">
<h2 id="deliver-heading">Retry a failed license email</h2>
<p class="muted">Sends the license already signed for an activation to the email given at checkout, through Resend, as the webhook does. Nothing is signed again, and a license already delivered is not sent twice. Use it when Health or the Activations table shows a failed delivery. Needs a grant with the license:deliver scope only.</p>
<label for="deliverActivation">Activation ID</label>
<input id="deliverActivation" autocomplete="off" placeholder="act_...">
<label for="deliverGrant">Owner grant (scope license:deliver only)</label>
<textarea id="deliverGrant" rows="5" spellcheck="false" autocomplete="off"></textarea>
<button type="button" id="retryDelivery">Retry license email</button>
<p id="deliverStatus" class="status" role="status" aria-live="polite">Nothing sent.</p>
</section>
</main>
<script nonce="${safeNonce}">
(function(){
'use strict';
function byId(id){return document.getElementById(id);}
function readGrant(id){
  var raw=byId(id).value.trim();
  if(!raw)throw new Error('Paste a signed Owner grant first.');
  try{return JSON.parse(raw);}catch(e){throw new Error('The grant is not valid JSON.');}
}
async function post(path,body){
  var r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),credentials:'omit',cache:'no-store'});
  var x=await r.json().catch(function(){return {error:'The console sent an unreadable response.'};});
  if(!r.ok){
    var m=(x.code?x.code+': ':'')+(x.error||('HTTP '+r.status));
    if(x.missingScopes)m+=' Missing: '+x.missingScopes.join(', ')+'.';
    if(x.extraScopes)m+=' Not allowed here: '+x.extraScopes.join(', ')+'.';
    throw new Error(m);
  }
  return x;
}
function cell(tag,value){var el=document.createElement(tag);el.textContent=(value===null||value===undefined||value==='')?'-':String(value);return el;}
function table(title,columns,rows,missingText){
  var wrap=document.createElement('div');wrap.className='table-wrap';
  var t=document.createElement('table');
  var cap=document.createElement('caption');cap.textContent=title+(rows?' ('+rows.length+')':'');t.appendChild(cap);
  var head=document.createElement('tr');
  columns.forEach(function(c){var th=cell('th',c[0]);th.scope='col';head.appendChild(th);});
  var thead=document.createElement('thead');thead.appendChild(head);t.appendChild(thead);
  var tbody=document.createElement('tbody');
  if(!rows||!rows.length){
    var tr=document.createElement('tr');var td=cell('td',rows?'None.':missingText);td.colSpan=columns.length;tr.appendChild(td);tbody.appendChild(tr);
  }else{
    rows.forEach(function(row){
      var tr=document.createElement('tr');
      columns.forEach(function(c){var td=cell('td',c[1](row));if(c[2])td.className=c[2](row);tr.appendChild(td);});
      tbody.appendChild(tr);
    });
  }
  t.appendChild(tbody);wrap.appendChild(t);return wrap;
}
function money(p){return p&&p.amountMinor!==null?(p.amountMinor/100).toFixed(2)+' '+(p.currency||'')+' ('+(p.billingReason||'-')+')':'-';}
function details(m){return Object.keys(m||{}).map(function(k){return k+'='+m[k];}).join(', ');}
function render(view){
  var box=byId('overview');box.textContent='';
  box.appendChild(table('Health',[
    ['Check',function(h){return h.id;}],
    ['Status',function(h){return h.status;},function(h){return 's-'+h.status;}],
    ['Detail',function(h){return h.message;}]
  ],view.health,'Not available.'));
  box.appendChild(table('Licenses (latest 100)',[
    ['License',function(l){return l.licenseId;}],
    ['Customer',function(l){return l.customerId;}],
    ['Plan',function(l){return l.plan+(l.addOnIds.length?' + '+l.addOnIds.join(', '):'');}],
    ['Repository',function(l){return l.repoUrl;}],
    ['State',function(l){return l.state;}],
    ['Generation',function(l){return l.generation;}],
    ['Updated',function(l){return l.updatedAt;}]
  ],view.licenses,'Could not be read; see Health.'));
  box.appendChild(table('Activations (latest 100)',[
    ['Activation',function(a){return a.activationId;}],
    ['License',function(a){return a.licenseId;}],
    ['Customer',function(a){return a.customerId;}],
    ['Plan',function(a){return a.plan;}],
    ['Status',function(a){return a.status+(a.cancellationReason?' ('+a.cancellationReason+')':'')+(a.refunds?'; refunded '+(a.refunds.refundedMinor/100).toFixed(2)+' '+a.refunds.currency+(a.renewalBlocked?', renewal refused':''):'');}],
    ['Lemon customer / subscription',function(a){return a.providerAccount?a.providerAccount.customerId+' / '+a.providerAccount.subscriptionId:'-';}],
    ['Latest payment',function(a){return money(a.latestPayment);}],
    ['Delivery',function(a){return a.delivery?a.delivery.status+' after '+a.delivery.attempts+' attempt(s)'+(a.delivery.lastError?': '+a.delivery.lastError:''):'-';}],
    ['Updated',function(a){return a.updatedAt;}]
  ],view.activations,'Not shown; see Health.'));
  box.appendChild(table('Authority audit (latest 100)',[
    ['Time',function(e){return e.changedAt;}],
    ['License',function(e){return e.licenseId;}],
    ['Event',function(e){return e.event;}],
    ['State',function(e){return (e.previousState||'-')+' -> '+e.state;}],
    ['Details',function(e){return details(e.metadata);}]
  ],view.audit,'Could not be read; see Health.'));
  box.appendChild(table('Console log (latest 50)',[
    ['Time',function(e){return e.at;}],
    ['Route',function(e){return e.route;}],
    ['Outcome',function(e){return e.outcome;}],
    ['Code',function(e){return e.code;}],
    ['Grant',function(e){return e.grantId;}],
    ['License',function(e){return e.licenseId;}]
  ],view.consoleLog,'Could not be read; see Health.'));
  box.appendChild(table('Offers',[
    ['Offer',function(o){return o.displayName;}],
    ['Price (USD)',function(o){return o.priceUsd;}],
    ['Billing',function(o){return o.billing;}],
    ['Availability',function(o){return o.availability;}],
    ['Reason',function(o){return o.reason;}]
  ],view.offers,'Not available.'));
}
byId('loadOverview').addEventListener('click',async function(){
  var status=byId('overviewStatus');
  try{
    var grant=readGrant('readGrant');
    status.textContent='Loading...';
    var view=await post('/api/owner/overview',{ownerAuthorization:grant});
    byId('readGrant').value='';
    status.textContent='Loaded at '+view.generatedAt+' with grant '+view.owner.grantId+' ('+view.owner.subject+'). That grant is now spent.';
    render(view);
  }catch(e){status.textContent='Not loaded. '+e.message;}
});
var downloadUrl=null;
byId('issueLicense').addEventListener('click',async function(){
  var status=byId('issueStatus');
  try{
    var grant=readGrant('issueGrant');
    status.textContent='Issuing...';
    var out=await post('/api/owner/issue',{ownerAuthorization:grant,customerId:byId('customerId').value.trim(),repoUrl:byId('repoUrl').value.trim(),plan:byId('plan').value,expiresAt:byId('expiresAt').value.trim()});
    byId('issueGrant').value='';
    var s=out.summary;
    status.textContent='Issued '+s.licenseId+' ('+s.plan+') for '+s.repoUrl+', expires '+s.expiresAt+'.'+(s.consoleLogged?'':' The console log could not record it; the Authority audit has it.');
    if(downloadUrl)URL.revokeObjectURL(downloadUrl);
    downloadUrl=URL.createObjectURL(new Blob([JSON.stringify(out.license,null,2)],{type:'application/json'}));
    var link=byId('download');link.href=downloadUrl;link.hidden=false;
  }catch(e){status.textContent='Not issued. '+e.message;}
});
byId('createCheckout').addEventListener('click',async function(){
  var status=byId('checkoutStatus');
  byId('checkoutResult').hidden=true;byId('checkoutUrl').value='';
  try{
    var grant=readGrant('checkoutGrant');
    status.textContent='Creating...';
    var out=await post('/api/owner/checkout',{ownerAuthorization:grant,customerEmail:byId('checkoutEmail').value.trim(),repoUrl:byId('checkoutRepo').value.trim(),plan:byId('checkoutPlan').value,customerId:byId('checkoutCustomer').value.trim()});
    byId('checkoutGrant').value='';
    var s=out.summary;
    status.textContent='Created activation '+s.activationId+' ('+s.plan+') for '+s.repoUrl+(s.testMode?', in Lemon Squeezy test mode':'')+'. The link expires '+(s.checkoutExpiresAt||'when Lemon Squeezy says')+'. License '+s.licenseId+' is issued once the payment is confirmed.'+(s.consoleLogged?'':' The console log could not record it.');
    byId('checkoutUrl').value=s.checkoutUrl;byId('checkoutResult').hidden=false;
  }catch(e){status.textContent='No checkout link created. '+e.message;}
});
byId('retryDelivery').addEventListener('click',async function(){
  var status=byId('deliverStatus');
  try{
    var grant=readGrant('deliverGrant');
    status.textContent='Sending...';
    var out=await post('/api/owner/deliver',{ownerAuthorization:grant,activationId:byId('deliverActivation').value.trim()});
    byId('deliverGrant').value='';
    var s=out.summary;
    status.textContent=(s.status==='duplicate'?'Already delivered: ':'Sent: ')+'license '+s.licenseId+' for activation '+s.activationId+', after '+s.attempts+' attempt(s).'+(s.consoleLogged?'':' The console log could not record it.');
  }catch(e){status.textContent='Not sent. '+e.message;}
});
})();
</script>
</body>
</html>`;
}
