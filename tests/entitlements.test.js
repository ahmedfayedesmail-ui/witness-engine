import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  PLAN_FEATURES,
  assertCommercialPlanEntitlements,
  authorizeFeatures,
  requiredFeaturesForScan
} from '../src/entitlements.js';
import { createLicenseSigningBytes, WitnessLicenseError } from '../src/license.js';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

function makeLicense({privateKey, repoUrl='https://github.com/example/acme-app', plan='enterprise-shield', features=PLAN_FEATURES[plan], overrides={}}) {
  const now = new Date();
  const payload = {
    licenseId: 'lic_entitlement_test',
    customerId: 'customer_entitlement_test',
    plan,
    repoUrl,
    issuedAt: new Date(now.getTime() - 60_000).toISOString(),
    notBefore: new Date(now.getTime() - 60_000).toISOString(),
    expiresAt: new Date(now.getTime() + 86_400_000).toISOString(),
    features: [...features],
    status: 'active',
    ...overrides
  };
  const envelope = {schema:'witness-license.v1',kid:'test-entitlement-key',payload,signature:''};
  envelope.signature = crypto.sign(null, createLicenseSigningBytes(envelope), privateKey).toString('base64url');
  return envelope;
}

async function tempLicense({plan='enterprise-shield', features=PLAN_FEATURES[plan], repoUrl='https://github.com/example/acme-app'}={}) {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-entitlements-'));
  const licenseFile = path.join(dir, 'license.json');
  const publicKeyFile = path.join(dir, 'public.pem');
  await fs.writeFile(licenseFile, JSON.stringify(makeLicense({privateKey, repoUrl, plan, features}), null, 2));
  await fs.writeFile(publicKeyFile, publicKey.export({type:'spki',format:'pem'}));
  return {dir, licenseFile, publicKeyFile};
}

test('commercial plan mapping is exact and deterministic', () => {
  assert.deepEqual(PLAN_FEATURES.pro, [
    'full-scan',
    'auto-generation',
    'behavioral-causality',
    'behavioral-archaeology',
    'counterfactual-basic',
    'impossible-state-basic'
  ]);
  assert.deepEqual(PLAN_FEATURES['enterprise-shield'], [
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
});

test('pro license cannot claim enterprise feature entitlements', () => {
  assert.throws(
    () => assertCommercialPlanEntitlements({
      plan:'pro',
      features:['full-scan', 'auto-generation', 'evidence-dashboard']
    }),
    (error) => error instanceof WitnessLicenseError && error.code === 'LICENSE_PLAN_ENTITLEMENTS_INVALID'
  );
});

test('scan feature derivation stays deterministic', () => {
  assert.deepEqual(requiredFeaturesForScan({
    plan:'free',
    personas:['guest'],
    businessTruth:[]
  }), ['full-scan']);

  assert.deepEqual(requiredFeaturesForScan({
    plan:'pro',
    personas:['guest'],
    businessTruth:[]
  }), [
    'full-scan',
    'behavioral-causality',
    'behavioral-archaeology',
    'counterfactual-basic',
    'impossible-state-basic'
  ]);

  assert.deepEqual(requiredFeaturesForScan({
    plan:'enterprise-shield',
    personas:['guest'],
    businessTruth:[]
  }), [
    'full-scan',
    'behavioral-causality-full',
    'behavioral-archaeology-deep',
    'counterfactual-full',
    'impossible-state-full'
  ]);

  assert.deepEqual(requiredFeaturesForScan({
    personas:['guest','seller'],
    businessTruth:[]
  }).sort(), ['full-scan','multi-persona-collision'].sort());

  assert.deepEqual(requiredFeaturesForScan({
    personas:['guest'],
    businessTruth:[{api:{observation:{mode:'cross-origin'}}}]
  }).sort(), ['full-scan','cross-origin-observation'].sort());
});

test('enterprise license authorizes the full scanner capability set', async () => {
  const fixture = await tempLicense();
  try {
    const result = await authorizeFeatures({
      features:PLAN_FEATURES['enterprise-shield'],
      licenseFile:fixture.licenseFile,
      publicKeyFile:fixture.publicKeyFile,
      repoUrl:'https://github.com/example/acme-app'
    });
    assert.equal(result.valid, true);
    assert.equal(result.plan, 'enterprise-shield');
    assert.deepEqual(result.requiredFeatures.sort(), PLAN_FEATURES['enterprise-shield'].slice().sort());
  } finally {
    await fs.rm(fixture.dir,{recursive:true,force:true});
  }
});
