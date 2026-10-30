import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createReleaseDecisionSigningBytes, verifyReleaseDecisionProof } from '../src/release-decision-proof.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { PLAN_FEATURES } from '../src/entitlements.js';
import { COMMERCIAL_ADDONS, COMMERCIAL_PLANS } from '../src/commercial-config.js';
import { createLicenseSigningBytes, LICENSE_EXIT_CODE } from '../src/license.js';
import {
  getLicenseExpiryWarning,
  WITNESS_SUPPORT_EMAIL
} from '../src/license-support.js';
import { writeSignedBundle } from './support/signed-bundle.mjs';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

const execFileAsync = promisify(execFile);

test('commercial pricing and Deep Behavioral tier contract match the current product positioning', () => {
  assert.equal(COMMERCIAL_PLANS.free.priceUsd, 0);
  assert.equal(COMMERCIAL_PLANS.pro.priceUsd, 499);
  assert.equal(COMMERCIAL_PLANS['enterprise-shield'].priceUsd, 1499);
  assert.equal(COMMERCIAL_ADDONS['protection-engine'].priceUsd, 999);

  assert.deepEqual(COMMERCIAL_PLANS.free.features, [
    'full-scan',
    'auto-generation'
  ]);

  assert.deepEqual(COMMERCIAL_PLANS.pro.features, [
    'full-scan',
    'auto-generation',
    'behavioral-causality',
    'behavioral-archaeology',
    'counterfactual-basic',
    'impossible-state-basic'
  ]);

  assert.deepEqual(COMMERCIAL_PLANS['enterprise-shield'].features, [
    'full-scan',
    'auto-generation',
    'behavioral-causality-full',
    'behavioral-archaeology-deep',
    'counterfactual-full',
    'impossible-state-full',
    'multi-persona-collision',
    'evidence-dashboard',
    'cross-origin-observation',
    'strict-release-gate'
  ]);

  assert.equal(COMMERCIAL_ADDONS['protection-engine'].billingType, 'one-time');
  assert.deepEqual(COMMERCIAL_ADDONS['protection-engine'].requiresPlans, ['enterprise-shield']);
});

function signedLicense({privateKey, repoUrl, plan='pro', expiresAt, features=PLAN_FEATURES[plan]}) {
  // Issued now, not on a fixed date: license verification checks expiry against the real clock.
  const now = new Date();
  const payload = {
    licenseId: 'lic_cli_contract_test',
    customerId: 'customer_cli_contract_test',
    plan,
    repoUrl,
    issuedAt: new Date(now.getTime() - 60_000).toISOString(),
    notBefore: new Date(now.getTime() - 60_000).toISOString(),
    expiresAt: expiresAt || new Date(now.getTime() + 30 * 86_400_000).toISOString(),
    features: [...features],
    status: 'active'
  };
  const envelope = {schema:'witness-license.v1',kid:'cli-contract-key',payload,signature:''};
  envelope.signature = crypto.sign(null, createLicenseSigningBytes(envelope), privateKey).toString('base64url');
  return envelope;
}

test('Authority CLI exposes the signed Protection Engine add-on issuance surface', async () => {
  const result = await execFileAsync(
    process.execPath,
    ['./bin/witness-auth.js'],
    {cwd:path.resolve('.')}
  ).catch((error) => error);
  assert.equal(result.code, 2);
  assert.match(result.stdout, /--addon protection-engine/);
});

test('0.9.1 CLI help exposes the Protection Engine surface', async () => {
  const result = await execFileAsync(
    process.execPath,
    ['./bin/witness.js', '--help'],
    {cwd:path.resolve('.')}
  );
  assert.match(result.stdout, /witness protect --bundle <witness-run-dir>/);
  assert.match(result.stdout, /--decision-public-key <pem>/);
});

test('0.9.1 CLI help exposes the local-target contract', async () => {
  const result = await execFileAsync(process.execPath, ['./bin/witness.js', '--help'], {cwd:path.resolve('.')});
  assert.match(result.stdout, /WITNESS Engine v0\.9\.1/);
  assert.match(result.stdout, /--local\s+Explicitly allow local\/private dev targets/);
  assert.match(result.stdout, /--allow-private-origin\s+Explicitly allow local\/private dev targets/);
});

test('strict gate CLI writes and independently verifies a signed release decision artifact', async () => {
  const licenseKeys = crypto.generateKeyPairSync('ed25519');
  const decisionKeys = crypto.generateKeyPairSync('ed25519');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-cli-decision-proof-'));

  try {
    const licenseFile = path.join(dir, 'license.json');
    const licensePublicKeyFile = path.join(dir, 'license-public.pem');
    const decisionKeyFile = path.join(dir, 'decision-private.pem');
    const decisionPublicKeyFile = path.join(dir, 'decision-public.pem');
    const decisionFile = path.join(dir, 'release-decision.json');

    await fs.writeFile(licenseFile, JSON.stringify(
      signedLicense({
        privateKey: licenseKeys.privateKey,
        repoUrl: 'https://github.com/ahmedfayedesmail-ui/witness-engine',
        plan: 'enterprise-shield',
        features: PLAN_FEATURES['enterprise-shield']
      }),
      null,
      2
    ));
    await fs.writeFile(licensePublicKeyFile, licenseKeys.publicKey.export({type:'spki',format:'pem'}));
    await fs.writeFile(decisionKeyFile, decisionKeys.privateKey.export({type:'pkcs8',format:'pem'}), {mode:0o600});
    await fs.writeFile(decisionPublicKeyFile, decisionKeys.publicKey.export({type:'spki',format:'pem'}));
    // Strict mode reads result.json only from a publisher-signed bundle that binds it.
    const { bundleDir, publicKeyFile: evidencePublicKeyFile } = await writeSignedBundle(path.join(dir, 'witness-run'), {
      runId: 'run-cli-decision-proof',
      repository: {git: {head: 'head-cli-decision-proof'}},
      summary: {blocked: []},
      findings: [],
      regressionMemory: {
        status: 'FAIL',
        authorizationRegressions: [{
          code: 'REGRESSION-AUTHZ-001',
          severity: 'high',
          persona: 'guest',
          route: '/admin'
        }],
        criticalWorkflowRegressions: [],
        behaviorDrifts: []
      }
    });

    await assert.rejects(
      execFileAsync(
        process.execPath,
        [
          path.resolve('./bin/witness.js'),
          'gate',
          '--bundle', bundleDir,
          '--evidence-public-key', evidencePublicKeyFile,
          '--strict',
          '--license', licenseFile,
          '--license-public-key', licensePublicKeyFile,
          '--repo-url', 'https://github.com/ahmedfayedesmail-ui/witness-engine',
          '--decision-proof', decisionFile,
          '--decision-signing-key', decisionKeyFile,
          '--decision-signing-key-id', 'cli-decision-key'
        ],
        {cwd: path.resolve('.')}
      ),
      (error) => Number(error?.code) === 10
    );

    const decision = JSON.parse(await fs.readFile(decisionFile, 'utf8'));
    assert.equal(decision.schema, 'witness-release-decision.v1');
    assert.equal(decision.source.runId, 'run-cli-decision-proof');
    assert.equal(decision.source.repositoryHead, 'head-cli-decision-proof');
    assert.equal(decision.decision, 'BLOCK');
    assert.equal(decision.regressions.authorization[0].code, 'REGRESSION-AUTHZ-001');

    const directVerification = verifyReleaseDecisionProof(decision, {
      publicKeys: {
        'cli-decision-key': decisionKeys.publicKey.export({type:'spki',format:'pem'})
      }
    });

    assert.equal(directVerification.valid, true);

    const verification = await execFileAsync(
      process.execPath,
      [
        path.resolve('./bin/witness.js'),
        'proof',
        'decision-verify',
        '--input', decisionFile,
        '--decision-public-key', decisionPublicKeyFile
      ],
      {cwd: path.resolve('.')}
    );
    const verificationOutput = JSON.parse(verification.stdout);
    assert.equal(verificationOutput.valid, true);
    assert.equal(verificationOutput.authenticated, true);
  } finally {
    await fs.rm(dir, {recursive:true,force:true});
  }
});

test('license expiry warning is emitted only inside the seven-day window', () => {
  const now = new Date('2026-10-01T00:00:00.000Z');
  assert.match(
    getLicenseExpiryWarning('2026-10-07T23:59:59.000Z', {now}),
    /License lease expires in 7 days/
  );
  assert.equal(
    getLicenseExpiryWarning('2026-10-09T00:00:00.000Z', {now}),
    null
  );
  assert.equal(
    getLicenseExpiryWarning('2026-10-01T00:00:00.000Z', {now}),
    null
  );
});

test('Pro collision access produces the customer-facing Enterprise Shield notice and exit 13', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-cli-contract-repo-'));
  const filesDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-cli-contract-files-'));
  try {
    await execFileAsync('git', ['init', '-q'], {cwd:repoDir});
    await execFileAsync('git', ['remote', 'add', 'origin', 'https://github.com/ahmedfayedesmail-ui/witness-engine.git'], {cwd:repoDir});

    const licenseFile = path.join(filesDir, 'license.json');
    const publicKeyFile = path.join(filesDir, 'public.pem');
    const inputFile = path.join(filesDir, 'result.json');
    await fs.writeFile(licenseFile, JSON.stringify(
      signedLicense({privateKey, repoUrl:'https://github.com/ahmedfayedesmail-ui/witness-engine'}),
      null,
      2
    ));
    await fs.writeFile(publicKeyFile, publicKey.export({type:'spki',format:'pem'}));
    await fs.writeFile(inputFile, JSON.stringify({pages:[],stateModel:{}}));

    await assert.rejects(
      execFileAsync(
        process.execPath,
        [path.resolve('./bin/witness.js'), 'collisions', 'analyze', '--input', inputFile, '--license', licenseFile, '--license-public-key', publicKeyFile],
        {cwd:repoDir}
      ),
      (error) => Number(error?.code) === LICENSE_EXIT_CODE &&
        String(error?.stderr || '').includes('[WITNESS NOTICE]: Collision detection is exclusive to the Enterprise Shield plan, which is not on sale yet.')
    );
  } finally {
    await fs.rm(repoDir,{recursive:true,force:true});
    await fs.rm(filesDir,{recursive:true,force:true});
  }
});

test('release gate defaults to reporting-only for a regression result', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-cli-gate-reporting-'));
  const inputFile = path.join(dir, 'result.json');
  try {
    await fs.writeFile(inputFile, JSON.stringify({
      summary: { blocked: [] },
      findings: [],
      regressionMemory: {
        status: 'FAIL',
        authorizationRegressions: [{ code: 'REGRESSION-AUTHZ-001' }],
        criticalWorkflowRegressions: [],
        behaviorDrifts: []
      }
    }, null, 2));

    const result = await execFileAsync(
      process.execPath,
      [path.resolve('./bin/witness.js'), 'gate', '--result', inputFile],
      { cwd: path.resolve('.') }
    );

    const output = JSON.parse(result.stdout);
    assert.equal(output.status, 'FAIL');
    assert.equal(output.enforcement.mode, 'reporting-only');
    assert.equal(output.enforcement.decision, 'REPORT');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Enterprise strict gate blocks REGRESSION-AUTHZ-001 and returns exit 10', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-cli-gate-strict-'));
  try {
    const licenseFile = path.join(dir, 'license.json');
    const publicKeyFile = path.join(dir, 'public.pem');

    await fs.writeFile(licenseFile, JSON.stringify(
      signedLicense({
        privateKey,
        repoUrl: 'https://github.com/ahmedfayedesmail-ui/witness-engine',
        plan: 'enterprise-shield',
        features: PLAN_FEATURES['enterprise-shield']
      }),
      null,
      2
    ));
    await fs.writeFile(publicKeyFile, publicKey.export({ type: 'spki', format: 'pem' }));
    // Strict mode reads result.json only from a publisher-signed bundle that binds it.
    const { bundleDir, publicKeyFile: evidencePublicKeyFile } = await writeSignedBundle(path.join(dir, 'witness-run'), {
      summary: { blocked: [] },
      findings: [],
      regressionMemory: {
        status: 'FAIL',
        authorizationRegressions: [{ code: 'REGRESSION-AUTHZ-001' }],
        criticalWorkflowRegressions: [],
        behaviorDrifts: []
      }
    });

    await assert.rejects(
      execFileAsync(
        process.execPath,
        [
          path.resolve('./bin/witness.js'),
          'gate',
          '--result', path.join(bundleDir, 'result.json'),
          '--evidence-public-key', evidencePublicKeyFile,
          '--strict',
          '--license', licenseFile,
          '--license-public-key', publicKeyFile,
          '--repo-url', 'https://github.com/ahmedfayedesmail-ui/witness-engine'
        ],
        { cwd: path.resolve('.') }
      ),
      (error) => Number(error?.code) === 10 &&
        JSON.parse(String(error?.stdout || '{}')).enforcement?.decision === 'BLOCK'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('license validation failure exposes the dedicated support contact and exit 13', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-cli-license-failure-'));
  try {
    const license = signedLicense({
      privateKey,
      repoUrl:'https://github.com/ahmedfayedesmail-ui/witness-engine'
    });
    const licenseFile = path.join(dir, 'license.json');
    const publicKeyFile = path.join(dir, 'public.pem');
    await fs.writeFile(licenseFile, JSON.stringify(license, null, 2));
    await fs.writeFile(publicKeyFile, publicKey.export({type:'spki',format:'pem'}));

    await assert.rejects(
      execFileAsync(
        process.execPath,
        [path.resolve('./bin/witness.js'),'license','verify','--license',licenseFile,'--repo-url','https://github.com/ahmedfayedesmail-ui/other-repo','--public-key',publicKeyFile],
        {cwd:path.resolve('.')}
      ),
      (error) => Number(error?.code) === LICENSE_EXIT_CODE &&
        String(error?.stderr || '').includes('[WITNESS ERROR]: License validation failure (Code 13).') &&
        String(error?.stderr || '').includes(WITNESS_SUPPORT_EMAIL)
    );
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
});
