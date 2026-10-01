import { readLicenseFile, loadLicensePublicKeys, resolveRepositoryUrl, assertValidLicense, WitnessLicenseError } from './license.js';
import { COMMERCIAL_PLANS, PLAN_FEATURES } from './commercial-config.js';

export { COMMERCIAL_PLANS, PLAN_FEATURES };
export const FEATURE_NAMES = Object.freeze(Object.values(PLAN_FEATURES).flat().filter((value, index, all) => all.indexOf(value) === index));

function unique(values) {
  return [...new Set((values || []).map(String))];
}

export function assertCommercialPlanEntitlements(verifiedLicense) {
  const expected = PLAN_FEATURES[verifiedLicense?.plan];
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

export function requiredFeaturesForScan({ personas = [], businessTruth = [] } = {}) {
  const required = new Set(['full-scan']);
  if (Array.isArray(personas) && personas.length > 1) required.add('multi-persona-collision');
  if (Array.isArray(businessTruth) && businessTruth.some((check) =>
    String(check?.api?.observation?.mode || 'same-origin').toLowerCase() === 'cross-origin'
  )) required.add('cross-origin-observation');
  return [...required];
}

export function assertCommercialPolicy(verifiedLicense, { operation = 'scan', repositoryVisibility = null } = {}) {
  const config = COMMERCIAL_PLANS[verifiedLicense?.plan];
  if (!config) {
    throw new WitnessLicenseError(
      'LICENSE_PLAN_UNSUPPORTED',
      'License plan "' + String(verifiedLicense?.plan || '') + '" is not supported by this WITNESS commercial configuration.'
    );
  }

  if (config.policy.repositoryVisibility === 'public' && repositoryVisibility === 'private') {
    throw new WitnessLicenseError(
      'LICENSE_REPOSITORY_VISIBILITY_UNSUPPORTED',
      'The free plan requires a public repository.'
    );
  }

  if (operation === 'collision' && !config.policy.collision) {
    throw new WitnessLicenseError('LICENSE_FEATURE_NOT_ENTITLED', 'The selected plan does not include persona-collision analysis.', {missingFeatures:['multi-persona-collision']});
  }

  if (operation === 'dashboard' && !config.policy.evidenceDashboard) {
    throw new WitnessLicenseError('LICENSE_FEATURE_NOT_ENTITLED', 'The selected plan does not include the Evidence Dashboard.', {missingFeatures:['evidence-dashboard']});
  }

  return verifiedLicense;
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
  const publicKeys = await loadLicensePublicKeys({
    filePath: publicKeyFile || null,
    kid: license?.kid
  });
  const binding = repoUrl || await resolveRepositoryUrl(repoPath);
  const verified = assertCommercialPlanEntitlements(assertValidLicense(license, {
    publicKeys,
    repoUrl: binding,
    requiredFeatures
  }));

  return {
    ...assertCommercialPolicy(verified, {operation}),
    requiredFeatures
  };
}
