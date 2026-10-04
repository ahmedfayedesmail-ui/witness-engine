import crypto from 'node:crypto';
import { WitnessLicenseError } from '../../src/license.js';
import { verifyOwnerAuthorization, OWNER_AUTH_AUDIENCE } from '../../src/owner-authorization.js';
import { COMMERCIAL_PLANS, COMMERCIAL_ADDONS, MANUAL_OVERRIDE_BILLING_STATUS, PERPETUAL_LICENSE_EXPIRES_AT } from '../../src/commercial-config.js';

function assertString(value, name, max = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new WitnessLicenseError('MANUAL_OVERRIDE_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
}

function parseExpiry(expiresAt) {
  const relative = /^\+(\d+)([mhd])$/.exec(String(expiresAt || ''));
  if (relative) {
    const count = Number(relative[1]);
    const unit = relative[2];
    const milliseconds = unit === 'm' ? count * 60_000 : unit === 'h' ? count * 3_600_000 : count * 86_400_000;
    return new Date(Date.now() + milliseconds).toISOString();
  }
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) {
    throw new WitnessLicenseError('MANUAL_OVERRIDE_EXPIRY_INVALID', 'Manual override expiresAt must be a valid ISO-8601 timestamp.');
  }
  return new Date(ms).toISOString();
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
  if (!authority || typeof authority.createLicense !== 'function' ||
      typeof authority.applyEvent !== 'function' || typeof authority.issueLicense !== 'function') {
    throw new WitnessLicenseError('MANUAL_OVERRIDE_AUTHORITY_INVALID', 'Manual override requires an Authority Core instance.');
  }

  const requestedPlan = free ? 'free' : plan;
  const config = COMMERCIAL_PLANS[requestedPlan];
  if (!config) throw new WitnessLicenseError('LICENSE_PLAN_UNSUPPORTED', 'Unsupported commercial plan "' + requestedPlan + '".');

  assertString(customerId, 'customerId');
  assertString(repoUrl, 'repoUrl');

  const requiredScopes = ['license:issue', 'manual-override'];
  if (perpetual) requiredScopes.push('perpetual-license');
  if (!ownerAuthorization) throw new WitnessLicenseError('OWNER_AUTH_REQUIRED', 'An authenticated owner authorization grant is required.');

  const owner = verifyOwnerAuthorization(ownerAuthorization, {publicKeys: ownerPublicKeys, requiredScopes});

  if (!Array.isArray(addOnIds) || addOnIds.some((id) => typeof id !== 'string' || !COMMERCIAL_ADDONS[id])) {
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

  const normalizedExpiry = perpetual
    ? PERPETUAL_LICENSE_EXPIRES_AT
    : parseExpiry(expiresAt || '');

  const licenseId = 'lic_manual_' + crypto.randomUUID();

  await authority.createLicense({
    licenseId,
    customerId,
    plan: requestedPlan,
    repoUrl
  });

  await authority.applyEvent(licenseId, 'activate', {
    metadata: {
      billingStatus: MANUAL_OVERRIDE_BILLING_STATUS,
      issuance: 'manual-override',
      ownerSubject: owner.subject,
      ownerGrantId: owner.grantId,
      plan: requestedPlan
    }
  });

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

  const license = await authority.issueLicense(licenseId, {
    expiresAt: normalizedExpiry,
    extensions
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
