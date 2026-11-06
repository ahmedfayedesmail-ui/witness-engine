import { evaluateReleaseGate } from './release-gate.js';
import { authorizeFeatures } from './entitlements.js';
import { buildReleaseDecisionProof, signReleaseDecisionProof, writeReleaseDecisionProof } from './release-decision-proof.js';

export const STRICT_RELEASE_GATE_FEATURE = 'strict-release-gate';
export const RELEASE_ENFORCEMENT_SCHEMA = 'witness-release-enforcement.v1';

export async function evaluateReleaseEnforcement(result, {
  strict = false,
  failOnMedium = false,
  minRouteCoverage = null,
  licenseFile = null,
  publicKeyFile = null,
  repoPath = process.cwd(),
  repoUrl = null,
  decisionProofFile = null,
  decisionSigner = null,
  evidence = null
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

  const shouldBlock = strict ? gate.status !== 'PASS' : gate.status === 'FAIL' || gate.status === 'BLOCKED';

  const enforcement = {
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
  };

  if (decisionProofFile && !decisionSigner) {
    throw new Error('Release decision proof output requires an Ed25519 decision signer.');
  }
  // A signed decision names the evidence bundle it was made over, not only the run id and repository head.
  if ((decisionProofFile || decisionSigner) && !evidence) {
    throw new Error('A signed release decision must name the evidence bundle it decided on (evidenceSha256 and resultSha256).');
  }

  const decisionProof = decisionProofFile || decisionSigner
    ? await signReleaseDecisionProof(
      buildReleaseDecisionProof({
        result,
        gate,
        enforcement,
        license: entitlement,
        strict: true,
        evidence
      }),
      {signer: decisionSigner}
    )
    : null;

  if (decisionProofFile && !decisionProof) {
    throw new Error('Release decision proof output was requested but could not be finalized.');
  }
  if (decisionProofFile) {
    await writeReleaseDecisionProof(decisionProofFile, decisionProof);
  }

  return {
    schema: RELEASE_ENFORCEMENT_SCHEMA,
    ...gate,
    enforcement,
    decision: shouldBlock ? 'BLOCK' : 'PASS',
    decisionProof
  };
}

export function releaseEnforcementExitCode(result, { strict = false } = {}) {
  if (!strict) return 0;
  if (result?.status === 'PASS') return 0;
  if (result?.status === 'REVIEW') return strict ? 10 : 9;
  if (result?.status === 'BLOCKED') return 12;
  if (result?.status === 'FAIL') return 10;
  return 2;
}
