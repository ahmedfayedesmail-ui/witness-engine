import crypto from 'node:crypto';
import { WitnessLicenseError } from '@/lib/witness/license.js';
import { verifyOwnerAuthorization, OWNER_AUTH_AUDIENCE } from '@/lib/witness/owner-authorization.js';
import { COMMERCIAL_PLANS, COMMERCIAL_ADDONS, MANUAL_OVERRIDE_BILLING_STATUS, PERPETUAL_LICENSE_EXPIRES_AT, ownEntry } from '@/lib/witness/commercial-config.js';

function assertString(value, name, max = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new WitnessLicenseError('MANUAL_OVERRIDE_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
}

// Only a grant with the perpetual-license scope may issue an open-ended license;
// every other manual override is bounded so an explicit far-future expiresAt
// cannot stand in for perpetual issuance.
export const MANUAL_OVERRIDE_MAX_TERM_DAYS = 366;

// A relative expiry (+N[m|h|d]) counts from the Authority clock, the same clock that
// stamps issuance and bounds the term, so all three agree on what "now" is.
function parseExpiry(expiresAt, now) {
  const relative = /^\+(\d+)([mhd])$/.exec(String(expiresAt || ''));
  let ms;
  if (relative) {
    const count = Number(relative[1]);
    const unit = relative[2];
    const milliseconds = unit === 'm' ? count * 60_000 : unit === 'h' ? count * 3_600_000 : count * 86_400_000;
    ms = now.getTime() + milliseconds;
  } else {
    ms = Date.parse(expiresAt);
  }
  if (!Number.isFinite(ms) || !Number.isFinite(new Date(ms).getTime())) {
    throw new WitnessLicenseError('MANUAL_OVERRIDE_EXPIRY_INVALID', 'Manual override expiresAt must be a valid ISO-8601 timestamp or +N[m|h|d].');
  }
  return new Date(ms).toISOString();
}

function assertBoundedTerm(expiresAt, now) {
  const limit = now.getTime() + MANUAL_OVERRIDE_MAX_TERM_DAYS * 86_400_000;
  if (Date.parse(expiresAt) > limit) {
    throw new WitnessLicenseError(
      'MANUAL_OVERRIDE_TERM_TOO_LONG',
      'Manual override expiry may be at most ' + MANUAL_OVERRIDE_MAX_TERM_DAYS + ' days ahead; open-ended licenses require perpetual issuance with the perpetual-license scope.',
      {maxTermDays: MANUAL_OVERRIDE_MAX_TERM_DAYS}
    );
  }
}

export async function issueManualOverride({
  authority,
  ownerAuthorization,
  ownerPublicKeys,
  customerId,
  repoUrl,
  plan = 'free',
  expiresAt,
  free = false,
  perpetual = false,
  addOnIds = []
} = {}) {
  if (!authority || typeof authority.createAndIssueLicense !== 'function') {
    throw new WitnessLicenseError('MANUAL_OVERRIDE_AUTHORITY_INVALID', 'Manual override requires an Authority Core instance.');
  }

  const requestedPlan = free ? 'free' : plan;
  const config = ownEntry(COMMERCIAL_PLANS, requestedPlan);
  if (!config) throw new WitnessLicenseError('LICENSE_PLAN_UNSUPPORTED', 'Unsupported commercial plan "' + requestedPlan + '".');

  assertString(customerId, 'customerId');
  assertString(repoUrl, 'repoUrl');

  const requiredScopes = ['license:issue', 'manual-override'];
  if (perpetual) requiredScopes.push('perpetual-license');
  if (!ownerAuthorization) throw new WitnessLicenseError('OWNER_AUTH_REQUIRED', 'An authenticated owner authorization grant is required.');

  const owner = verifyOwnerAuthorization(ownerAuthorization, {publicKeys: ownerPublicKeys, requiredScopes});

  if (!Array.isArray(addOnIds) || addOnIds.some((id) => typeof id !== 'string' || !ownEntry(COMMERCIAL_ADDONS, id))) {
    throw new WitnessLicenseError(
      'MANUAL_OVERRIDE_ADDON_INVALID',
      'Manual override addOnIds must contain only supported WITNESS commercial add-ons.'
    );
  }
  const uniqueAddOnIds = [...new Set(addOnIds)];
  for (const addOnId of uniqueAddOnIds) {
    if (!COMMERCIAL_ADDONS[addOnId].requiresPlans.includes(requestedPlan)) {
      throw new WitnessLicenseError(
        'LICENSE_ADDON_PLAN_INVALID',
        'Add-on "' + addOnId + '" is not eligible for plan "' + requestedPlan + '".'
      );
    }
  }

  if (perpetual && requestedPlan !== 'enterprise-shield') {
    throw new WitnessLicenseError('PERPETUAL_PLAN_INVALID', 'Perpetual licenses are restricted to enterprise-shield.');
  }

  let normalizedExpiry = PERPETUAL_LICENSE_EXPIRES_AT;
  if (!perpetual) {
    const now = typeof authority.clock === 'function' ? authority.clock() : new Date();
    normalizedExpiry = parseExpiry(expiresAt || '', now);
    assertBoundedTerm(normalizedExpiry, now);
  }

  const licenseId = 'lic_manual_' + crypto.randomUUID();

  const extensions = {
    commercial: {
      billingStatus: MANUAL_OVERRIDE_BILLING_STATUS,
      issuance: 'manual-override',
      ownerSubject: owner.subject,
      plan: requestedPlan
    },
    authority: {
      audience: OWNER_AUTH_AUDIENCE
    }
  };

  if (perpetual) {
    extensions.commercial.perpetual = true;
    extensions.commercial.developerLicense = true;
  }

  if (uniqueAddOnIds.length) {
    extensions.commercial.addOns = uniqueAddOnIds.map((id) => ({
      id,
      features: [...COMMERCIAL_ADDONS[id].features],
      billingType: COMMERCIAL_ADDONS[id].billingType,
      issuance: 'manual-override'
    }));
  }

  if (requestedPlan === 'free') {
    extensions.commercial.freeTier = true;
    extensions.commercial.policy = config.policy;
  }

  const license = await authority.createAndIssueLicense({
    licenseId,
    customerId,
    plan: requestedPlan,
    repoUrl,
    addOnIds: uniqueAddOnIds,
    expiresAt: normalizedExpiry,
    extensions,
    activationMetadata: {
      billingStatus: MANUAL_OVERRIDE_BILLING_STATUS,
      issuance: 'manual-override',
      ownerSubject: owner.subject,
      ownerGrantId: owner.grantId,
      plan: requestedPlan
    },
    ownerAuthorizationUse: {
      grantId: owner.grantId,
      nonce: owner.nonce,
      subject: owner.subject,
      kid: owner.kid
    }
  });

  return {
    owner,
    billingStatus: MANUAL_OVERRIDE_BILLING_STATUS,
    licenseId,
    plan: requestedPlan,
    addOnIds: uniqueAddOnIds,
    repoUrl: license.payload.repoUrl,
    expiresAt: license.payload.expiresAt,
    license
  };
}
