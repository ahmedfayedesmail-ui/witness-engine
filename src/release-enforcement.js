import { evaluateReleaseGate } from './release-gate.js';
import { authorizeFeatures } from './entitlements.js';

export const STRICT_RELEASE_GATE_FEATURE = 'strict-release-gate';
export const RELEASE_ENFORCEMENT_SCHEMA = 'witness-release-enforcement.v1';

export async function evaluateReleaseEnforcement(result, {
  strict = false,
  failOnMedium = false,
  minRouteCoverage = null,
  licenseFile = null,
  publicKeyFile = null,
  repoPath = process.cwd(),
  repoUrl = null
} = {}) {
  const gate = evaluateReleaseGate(result, {
    mode: strict ? 'strict' : 'reporting',
    failOnMedium,
    minRouteCoverage
  });

  if (!strict) {
    return {
      schema: RELEASE_ENFORCEMENT_SCHEMA,
      ...gate,
      enforcement: {
        mode: 'reporting-only',
        decision: 'REPORT',
        blocked: false,
        entitlement: null
      }
    };
  }

  const entitlement = await authorizeFeatures({
    features: [STRICT_RELEASE_GATE_FEATURE],
    licenseFile,
    publicKeyFile,
    repoPath,
    repoUrl,
    operation: 'release-gate'
  });

  const shouldBlock = gate.status === 'FAIL' || gate.status === 'BLOCKED';

  return {
    schema: RELEASE_ENFORCEMENT_SCHEMA,
    ...gate,
    enforcement: {
      mode: 'strict',
      decision: shouldBlock ? 'BLOCK' : 'ALLOW',
      blocked: shouldBlock,
      entitlement: {
        plan: entitlement.plan,
        feature: STRICT_RELEASE_GATE_FEATURE,
        repositoryUrl: entitlement.repoUrl,
        licenseId: entitlement.licenseId,
        kid: entitlement.kid
      }
    }
  };
}

export function releaseEnforcementExitCode(result, { strict = false } = {}) {
  if (!strict) return 0;
  if (result?.status === 'PASS') return 0;
  if (result?.status === 'REVIEW') return 9;
  if (result?.status === 'BLOCKED') return 12;
  if (result?.status === 'FAIL') return 10;
  return 2;
}
