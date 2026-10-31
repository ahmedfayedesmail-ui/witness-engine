import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

import {
  calculateLemonSqueezySignature,
  createLemonSqueezyBillingAdapter,
  createLemonSqueezySubscriptionResolver
} from '../services/billing/lemon-squeezy-adapter.js';
import {createMemoryBillingIdempotencyStore} from '../services/billing/idempotency-store.js';
import {
  createLicenseFulfillmentService,
  createMemoryLicenseDeliverySink,
  createMemoryLicenseFulfillmentStore
} from '../services/billing/fulfillment.js';
import {LicenseAuthority, createMemoryAuthorityStore} from '../services/license-authority/core.js';
import {COMMERCIAL_PLANS, COMMERCIAL_ADDONS} from '../src/commercial-config.js';
import {assertCommercialPlanEntitlements, assertCommercialAddOnEntitlement} from '../src/entitlements.js';
import {verifyLicense} from '../src/license.js';
import {buildProtectionEngineProof, signProtectionEngineProof, verifyProtectionEngineProof} from '../src/protection-engine.js';
import {writeSignedBundle} from './support/signed-bundle.mjs';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

const execFileAsync = promisify(execFile);
// The CLI verifies licences on the real clock, so the fixture clock starts at the real time and every date is derived from it.
const DAY = 86_400_000;
const NOW = new Date(Math.floor(Date.now() / 60_000) * 60_000);
const at = (ms) => new Date(NOW.getTime() + ms).toISOString();
const RENEWS_AT = at(31.5 * DAY);
const NEXT_PERIOD_AT = at(61 * DAY);
const LATE_RENEWAL_AT = at(61.5 * DAY);
const REPO = 'https://github.com/example/customer-app';
const ENV = Object.freeze({
  WITNESS_LEMONSQUEEZY_STORE_ID: '1',
  WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID: '202',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID: '303'
});

function amountFor(plan, {addon=false, renewal=false}={}) {
  let amount = Math.round(COMMERCIAL_PLANS[plan].priceUsd * 100);
  if (addon && !renewal) amount += Math.round(COMMERCIAL_ADDONS['protection-engine'].priceUsd * 100);
  return amount;
}

function binding(repoUrl=REPO) {
  return {
    schema: 'witness-repository-binding.v1',
    status: 'verified',
    repoUrl,
    method: 'customer-control-proof',
    proofId: 'commercial-10-e2e',
    verifiedAt: at(-60_000)
  };
}

function payload({
  eventId,
  plan,
  customerId,
  activationId,
  billingReason='initial',
  addon=false,
  total,
  variantId
}) {
  return {
    meta: {
      event_name: 'subscription_payment_success',
      custom_data: {
        witness_activation_id: activationId,
        witness_license_id: 'lic_' + activationId,
        witness_customer_id: customerId,
        witness_repository: REPO,
        witness_plan: plan,
        ...(addon ? {witness_addon_ids: JSON.stringify(['protection-engine'])} : {})
      }
    },
    data: {
      type: 'subscription-invoices',
      id: eventId,
      attributes: {
        store_id: 1,
        customer_id: customerId,
        subscription_id: 'sub_' + activationId,
        billing_reason: billingReason,
        currency: 'USD',
        status: 'paid',
        total,
        variant_id: Number(variantId),
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        test_mode: false
      }
    }
  };
}

function fixture() {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner() {
        return {
          kid: 'commercial-ten-e2e',
          async sign(bytes) {
            return crypto.sign(null, bytes, privateKey).toString('base64url');
          }
        };
      }
    },
    clock: () => new Date(NOW),
    leaseTtlSeconds: 600
  });
  const store = createMemoryLicenseFulfillmentStore();
  const delivery = createMemoryLicenseDeliverySink();
  const fulfillment = createLicenseFulfillmentService({
    authority,
    store,
    deliveryProvider: delivery,
    variantResolver: async ({provider, plan, addOnIds=[]}) => {
      assert.equal(provider, 'lemon-squeezy');
      if (plan === 'pro') return ENV.WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID;
      if (plan === 'enterprise-shield' && addOnIds.includes('protection-engine')) {
        return ENV.WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID;
      }
      return ENV.WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID;
    },
    clock: () => new Date(NOW),
    // Enterprise Shield and the Protection Engine are not on sale; E2E-03, -04, -06 and -08 exercise their frozen paths.
    allowUnavailableOffers: true
  });
  const resolver = createLemonSqueezySubscriptionResolver({
    apiKey: 'fixture-api-key',
    clock: () => new Date(NOW),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {data: {
          type: 'subscriptions',
          id: 'fixture',
          attributes: {}
        }};
      }
    })
  });
  return {privateKey, publicKey, authority, store, delivery, fulfillment, resolver};
}

function adapterFor(fx) {
  fx.resolver = createLemonSqueezySubscriptionResolver({
    apiKey: 'fixture-api-key',
    clock: () => new Date(NOW),
    fetchImpl: async (url) => {
      const id = String(url).split('/').pop();
      const plan = fx.plan || 'pro';
      const addon = Boolean(fx.addon);
      const variantId = plan === 'pro'
        ? ENV.WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID
        : addon
          ? ENV.WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID
          : ENV.WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID;
      return {
        ok: true,
        status: 200,
        async json() {
          return {data: {
            type: 'subscriptions',
            id,
            attributes: {
              store_id: 1,
              customer_id: fx.customerId,
              variant_id: Number(variantId),
              status: 'active',
              renews_at: fx.renewalAt || RENEWS_AT,
              test_mode: false
            }
          }};
        }
      };
    }
  });
  return createLemonSqueezyBillingAdapter({
    idempotencyStore: fx.idempotency || createMemoryBillingIdempotencyStore(),
    authority: fx.authority,
    signingSecrets: ['commercial-ten-e2e-secret'],
    fulfillmentService: fx.fulfillment,
    subscriptionResolver: fx.resolver,
    env: ENV
  });
}

async function buy(fx, {
  plan='pro',
  customerId='8001',
  activationId='commercial_001',
  addon=false,
  billingReason='initial',
  eventId='evt_001',
  total=amountFor(plan,{addon,renewal:billingReason==='renewal'})
}={}) {
  customerId = /^\d+$/.test(String(customerId))
    ? String(customerId)
    : String(8000 + Number(String(customerId).match(/\d+$/)?.[0] || '1'));
  fx.plan = plan;
  fx.customerId = customerId;
  fx.addon = addon;
  const prepared = billingReason === 'initial'
    ? await fx.fulfillment.prepareActivation({
        activationId,
        customerId,
        customerEmail: customerId + '@example.com',
        plan,
        repoUrl: REPO,
        addOnIds: addon ? ['protection-engine'] : [],
        repositoryBinding: binding()
      })
    : null;
  const body = Buffer.from(JSON.stringify(payload({
    eventId,
    plan,
    customerId,
    activationId,
    billingReason,
    addon,
    total,
    variantId: plan === 'pro' ? 101 : addon ? 303 : 202
  })));
  const result = await adapterFor(fx).handleWebhook({
    rawBody: body,
    signature: calculateLemonSqueezySignature(body,'commercial-ten-e2e-secret'),
    eventName: 'subscription_payment_success'
  });
  return {prepared, result};
}

async function cliVerify(license, publicKey, repoUrl=REPO) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'witness-commercial-cli-'));
  try {
    await execFileAsync('git',['init','-q'],{cwd:root});
    await execFileAsync('git',['remote','add','origin',repoUrl+'.git'],{cwd:root});
    const licenseFile=path.join(root,'license.json');
    const keyFile=path.join(root,'public.pem');
    await fs.writeFile(licenseFile,JSON.stringify(license,null,2));
    await fs.writeFile(keyFile,publicKey.export({type:'spki',format:'pem'}));
    const out=await execFileAsync(process.execPath,[path.resolve('./bin/witness.js'),'license','verify','--license',licenseFile,'--repo-url',repoUrl,'--public-key',keyFile],{cwd:root});
    return JSON.parse(out.stdout);
  } finally {
    await fs.rm(root,{recursive:true,force:true});
  }
}

test('E2E-01 Pro purchase -> webhook -> signed license -> delivery -> local CLI verification', async () => {
  const fx=fixture();
  const {result}=await buy(fx,{plan:'pro',activationId:'e2e01',eventId:'evt_e2e01'});
  assert.equal(result.status,'processed');
  assert.equal(result.fulfillmentStatus,'processed');
  assert.equal(result.license.payload.plan,'pro');
  const checked=verifyLicense(result.license,{publicKeys:{'commercial-ten-e2e':fx.publicKey},repoUrl:REPO,expectedPlan:'pro',now:NOW});
  assert.equal(checked.valid,true);
  assertCommercialPlanEntitlements(checked);
  assert.equal((await fx.delivery.list()).length,1);
  const cli=await cliVerify(result.license,fx.publicKey);
  assert.equal(cli.valid,true);
  assert.equal(cli.plan,'pro');
});

test('E2E-02 Pro cannot cross the Enterprise entitlement boundary', async () => {
  const fx=fixture();
  const {result}=await buy(fx,{plan:'pro',activationId:'e2e02',eventId:'evt_e2e02'});
  assert.throws(
    () => assertCommercialPlanEntitlements({...verifyLicense(result.license,{publicKeys:{'commercial-ten-e2e':fx.publicKey},repoUrl:REPO,now:NOW}),features:[...result.license.payload.features,'multi-persona-collision']}),
    e => e.code === 'LICENSE_PLAN_ENTITLEMENTS_INVALID'
  );
  const repoDir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-pro-boundary-'));
  const filesDir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-pro-boundary-files-'));
  try {
    await execFileAsync('git',['init','-q'],{cwd:repoDir});
    await execFileAsync('git',['remote','add','origin',REPO+'.git'],{cwd:repoDir});
    const licenseFile=path.join(filesDir,'license.json');
    const keyFile=path.join(filesDir,'public.pem');
    const inputFile=path.join(filesDir,'result.json');
    await fs.writeFile(licenseFile,JSON.stringify(result.license));
    await fs.writeFile(keyFile,fx.publicKey.export({type:'spki',format:'pem'}));
    await fs.writeFile(inputFile,JSON.stringify({pages:[],stateModel:{}}));
    await assert.rejects(execFileAsync(process.execPath,[path.resolve('./bin/witness.js'),'collisions','analyze','--input',inputFile,'--license',licenseFile,'--license-public-key',keyFile],{cwd:repoDir}),e=>Number(e.code)===13);
  } finally { await fs.rm(repoDir,{recursive:true,force:true}); await fs.rm(filesDir,{recursive:true,force:true}); }
});

test('E2E-03 Enterprise purchase -> full entitlements -> strict release gate', async () => {
  const fx=fixture();
  const {result}=await buy(fx,{plan:'enterprise-shield',customerId:'8003',activationId:'e2e03',eventId:'evt_e2e03'});
  const checked=verifyLicense(result.license,{publicKeys:{'commercial-ten-e2e':fx.publicKey},repoUrl:REPO,expectedPlan:'enterprise-shield',requiredFeatures:[...COMMERCIAL_PLANS['enterprise-shield'].features],now:NOW});
  assert.equal(checked.valid,true);
  assertCommercialPlanEntitlements(checked);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-enterprise-gate-'));
  try {
    const licenseFile=path.join(dir,'license.json');
    const keyFile=path.join(dir,'public.pem');
    await fs.writeFile(licenseFile,JSON.stringify(result.license));
    await fs.writeFile(keyFile,fx.publicKey.export({type:'spki',format:'pem'}));
    const {bundleDir,publicKeyFile:evidenceKeyFile}=await writeSignedBundle(path.join(dir,'witness-run'),{summary:{blocked:[]},findings:[],regressionMemory:{status:'FAIL',authorizationRegressions:[{code:'REGRESSION-AUTHZ-001'}],criticalWorkflowRegressions:[],behaviorDrifts:[]}});
    await assert.rejects(execFileAsync(process.execPath,[path.resolve('./bin/witness.js'),'gate','--bundle',bundleDir,'--evidence-public-key',evidenceKeyFile,'--strict','--license',licenseFile,'--license-public-key',keyFile,'--repo-url',REPO],{cwd:path.resolve('.') } ),e=>Number(e.code)===10 && JSON.parse(e.stdout).enforcement.decision==='BLOCK');
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('E2E-04 Enterprise + Protection Engine purchase grants exact add-on entitlement', async () => {
  const fx=fixture();
  const {result}=await buy(fx,{plan:'enterprise-shield',addon:true,customerId:'8004',activationId:'e2e04',eventId:'evt_e2e04',total:249800});
  const checked=verifyLicense(result.license,{publicKeys:{'commercial-ten-e2e':fx.publicKey},repoUrl:REPO,expectedPlan:'enterprise-shield',now:NOW});
  const addon=assertCommercialAddOnEntitlement({...checked,commercialAddOns:checked.extensions.commercial.addOns},'protection-engine');
  const addonEntitlement={addOnId:'protection-engine',plan:checked.plan,licenseId:checked.licenseId,repoUrl:checked.repoUrl,addOn:addon};
  assert.deepEqual(addon.features,[...COMMERCIAL_ADDONS['protection-engine'].features]);
  assert.equal(result.license.payload.extensions.commercial.addOns[0].billingType,'one-time');
  assert.equal((await fx.delivery.list()).length,1);
  const decisionKey=crypto.generateKeyPairSync('ed25519');
  const defense=buildProtectionEngineProof({
    result:{runId:'run-e2e04',repository:{git:{head:'head-e2e04'}}},
    evidenceVerification:{authenticated:true},
    releaseEnforcement:{status:'PASS',enforcement:{decision:'ALLOW_RELEASE',blocked:false}},
    criticalWorkflowProof:{observation:{status:'PASS'},policy:{workflowCount:1,stepCount:4}},
    entitlement:addonEntitlement,
    evidence:{evidenceSha256:'e'.repeat(64),resultSha256:'f'.repeat(64)}
  });
  const signed=signProtectionEngineProof(defense,{privateKey:decisionKey.privateKey,kid:'defense-e2e04'});
  assert.equal(verifyProtectionEngineProof(signed,{publicKeys:{'defense-e2e04':decisionKey.publicKey}}).valid,true);
});

test('E2E-05 Pro underpayment and overpayment both fail before Authority mutation', async () => {
  for (const [delta,name] of [[-1,'under'],[1,'over']]) {
    const fx=fixture();
    fx.plan='pro'; fx.customerId='e2e05';
    const activationId='e2e05_'+name;
    await fx.fulfillment.prepareActivation({activationId,customerId:'e2e05',customerEmail:'e2e05@example.com',plan:'pro',repoUrl:REPO,repositoryBinding:binding()});
    await assert.rejects(
      () => fx.fulfillment.fulfillPayment({
        activationId,
        payment:{authenticated:true,provider:'lemon-squeezy',eventId:'evt_'+name,eventHash:'a'.repeat(64),billingReason:'initial',status:'paid',plan:'pro',customerId:'e2e05',repository:REPO,currency:'USD',amountMinor:49900+delta,variantId:'101',subscriptionId:'sub_'+name,entitlementExpiresAt:RENEWS_AT}
      }),
      e => e.code === 'FULFILLMENT_AMOUNT_MISMATCH'
    );
    const record=await fx.authority.getLicense('lic_'+activationId);
    assert.equal(record.state,'pending');
    assert.equal(record.leaseGeneration,0);
  }
});

test('E2E-06 Enterprise + one-time add-on price is exact: low/high payments are rejected', async () => {
  for (const delta of [-1,1]) {
    const fx=fixture();
    const activationId='e2e06_'+String(delta).slice(1);
    await fx.fulfillment.prepareActivation({activationId,customerId:'e2e06',customerEmail:'e2e06@example.com',plan:'enterprise-shield',repoUrl:REPO,addOnIds:['protection-engine'],repositoryBinding:binding()});
    await assert.rejects(
      () => fx.fulfillment.fulfillPayment({
        activationId,
        payment:{authenticated:true,provider:'lemon-squeezy',eventId:'evt_'+activationId,eventHash:'b'.repeat(64),billingReason:'initial',status:'paid',plan:'enterprise-shield',customerId:'e2e06',repository:REPO,currency:'USD',amountMinor:249800+delta,variantId:'303',subscriptionId:'sub_'+activationId,addOnIds:['protection-engine'],entitlementExpiresAt:RENEWS_AT}
      }),
      e => e.code === 'FULFILLMENT_AMOUNT_MISMATCH'
    );
    assert.equal((await fx.authority.getLicense('lic_'+activationId)).state,'pending');
  }
});

test('E2E-07 Pro renewal charges the monthly plan price, extends expiry and issues exactly one new lease', async () => {
  const fx=fixture();
  await buy(fx,{plan:'pro',activationId:'e2e07',customerId:'e2e07',eventId:'evt_e2e07_initial'});
  const renewed=await buy(fx,{plan:'pro',activationId:'e2e07',customerId:'e2e07',eventId:'evt_e2e07_renewal',billingReason:'renewal',total:49900});
  assert.equal(renewed.result.status,'processed');
  assert.equal(renewed.result.license.payload.expiresAt,RENEWS_AT);
  assert.equal(renewed.result.license.payload.plan,'pro');
  assert.equal((await fx.authority.getLicense('lic_e2e07')).leaseGeneration,2);
  assert.equal((await fx.delivery.list()).length,2);
});

test('E2E-08 Enterprise + Protection renewal does not re-charge the one-time add-on', async () => {
  const fx=fixture();
  await buy(fx,{plan:'enterprise-shield',addon:true,activationId:'e2e08',customerId:'e2e08',eventId:'evt_e2e08_initial',total:249800});
  const renewed=await buy(fx,{plan:'enterprise-shield',addon:true,activationId:'e2e08',customerId:'e2e08',eventId:'evt_e2e08_renewal',billingReason:'renewal',total:149900});
  assert.equal(renewed.result.status,'processed');
  assert.equal(renewed.result.license.payload.extensions.commercial.addOns[0].id,'protection-engine');
  assert.equal((await fx.authority.getLicense('lic_e2e08')).leaseGeneration,2);
  assert.equal((await fx.delivery.list()).length,2);
});

test('E2E-09 exact replay, concurrent renewal idempotency and delivery idempotency', async () => {
  const fx=fixture();
  fx.idempotency=createMemoryBillingIdempotencyStore();
  const first=await buy(fx,{plan:'pro',activationId:'e2e09',customerId:'8009',eventId:'evt_e2e09'});
  assert.equal(first.result.status,'processed');

  const replayPayload=payload({eventId:'evt_e2e09',plan:'pro',customerId:'8009',activationId:'e2e09',billingReason:'initial',addon:false,total:49900,variantId:101});
  const replayBody=Buffer.from(JSON.stringify(replayPayload));
  const replay=await adapterFor(fx).handleWebhook({
    rawBody:replayBody,
    signature:calculateLemonSqueezySignature(replayBody,'commercial-ten-e2e-secret'),
    eventName:'subscription_payment_success'
  });
  assert.equal(replay.status,'duplicate');
  assert.equal((await fx.authority.getLicense('lic_e2e09')).leaseGeneration,1);

  const renewalPayment={
    authenticated:true,
    provider:'lemon-squeezy',
    eventId:'evt_e2e09_renewal',
    eventHash:'e'.repeat(64),
    billingReason:'renewal',
    status:'paid',
    plan:'pro',
    customerId:'8009',
    repository:REPO,
    currency:'USD',
    amountMinor:49900,
    variantId:'101',
    subscriptionId:'sub_e2e09',
    providerCustomerId:'8009',
    entitlementExpiresAt:NEXT_PERIOD_AT
  };
  const results=await Promise.all(Array.from({length:16},()=>fx.fulfillment.fulfillPayment({
    activationId:'e2e09',
    payment:renewalPayment
  })));
  assert.equal(results.filter(r=>r.status==='processed').length,1);
  assert.equal(results.filter(r=>r.status==='duplicate').length,15);
  assert.equal((await fx.authority.getLicense('lic_e2e09')).leaseGeneration,2);

  const delivered=await fx.fulfillment.deliverLicense({activationId:'e2e09'});
  const deliveredReplay=await fx.fulfillment.deliverLicense({activationId:'e2e09'});
  assert.equal(delivered.status,'processed');
  assert.equal(deliveredReplay.status,'duplicate');
  assert.equal((await fx.delivery.list()).length,2);
});

test('E2E-10 security/cancellation lifecycle: wrong correlation is blocked, cancellation prevents later fulfillment', async () => {
  const fx=fixture();
  await fx.fulfillment.prepareActivation({activationId:'e2e10',customerId:'8010',customerEmail:'8010@example.com',plan:'pro',repoUrl:REPO,repositoryBinding:binding()});
  await assert.rejects(
    () => fx.fulfillment.fulfillPayment({activationId:'e2e10',payment:{authenticated:true,provider:'lemon-squeezy',eventId:'wrong',eventHash:'c'.repeat(64),billingReason:'initial',status:'paid',plan:'pro',customerId:'other',repository:REPO,currency:'USD',amountMinor:49900,variantId:'101',subscriptionId:'sub_wrong',entitlementExpiresAt:RENEWS_AT}}),
    e => e.code === 'FULFILLMENT_CUSTOMER_MISMATCH'
  );
  assert.equal((await fx.authority.getLicense('lic_e2e10')).state,'pending');
  await buy(fx,{plan:'pro',activationId:'e2e10',customerId:'e2e10',eventId:'evt_e2e10'});
  const cancelled=await fx.fulfillment.cancelActivation({activationId:'e2e10',provider:'lemon-squeezy',reason:'subscription-cancelled'});
  assert.equal(cancelled.status,'processed');
  assert.equal((await fx.authority.getLicense('lic_e2e10')).state,'cancelled');
  await assert.rejects(
    () => fx.fulfillment.fulfillPayment({activationId:'e2e10',payment:{authenticated:true,provider:'lemon-squeezy',eventId:'late',eventHash:'d'.repeat(64),billingReason:'renewal',status:'paid',plan:'pro',customerId:'8010',repository:REPO,currency:'USD',amountMinor:49900,variantId:'101',subscriptionId:'sub_e2e10',providerCustomerId:'8010',entitlementExpiresAt:LATE_RENEWAL_AT}}),
    e => e.code === 'FULFILLMENT_ACTIVATION_CANCELLED'
  );
  await assert.rejects(() => fx.fulfillment.deliverLicense({activationId:'e2e10'}), e => e.code === 'FULFILLMENT_DELIVERY_CANCELLED');
});
