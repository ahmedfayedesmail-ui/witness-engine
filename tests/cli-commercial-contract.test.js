import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { PLAN_FEATURES } from '../src/entitlements.js';
import { createLicenseSigningBytes, LICENSE_EXIT_CODE } from '../src/license.js';
import {
  getLicenseExpiryWarning,
  WITNESS_SUPPORT_EMAIL
} from '../src/license-support.js';

const execFileAsync = promisify(execFile);

function signedLicense({privateKey, repoUrl, plan='pro', expiresAt, features=PLAN_FEATURES[plan]}) {
  const now = new Date('2026-10-01T00:00:00.000Z');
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

test('0.9.1 CLI help exposes the local-target contract', async () => {
  const result = await execFileAsync(process.execPath, ['./bin/witness.js', '--help'], {cwd:path.resolve('.')});
  assert.match(result.stdout, /WITNESS Engine v0\.9\.1/);
  assert.match(result.stdout, /--local\s+Explicitly allow local\/private dev targets/);
  assert.match(result.stdout, /--allow-private-origin\s+Explicitly allow local\/private dev targets/);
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
        String(error?.stderr || '').includes('[WITNESS NOTICE]: Collision detection is exclusive to the Enterprise Shield plan.')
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
    const inputFile = path.join(dir, 'result.json');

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

    await assert.rejects(
      execFileAsync(
        process.execPath,
        [
          path.resolve('./bin/witness.js'),
          'gate',
          '--result', inputFile,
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
