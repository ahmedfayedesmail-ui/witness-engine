import { readLicenseFile, loadTrustedLicensePublicKeys, assertLicenseTrust, resolveRepositoryUrl, assertValidLicense, WitnessLicenseError } from './license.js';
import { COMMERCIAL_PLANS, PLAN_FEATURES, COMMERCIAL_ADDONS, ownEntry } from './commercial-config.js';

export { COMMERCIAL_PLANS, PLAN_FEATURES, COMMERCIAL_ADDONS };
export const FEATURE_NAMES = Object.freeze(Object.values(PLAN_FEATURES).flat().filter((value, index, all) => all.indexOf(value) === index));

function unique(values) {
  return [...new Set((values || []).map(String))];
}

export function assertCommercialPlanEntitlements(verifiedLicense) {
  const expected = ownEntry(PLAN_FEATURES, verifiedLicense?.plan);
  if (!expected) {
    throw new WitnessLicenseError(
      'LICENSE_PLAN_UNSUPPORTED',
      'License plan "' + String(verifiedLicense?.plan || '') + '" is not supported by this WITNESS entitlement contract.'
    );
  }

  const actual = unique(verifiedLicense.features).sort();
  const expectedSorted = [...expected].sort();
  const exactMatch = actual.length === expectedSorted.length && actual.every((feature, index) => feature === expectedSorted[index]);

  if (!exactMatch) {
    throw new WitnessLicenseError(
      'LICENSE_PLAN_ENTITLEMENTS_INVALID',
      'License features do not exactly match the signed commercial entitlement contract for plan "' + verifiedLicense.plan + '".',
      {plan: verifiedLicense.plan, expectedFeatures: expectedSorted, actualFeatures: actual}
    );
  }

  return verifiedLicense;
}

const DEEP_BEHAVIOR_PLAN_FEATURES = Object.freeze({
  free: Object.freeze([]),
  pro: Object.freeze([
    'behavioral-causality',
    'behavioral-archaeology',
    'counterfactual-basic',
    'impossible-state-basic'
  ]),
  'enterprise-shield': Object.freeze([
    'behavioral-causality-full',
    'behavioral-archaeology-deep',
    'counterfactual-full',
    'impossible-state-full'
  ])
});

export function requiredFeaturesForScan({ plan = null, personas = [], businessTruth = [] } = {}) {
  const required = new Set(['full-scan']);
  for (const feature of ownEntry(DEEP_BEHAVIOR_PLAN_FEATURES, plan) || []) required.add(feature);
  if (Array.isArray(personas) && personas.length > 1) required.add('multi-persona-collision');
  if (Array.isArray(businessTruth) && businessTruth.some((check) =>
    String(check?.api?.observation?.mode || 'same-origin').toLowerCase() === 'cross-origin'
  )) required.add('cross-origin-observation');
  return [...required];
}

export async function authorizeDeepCapability({
  licenseFile = null,
  publicKeyFile = null,
  repoPath = process.cwd(),
  repoUrl = null
} = {}) {
  const core = await authorizeFeatures({
    features: ['full-scan'],
    licenseFile,
    publicKeyFile,
    repoPath,
    repoUrl
  });

  const deepFeatures = ownEntry(DEEP_BEHAVIOR_PLAN_FEATURES, core.plan) || [];
  if (!deepFeatures.length) {
    throw new WitnessLicenseError(
      'LICENSE_FEATURE_NOT_ENTITLED',
      'The selected plan does not include Deep Behavioral Intelligence.'
    );
  }

  const verified = await authorizeFeatures({
    features: deepFeatures,
    licenseFile,
    publicKeyFile,
    repoPath,
    repoUrl
  });

  return {
    ...verified,
    deepFeatures: [...deepFeatures]
  };
}

export function assertCommercialPolicy(verifiedLicense, { operation = 'scan' } = {}) {
  const config = ownEntry(COMMERCIAL_PLANS, verifiedLicense?.plan);
  if (!config) {
    throw new WitnessLicenseError(
      'LICENSE_PLAN_UNSUPPORTED',
      'License plan "' + String(verifiedLicense?.plan || '') + '" is not supported by this WITNESS commercial configuration.'
    );
  }

  // A saved session shows what a signed-in user sees; Free runs signed-out personas only.
  if (operation === 'signed-in-persona' && !config.policy.signedInPersonas) {
    const plans = Object.values(COMMERCIAL_PLANS).filter((plan) => plan.policy.signedInPersonas && plan.availability === 'available').map((plan) => plan.displayName);
    throw new WitnessLicenseError('LICENSE_FEATURE_NOT_ENTITLED', 'Scanning with a saved session (signed-in personas) needs the ' + plans.join(' or ') + ' plan; the ' + config.displayName + ' plan runs signed-out personas only.');
  }

  if (operation === 'collision' && !config.policy.collision) {
    throw new WitnessLicenseError('LICENSE_FEATURE_NOT_ENTITLED', 'The selected plan does not include persona-collision analysis.', {missingFeatures:['multi-persona-collision']});
  }

  if (operation === 'dashboard' && !config.policy.evidenceDashboard) {
    throw new WitnessLicenseError('LICENSE_FEATURE_NOT_ENTITLED', 'The selected plan does not include the Evidence Dashboard.', {missingFeatures:['evidence-dashboard']});
  }

  return verifiedLicense;
}

export function assertCommercialAddOnEntitlement(verifiedLicense, addOnId) {
  const addOn = ownEntry(COMMERCIAL_ADDONS, addOnId);
  if (!addOn) {
    throw new WitnessLicenseError(
      'LICENSE_ADDON_UNSUPPORTED',
      'Add-on "' + String(addOnId || '') + '" is not supported by this WITNESS commercial contract.'
    );
  }

  if (!addOn.requiresPlans.includes(verifiedLicense?.plan)) {
    throw new WitnessLicenseError(
      'LICENSE_ADDON_PLAN_INVALID',
      'Add-on "' + addOnId + '" requires an eligible WITNESS plan.',
      {addOnId, requiredPlans: [...addOn.requiresPlans], actualPlan: verifiedLicense?.plan || null}
    );
  }

  const declared = verifiedLicense?.commercialAddOns || verifiedLicense?.extensions?.commercial?.addOns || [];
  const entries = Array.isArray(declared) ? declared : [];
  const match = entries.find((entry) => entry && entry.id === addOnId);
  if (!match) {
    throw new WitnessLicenseError(
      'LICENSE_ADDON_NOT_ENTITLED',
      'License does not include the "' + addOnId + '" add-on.',
      {missingAddOn: addOnId}
    );
  }

  const actualFeatures = unique(match.features).sort();
  const expectedFeatures = [...addOn.features].sort();
  const exact = actualFeatures.length === expectedFeatures.length &&
    actualFeatures.every((feature, index) => feature === expectedFeatures[index]);

  if (!exact) {
    throw new WitnessLicenseError(
      'LICENSE_ADDON_ENTITLEMENTS_INVALID',
      'Add-on features do not exactly match the signed commercial add-on contract.',
      {addOnId, expectedFeatures, actualFeatures}
    );
  }

  return addOn;
}

// `witness protect` is part of Enterprise Shield release governance: the strict-release-gate entitlement authorizes it.
// The Protection Engine add-on is no longer sold; a licence that carries it is an Enterprise Shield licence and passes
// the same check. The returned shape is the one buildProtectionEngineProof records.
export async function authorizeProtectionEngine({
  licenseFile = null,
  publicKeyFile = null,
  repoPath = process.cwd(),
  repoUrl = null
} = {}) {
  const verified = await authorizeFeatures({features: ['strict-release-gate'], licenseFile, publicKeyFile, repoPath, repoUrl});
  return {
    ...verified,
    addOnId: 'protection-engine',
    addOn: COMMERCIAL_ADDONS['protection-engine'],
    commercialAddOns: verified.extensions?.commercial?.addOns || []
  };
}

export async function authorizeAddOn({
  addOnId,
  licenseFile = null,
  publicKeyFile = null,
  repoPath = process.cwd(),
  repoUrl = null
} = {}) {
  if (!ownEntry(COMMERCIAL_ADDONS, addOnId)) {
    throw new WitnessLicenseError(
      'LICENSE_ADDON_UNSUPPORTED',
      'Add-on "' + String(addOnId || '') + '" is not supported by this WITNESS commercial contract.'
    );
  }

  const resolvedLicenseFile = licenseFile || process.env.WITNESS_LICENSE_FILE;
  if (!resolvedLicenseFile) {
    throw new WitnessLicenseError(
      'LICENSE_REQUIRED',
      'A signed WITNESS license is required for this add-on.'
    );
  }

  const license = await readLicenseFile(resolvedLicenseFile);
  const {publicKeys, trust} = await loadTrustedLicensePublicKeys({
    filePath: publicKeyFile || null,
    kid: license?.kid
  });
  const binding = repoUrl || await resolveRepositoryUrl(repoPath);
  const verified = assertLicenseTrust(assertCommercialPlanEntitlements(assertValidLicense(license, {
    publicKeys,
    repoUrl: binding
  })), trust);

  const addOn = assertCommercialAddOnEntitlement({
    ...verified,
    commercialAddOns: verified.extensions?.commercial?.addOns || []
  }, addOnId);

  return {
    ...verified,
    addOnId,
    addOn,
    commercialAddOns: verified.extensions?.commercial?.addOns || []
  };
}

export async function authorizeFeatures({
  features = [],
  licenseFile = null,
  publicKeyFile = null,
  repoPath = process.cwd(),
  repoUrl = null,
  operation = 'scan'
} = {}) {
  const requiredFeatures = unique(features);
  if (!requiredFeatures.length) {
    throw new WitnessLicenseError('LICENSE_FEATURE_INVALID', 'At least one commercial feature is required.');
  }

  const resolvedLicenseFile = licenseFile || process.env.WITNESS_LICENSE_FILE;
  if (!resolvedLicenseFile) {
    throw new WitnessLicenseError(
      'LICENSE_REQUIRED',
      'A signed WITNESS license is required for this feature. Supply --license <file> or WITNESS_LICENSE_FILE.'
    );
  }

  const license = await readLicenseFile(resolvedLicenseFile);
  const {publicKeys, trust} = await loadTrustedLicensePublicKeys({
    filePath: publicKeyFile || null,
    kid: license?.kid
  });
  const binding = repoUrl || await resolveRepositoryUrl(repoPath);
  const verified = assertLicenseTrust(assertCommercialPlanEntitlements(assertValidLicense(license, {
    publicKeys,
    repoUrl: binding,
    requiredFeatures
  })), trust);

  return {
    ...assertCommercialPolicy(verified, {operation}),
    requiredFeatures
  };
}
