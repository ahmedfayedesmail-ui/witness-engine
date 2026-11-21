import crypto from 'node:crypto';
import { createLicenseSigningBytes, normalizeRepositoryUrl, validateLicenseEnvelope, WitnessLicenseError } from './license.js';
import { COMMERCIAL_ADDONS, PLAN_FEATURES, ownEntry } from './commercial-config.js';
import { UNLICENSED_DEV } from './trust-roots.js';

export const DEV_LICENSE_MAX_DAYS = 90;

// Mints a development license for local testing of any plan. It is signed with a throwaway
// key (the private key is discarded), marked extensions.development=true and billingStatus
// UNLICENSED-DEV, and is accepted only when WITNESS_UNLICENSED_DEV=1. No Authority record,
// order, payment or revenue is created.
export function createDevelopmentLicense({plan = 'enterprise-shield', repoUrl, addOnIds = [], days = 30, now = new Date()} = {}) {
  const features = ownEntry(PLAN_FEATURES, plan);
  if (!features) throw new WitnessLicenseError('LICENSE_PLAN_UNSUPPORTED', 'Unsupported commercial plan "' + String(plan) + '".');
  if (!Number.isInteger(days) || days < 1 || days > DEV_LICENSE_MAX_DAYS) {
    throw new WitnessLicenseError('DEV_LICENSE_TERM_INVALID', 'Development licenses last 1 to ' + DEV_LICENSE_MAX_DAYS + ' days.');
  }
  const ids = [...new Set(Array.isArray(addOnIds) ? addOnIds : [])].sort();
  for (const id of ids) {
    const addOn = ownEntry(COMMERCIAL_ADDONS, id);
    if (!addOn || !addOn.requiresPlans.includes(plan)) {
      throw new WitnessLicenseError('LICENSE_ADDON_PLAN_INVALID', 'Add-on "' + String(id) + '" is not available for plan "' + plan + '".');
    }
  }
  const {publicKey, privateKey} = crypto.generateKeyPairSync('ed25519');
  const kid = 'dev-' + crypto.randomBytes(6).toString('hex');
  const issuedAt = new Date(now.getTime() - 60_000).toISOString();
  const payload = {
    licenseId: 'lic_dev_' + crypto.randomUUID(),
    customerId: 'unlicensed-dev',
    plan,
    repoUrl: normalizeRepositoryUrl(repoUrl),
    issuedAt,
    notBefore: issuedAt,
    expiresAt: new Date(now.getTime() + days * 86_400_000).toISOString(),
    features: [...features],
    status: 'active',
    extensions: {
      development: true,
      commercial: {
        billingStatus: UNLICENSED_DEV,
        issuance: 'development',
        notForSale: true,
        ...(ids.length ? {addOns: ids.map((id) => ({id, features: [...COMMERCIAL_ADDONS[id].features], billingType: COMMERCIAL_ADDONS[id].billingType, issuance: 'development'}))} : {})
      }
    }
  };
  const envelope = {schema: 'witness-license.v1', kid, payload, signature: ''};
  envelope.signature = crypto.sign(null, createLicenseSigningBytes(envelope), privateKey).toString('base64url');
  validateLicenseEnvelope(envelope);
  return {license: envelope, publicKeyPem: publicKey.export({type: 'spki', format: 'pem'}), kid};
}
