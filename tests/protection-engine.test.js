import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  COMMERCIAL_ADDONS,
  authorizeAddOn,
  assertCommercialAddOnEntitlement
} from '../src/entitlements.js';
import {
  createLicenseSigningBytes
} from '../src/license.js';
import {
  PLAN_FEATURES
} from '../src/entitlements.js';
import {
  buildProtectionEngineProof,
  signProtectionEngineProof,
  verifyProtectionEngineProof,
  PROTECTION_ENGINE_ADDON_ID
} from '../src/protection-engine.js';

function signedLicense(privateKey, {addOns = []} = {}) {
  const envelope = {
    schema:'witness-license.v1',
    kid:'protection-test-key',
    payload:{
      licenseId:'lic_protection_test',
      customerId:'customer_protection_test',
      plan:'enterprise-shield',
      repoUrl:'https://github.com/example/protection-app',
      issuedAt:'2026-10-04T00:00:00.000Z',
      notBefore:'2026-10-04T00:00:00.000Z',
      expiresAt:'2026-11-04T20:00:00.000Z',
      features:[...PLAN_FEATURES['enterprise-shield']],
      status:'active',
      extensions:{
        commercial:{
          addOns
        }
      }
    },
    signature:''
  };
  envelope.signature=crypto.sign(null,createLicenseSigningBytes(envelope),privateKey).toString('base64url');
  return envelope;
}

function resultDigest(result) {
  return crypto.createHash('sha256').update(JSON.stringify(result,null,2)).digest('hex');
}

test('Protection Engine add-on contract is one-time and Enterprise-only', () => {
  assert.equal(COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID].priceUsd, 999);
  assert.equal(COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID].billingType, 'one-time');
  assert.deepEqual(
    COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID].requiresPlans,
    ['enterprise-shield']
  );
});

test('signed Enterprise license can carry and verify the Protection Engine add-on entitlement', async () => {
  const {privateKey, publicKey}=crypto.generateKeyPairSync('ed25519');
  const addOn={
    id:PROTECTION_ENGINE_ADDON_ID,
    features:[...COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID].features],
    billingType:'one-time',
    issuance:'manual-override'
  };
  const license=signedLicense(privateKey,{addOns:[addOn]});
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-protection-entitlement-'));
  try{
    const licenseFile=path.join(dir,'license.json');
    const publicKeyFile=path.join(dir,'public.pem');
    await fs.writeFile(licenseFile,JSON.stringify(license,null,2),{mode:0o600});
    await fs.writeFile(publicKeyFile,publicKey.export({type:'spki',format:'pem'}),{mode:0o600});

    const authorized=await authorizeAddOn({
      addOnId:PROTECTION_ENGINE_ADDON_ID,
      licenseFile,
      publicKeyFile,
      repoUrl:'https://github.com/example/protection-app'
    });

    assert.equal(authorized.addOnId,PROTECTION_ENGINE_ADDON_ID);
    assert.deepEqual(
      [...authorized.addOn.features].sort(),
      [...COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID].features].sort()
    );
    assertCommercialAddOnEntitlement({
      plan:authorized.plan,
      extensions:{commercial:{addOns:authorized.commercialAddOns}}
    },PROTECTION_ENGINE_ADDON_ID);
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test('Protection Engine produces a signed composite defense proof', () => {
  const pair=crypto.generateKeyPairSync('ed25519');
  const result={
    runId:'run-protection-001',
    repository:{git:{head:'abc123protection'}},
    summary:{blocked:[]},
    regressionMemory:{
      status:'PASS',
      authorizationRegressions:[],
      criticalWorkflowRegressions:[],
      behaviorDrifts:[]
    }
  };
  const resultSha256=resultDigest(result);
  const releaseEnforcement={
    source:{runId:'run-protection-001',repositoryHead:'abc123protection',resultSha256},
    status:'PASS',
    enforcement:{decision:'ALLOW',blocked:false}
  };
  const criticalWorkflowProof={
    source:{runId:'run-protection-001',repositoryHead:'abc123protection',resultSha256},
    policy:{workflowCount:1,stepCount:2},
    observation:{status:'PASS'}
  };
  const entitlement={
    addOnId:PROTECTION_ENGINE_ADDON_ID,
    plan:'enterprise-shield',
    licenseId:'lic_protection_test',
    repoUrl:'https://github.com/example/protection-app',
    addOn:COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID]
  };

  const proof=buildProtectionEngineProof({
    result,
    evidenceVerification:{authenticated:true,resultDigestValid:true,resultSha256},
    releaseEnforcement,
    criticalWorkflowProof,
    entitlement
  });

  assert.equal(proof.schema,'witness-protection-engine-proof.v1');
  assert.equal(proof.decision,'ALLOW_RELEASE');
  assert.equal(proof.source.resultSha256,resultSha256);
  assert.deepEqual(proof.protection.controls,[
    'critical-workflow-protection',
    'strict-release-gate',
    'signed-defense-proof'
  ]);

  const signed=signProtectionEngineProof(proof,{
    signer:{
      kid:'protection-decision-key',
      sign(bytes){
        return crypto.sign(null,bytes,pair.privateKey).toString('base64url');
      }
    }
  });

  const verification=verifyProtectionEngineProof(signed,{
    publicKeys:{
      'protection-decision-key':pair.publicKey.export({type:'spki',format:'pem'})
    }
  });

  assert.equal(verification.valid,true);
  assert.equal(verification.authenticated,true);
  assert.equal(verification.kid,'protection-decision-key');
});

test('Protection Engine blocks when release or workflow evidence is not PASS', () => {
  const result={
    runId:'run-protection-002',
    repository:{git:{head:'abc456protection'}},
    summary:{blocked:[]}
  };
  const resultSha256=resultDigest(result);
  const proof=buildProtectionEngineProof({
    result,
    evidenceVerification:{authenticated:true,resultDigestValid:true,resultSha256},
    releaseEnforcement:{
      source:{runId:'run-protection-002',repositoryHead:'abc456protection',resultSha256},
      status:'FAIL',
      enforcement:{decision:'BLOCK',blocked:true}
    },
    criticalWorkflowProof:{
      source:{runId:'run-protection-002',repositoryHead:'abc456protection',resultSha256},
      policy:{workflowCount:1,stepCount:1},
      observation:{status:'PASS'}
    },
    entitlement:{
      addOnId:PROTECTION_ENGINE_ADDON_ID,
      plan:'enterprise-shield',
      licenseId:'lic_2',
      repoUrl:'https://github.com/example/protection-app',
      addOn:COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID]
    }
  });
  assert.equal(proof.decision,'BLOCK_RELEASE');
});

test('Protection Engine rejects a critical workflow proof from another run', () => {
  const result={runId:'run-protection-003',repository:{git:{head:'abc789protection'}}};
  const resultSha256=resultDigest(result);
  assert.throws(()=>buildProtectionEngineProof({
    result,
    evidenceVerification:{authenticated:true,resultDigestValid:true,resultSha256},
    releaseEnforcement:{source:{runId:result.runId,repositoryHead:'abc789protection',resultSha256},status:'PASS'},
    criticalWorkflowProof:{source:{runId:'other-run',repositoryHead:'abc789protection',resultSha256},observation:{status:'PASS'}},
    entitlement:{addOnId:PROTECTION_ENGINE_ADDON_ID,plan:'enterprise-shield',licenseId:'lic_test',addOn:COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID]}
  }),/critical workflow proof source does not match/);
});
