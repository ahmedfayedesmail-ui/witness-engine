import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  COMMERCIAL_ADDONS,
  authorizeAddOn,
  authorizeProtectionEngine,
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

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

function signedLicense(privateKey, {addOns = [], plan = 'enterprise-shield'} = {}) {
  const envelope = {
    schema:'witness-license.v1',
    kid:'protection-test-key',
    payload:{
      licenseId:'lic_protection_test',
      customerId:'customer_protection_test',
      plan,
      repoUrl:'https://github.com/example/protection-app',
      // authorizeAddOn verifies on the real clock, so the licence is valid around it.
      issuedAt:new Date(Date.now()-86_400_000).toISOString(),
      notBefore:new Date(Date.now()-86_400_000).toISOString(),
      expiresAt:new Date(Date.now()+30*86_400_000).toISOString(),
      features:[...PLAN_FEATURES[plan]],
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

test('witness protect is authorized by Enterprise Shield, with or without the withdrawn add-on, and refused on Pro', async () => {
  const {privateKey, publicKey}=crypto.generateKeyPairSync('ed25519');
  const addOn={id:PROTECTION_ENGINE_ADDON_ID,features:[...COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID].features],billingType:'one-time',issuance:'manual-override'};
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-protection-governance-'));
  try{
    const publicKeyFile=path.join(dir,'public.pem');
    await fs.writeFile(publicKeyFile,publicKey.export({type:'spki',format:'pem'}),{mode:0o600});
    const authorize=async(name,license)=>{
      const licenseFile=path.join(dir,name+'.json');
      await fs.writeFile(licenseFile,JSON.stringify(license,null,2),{mode:0o600});
      return authorizeProtectionEngine({licenseFile,publicKeyFile,repoUrl:'https://github.com/example/protection-app'});
    };
    for (const [name,license] of [['enterprise',signedLicense(privateKey)],['enterprise-with-add-on',signedLicense(privateKey,{addOns:[addOn]})]]) {
      const authorized=await authorize(name,license);
      // The shape buildProtectionEngineProof records is unchanged.
      assert.deepEqual([authorized.plan,authorized.addOnId],['enterprise-shield',PROTECTION_ENGINE_ADDON_ID],name);
      assert.deepEqual([...authorized.addOn.features].sort(),[...COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID].features].sort(),name);
    }
    await assert.rejects(
      authorize('pro',signedLicense(privateKey,{plan:'pro'})),
      error => error.code==='LICENSE_FEATURE_NOT_ENTITLED' && error.details?.missingFeatures?.includes('strict-release-gate')
    );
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
  const releaseEnforcement={
    status:'PASS',
    enforcement:{decision:'ALLOW',blocked:false}
  };
  const criticalWorkflowProof={
    source:{runId:'run-protection-001',repositoryHead:'abc123protection'},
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
    evidenceVerification:{authenticated:true},
    releaseEnforcement,
    criticalWorkflowProof,
    entitlement,
    evidence:{evidenceSha256:'e'.repeat(64),resultSha256:'f'.repeat(64)}
  });

  assert.equal(proof.schema,'witness-protection-engine-proof.v1');
  assert.deepEqual([proof.source.evidenceSha256,proof.source.resultSha256],['e'.repeat(64),'f'.repeat(64)]);
  assert.equal(proof.decision,'ALLOW_RELEASE');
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
  const proof=buildProtectionEngineProof({
    result,
    evidenceVerification:{authenticated:true},
    releaseEnforcement:{
      status:'FAIL',
      enforcement:{decision:'BLOCK',blocked:true}
    },
    criticalWorkflowProof:{
      source:{runId:'run-protection-002',repositoryHead:'abc456protection'},
      policy:{workflowCount:1,stepCount:1},
      observation:{status:'PASS'}
    },
    entitlement:{
      addOnId:PROTECTION_ENGINE_ADDON_ID,
      plan:'enterprise-shield',
      licenseId:'lic_2',
      repoUrl:'https://github.com/example/protection-app',
      addOn:COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID]
    },
    evidence:{evidenceSha256:'e'.repeat(64),resultSha256:'f'.repeat(64)}
  });
  assert.equal(proof.decision,'BLOCK_RELEASE');
});

test('a Protection Engine proof names the bundle it decided on; one naming half of it is refused, a legacy one still verifies', () => {
  const pair=crypto.generateKeyPairSync('ed25519');
  const keys={'pe-key':pair.publicKey.export({type:'spki',format:'pem'})};
  const sign=(proof)=>signProtectionEngineProof(proof,{signer:{kid:'pe-key',sign:(bytes)=>crypto.sign(null,bytes,pair.privateKey).toString('base64url')}});
  const inputs={
    result:{runId:'run-protection-003',repository:{git:{head:'abc789protection'}},summary:{blocked:[]}},
    evidenceVerification:{authenticated:true},
    releaseEnforcement:{status:'PASS',enforcement:{decision:'ALLOW',blocked:false}},
    criticalWorkflowProof:{source:{runId:'run-protection-003',repositoryHead:'abc789protection'},policy:{workflowCount:1,stepCount:1},observation:{status:'PASS'}},
    entitlement:{addOnId:PROTECTION_ENGINE_ADDON_ID,plan:'enterprise-shield',licenseId:'lic_3',repoUrl:'https://github.com/example/protection-app',addOn:COMMERCIAL_ADDONS[PROTECTION_ENGINE_ADDON_ID]}
  };
  for (const evidence of [undefined,null,{evidenceSha256:'e'.repeat(64)},{evidenceSha256:'E'.repeat(64),resultSha256:'f'.repeat(64)}]) {
    assert.throws(()=>buildProtectionEngineProof({...inputs,evidence}),/must name the evidence bundle/);
  }
  const proof=buildProtectionEngineProof({...inputs,evidence:{evidenceSha256:'e'.repeat(64),resultSha256:'f'.repeat(64)}});
  assert.equal(verifyProtectionEngineProof(sign(proof),{publicKeys:keys}).valid,true);
  // A proof naming only one digest is refused even when it is correctly signed.
  const half=verifyProtectionEngineProof(sign({...proof,source:{...proof.source,resultSha256:undefined}}),{publicKeys:keys});
  assert.deepEqual([half.valid,half.reason],[false,'schema-invalid']);
  // A proof signed before the digests were recorded names neither, and its signature still verifies.
  const legacy={...proof,source:{runId:proof.source.runId,repositoryHead:proof.source.repositoryHead,evidenceAuthenticated:true}};
  assert.equal(verifyProtectionEngineProof(sign(legacy),{publicKeys:keys}).valid,true);
});
