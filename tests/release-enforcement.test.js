import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  evaluateReleaseEnforcement,
  releaseEnforcementExitCode,
  STRICT_RELEASE_GATE_FEATURE
} from '../src/release-enforcement.js';
import { PLAN_FEATURES } from '../src/entitlements.js';
import { createLicenseSigningBytes, WitnessLicenseError } from '../src/license.js';
import { verifyReleaseDecisionProof } from '../src/release-decision-proof.js';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

function resultWithRegression() {
  return {
    summary: { blocked: [] },
    findings: [],
    regressionMemory: {
      status: 'FAIL',
      authorizationRegressions: [{ code: 'REGRESSION-AUTHZ-001' }],
      criticalWorkflowRegressions: [],
      behaviorDrifts: []
    }
  };
}

function signedLicense(privateKey, {
  plan = 'enterprise-shield',
  repoUrl = 'https://github.com/example/acme-app',
  features = PLAN_FEATURES[plan]
} = {}) {
  // Issued now, not on a fixed date: license verification checks expiry against the real clock.
  const now = new Date();
  const payload = {
    licenseId: 'lic_enforcement_test',
    customerId: 'customer_enforcement_test',
    plan,
    repoUrl,
    issuedAt: new Date(now.getTime() - 60_000).toISOString(),
    notBefore: new Date(now.getTime() - 60_000).toISOString(),
    expiresAt: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
    features: [...features],
    status: 'active'
  };
  const envelope = {
    schema: 'witness-license.v1',
    kid: 'enforcement-test-key',
    payload,
    signature: ''
  };
  envelope.signature = crypto.sign(
    null,
    createLicenseSigningBytes(envelope),
    privateKey
  ).toString('base64url');
  return envelope;
}

async function licenseFiles(options = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-release-enforcement-'));
  await fs.writeFile(
    path.join(dir, 'license.json'),
    JSON.stringify(signedLicense(privateKey, options), null, 2)
  );
  await fs.writeFile(
    path.join(dir, 'public.pem'),
    publicKey.export({ type: 'spki', format: 'pem' })
  );
  return { dir, licenseFile: path.join(dir, 'license.json'), publicKeyFile: path.join(dir, 'public.pem') };
}

test('gate defaults to reporting-only and never blocks a Pro-style pipeline', async () => {
  const report = await evaluateReleaseEnforcement(resultWithRegression());
  assert.equal(report.status, 'FAIL');
  assert.equal(report.enforcement.mode, 'reporting-only');
  assert.equal(report.enforcement.decision, 'REPORT');
  assert.equal(releaseEnforcementExitCode(report), 0);
});

test('Enterprise strict mode blocks on REGRESSION-AUTHZ-001 with a signed feature', async () => {
  const fixture = await licenseFiles();
  try {
    const report = await evaluateReleaseEnforcement(resultWithRegression(), {
      strict: true,
      licenseFile: fixture.licenseFile,
      publicKeyFile: fixture.publicKeyFile,
      repoUrl: 'https://github.com/example/acme-app'
    });
    assert.equal(report.status, 'FAIL');
    assert.equal(report.enforcement.mode, 'strict');
    assert.equal(report.enforcement.decision, 'BLOCK');
    assert.equal(report.enforcement.blocked, true);
    assert.equal(report.enforcement.entitlement.plan, 'enterprise-shield');
    assert.equal(report.enforcement.entitlement.feature, STRICT_RELEASE_GATE_FEATURE);
    assert.equal(releaseEnforcementExitCode(report, { strict: true }), 10);
  } finally {
    await fs.rm(fixture.dir, { recursive: true, force: true });
  }
});

test('strict mode rejects a license whose signed plan lacks strict-release-gate', async () => {
  const fixture = await licenseFiles({ plan: 'pro' });
  try {
    await assert.rejects(
      evaluateReleaseEnforcement(resultWithRegression(), {
        strict: true,
        licenseFile: fixture.licenseFile,
        publicKeyFile: fixture.publicKeyFile,
        repoUrl: 'https://github.com/example/acme-app'
      }),
      (error) => error instanceof WitnessLicenseError &&
        error.code === 'LICENSE_FEATURE_NOT_ENTITLED' &&
        error.details?.missingFeatures?.includes(STRICT_RELEASE_GATE_FEATURE)
    );
  } finally {
    await fs.rm(fixture.dir, { recursive: true, force: true });
  }
});


test('strict enforcement emits a signed decision artifact and blocks REVIEW fail-closed', async () => {
  const fixture = await licenseFiles();
  const { publicKey } = await (async () => {
    const pem = await fs.readFile(fixture.publicKeyFile, 'utf8');
    return { publicKey: pem };
  })();
  try {
    const signing = crypto.generateKeyPairSync('ed25519');
    const report = await evaluateReleaseEnforcement(
      {
        runId: 'run-enforcement-proof',
        repository: {git: {head: 'head-enforcement-proof'}},
        summary: {blocked: []},
        findings: [],
        regressionMemory: {
          status: 'REVIEW',
          authorizationRegressions: [],
          criticalWorkflowRegressions: [],
          behaviorDrifts: [{key: 'guest|/dashboard'}]
        },
        coverage: {routeCoverage: 0.42}
      },
      {
        strict: true,
        licenseFile: fixture.licenseFile,
        publicKeyFile: fixture.publicKeyFile,
        repoUrl: 'https://github.com/example/acme-app',
        decisionSigner: {
          kid: 'decision-enforcement-test',
          sign(bytes) {
            return crypto.sign(null, bytes, signing.privateKey).toString('base64url');
          }
        },
        // A signed decision names the evidence bundle it was made over.
        evidence: {evidenceSha256: 'e'.repeat(64), resultSha256: 'f'.repeat(64)}
      }
    );

    assert.equal(report.decision, 'BLOCK');
    assert.equal(report.enforcement.blocked, true);
    assert.equal(releaseEnforcementExitCode(report, {strict:true}), 10);
    assert.equal(report.decisionProof.schema, 'witness-release-decision.v1');
    assert.equal(report.decisionProof.decision, 'BLOCK');
    assert.equal(report.decisionProof.source.runId, 'run-enforcement-proof');
    assert.equal(report.decisionProof.source.repositoryHead, 'head-enforcement-proof');
    assert.equal(report.decisionProof.source.evidenceSha256, 'e'.repeat(64));
    assert.equal(report.decisionProof.source.resultSha256, 'f'.repeat(64));

    const verification = verifyReleaseDecisionProof(report.decisionProof, {
      publicKeys: {'decision-enforcement-test': signing.publicKey.export({type:'spki',format:'pem'})}
    });
    assert.equal(verification.valid, true);
    assert.equal(verification.authenticated, true);
  } finally {
    await fs.rm(fixture.dir, { recursive: true, force: true });
  }
});

test('strict enforcement refuses to sign a decision that does not name its evidence bundle', async () => {
  const fixture = await licenseFiles();
  try {
    const signing = crypto.generateKeyPairSync('ed25519');
    await assert.rejects(
      evaluateReleaseEnforcement(
        {...resultWithRegression(), runId: 'run-unnamed-evidence', repository: {git: {head: 'head-unnamed-evidence'}}},
        {
          strict: true,
          licenseFile: fixture.licenseFile,
          publicKeyFile: fixture.publicKeyFile,
          repoUrl: 'https://github.com/example/acme-app',
          decisionSigner: {
            kid: 'decision-enforcement-test',
            sign: (bytes) => crypto.sign(null, bytes, signing.privateKey).toString('base64url')
          }
        }
      ),
      /must name the evidence bundle it decided on/
    );
  } finally {
    await fs.rm(fixture.dir, { recursive: true, force: true });
  }
});
