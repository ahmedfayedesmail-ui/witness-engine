import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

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
import {COMMERCIAL_ADDONS, COMMERCIAL_PLANS} from '../src/commercial-config.js';
import {verifyLicense} from '../src/license.js';

const NOW=new Date('2026-10-04T12:00:00.000Z');
const SECRET='protection-addon-test-secret';
const REPO='https://github.com/example/protection-repo';
const ENV=Object.freeze({
  WITNESS_LEMONSQUEEZY_STORE_ID:'1',
  WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID:'101',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID:'202',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID:'303'
});

function signed(payload){
  const body=Buffer.from(JSON.stringify(payload));
  return {
    body,
    signature:calculateLemonSqueezySignature(body,SECRET),
    eventName:'subscription_payment_success'
  };
}

function subscriptionResponse(){
  return {
    data:{
      type:'subscriptions',
      id:'9001',
      attributes:{
        store_id:1,
        customer_id:8001,
        variant_id:303,
        status:'active',
        renews_at:'2026-11-04T12:00:00.000Z',
        test_mode:false
      }
    }
  };
}

function payload(){
  return {
    meta:{
      event_name:'subscription_payment_success',
      custom_data:{
        witness_activation_id:'activation_protection_001',
        witness_license_id:'lic_activation_protection_001',
        witness_customer_id:'8001',
        witness_repository:REPO,
        witness_plan:'enterprise-shield',
        witness_addon_ids:JSON.stringify(['protection-engine'])
      }
    },
    data:{
      type:'subscription-invoices',
      id:'invoice-protection-001',
      attributes:{
        store_id:1,
        customer_id:8001,
        subscription_id:9001,
        billing_reason:'initial',
        currency:'USD',
        status:'paid',
        total:149800,
        created_at:NOW.toISOString(),
        updated_at:NOW.toISOString(),
        test_mode:false
      }
    }
  };
}

test('Lemon sandbox-shaped Enterprise + Protection Engine rehearsal fulfills the signed add-on entitlement', async()=>{
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');

  const authority=new LicenseAuthority({
    store:createMemoryAuthorityStore(),
    keyProvider:{
      async getSigner(){
        return {
          kid:'protection-lemon-test',
          async sign(bytes){
            return crypto.sign(null,bytes,privateKey).toString('base64url');
          }
        };
      }
    },
    clock:()=>new Date(NOW),
    leaseTtlSeconds:600
  });

  const fulfillmentStore=createMemoryLicenseFulfillmentStore();
  const deliverySink=createMemoryLicenseDeliverySink();
  const fulfillment=createLicenseFulfillmentService({
    authority,
    store:fulfillmentStore,
    deliveryProvider:deliverySink,
    variantResolver:async({provider,plan,addOnIds})=>{
      assert.equal(provider,'lemon-squeezy');
      assert.equal(plan,'enterprise-shield');
      assert.deepEqual(addOnIds,['protection-engine']);
      return ENV.WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID;
    },
    clock:()=>new Date(NOW),
    // The Protection Engine add-on is not on sale; this test exercises its frozen purchase path.
    allowUnavailableOffers:true
  });

  const activation=await fulfillment.prepareActivation({
    activationId:'activation_protection_001',
    customerId:'8001',
    customerEmail:'protection@example.com',
    plan:'enterprise-shield',
    repoUrl:REPO,
    addOnIds:['protection-engine'],
    repositoryBinding:{
      schema:'witness-repository-binding.v1',
      status:'verified',
      repoUrl:REPO,
      method:'test-proof',
      proofId:'protection-proof-001',
      verifiedAt:'2026-10-04T11:59:00.000Z'
    }
  });
  assert.equal(activation.status,'prepared');

  const resolver=createLemonSqueezySubscriptionResolver({
    apiKey:'sandbox-test-api-key',
    fetchImpl:async(url,options)=>{
      assert.equal(options.method,'GET');
      assert.equal(options.headers.Authorization,'Bearer sandbox-test-api-key');
      assert.equal(String(url).endsWith('/subscriptions/9001'),true);
      return {
        ok:true,
        status:200,
        async json(){return subscriptionResponse();}
      };
    },
    clock:()=>new Date(NOW)
  });

  const adapter=createLemonSqueezyBillingAdapter({
    idempotencyStore:createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets:[SECRET],
    fulfillmentService:fulfillment,
    subscriptionResolver:resolver,
    env:ENV
  });

  const request=signed(payload());
  const first=await adapter.handleWebhook({
    rawBody:request.body,
    signature:request.signature,
    eventName:request.eventName
  });

  assert.equal(first.status,'processed');
  assert.equal(first.fulfillmentStatus,'processed');
  assert.equal(first.license.payload.plan,'enterprise-shield');

  const license=first.license;
  assert.deepEqual(
    license.payload.extensions.commercial.addOns,
    [{
      id:'protection-engine',
      features:[...COMMERCIAL_ADDONS['protection-engine'].features],
      billingType:'one-time'
    }]
  );

  const verified=verifyLicense(license,{
    publicKeys:{'protection-lemon-test':publicKey},
    repoUrl:REPO,
    requiredFeatures:[...COMMERCIAL_PLANS['enterprise-shield'].features],
    expectedPlan:'enterprise-shield',
    now:NOW
  });
  assert.equal(verified.valid,true);
  assert.equal(verified.extensions.commercial.addOns[0].id,'protection-engine');

  const delivered=await fulfillment.deliverLicense({activationId:'activation_protection_001'});
  assert.equal(delivered.status,'duplicate');
  assert.equal((await deliverySink.list()).length,1);

  const replay=await adapter.handleWebhook({
    rawBody:request.body,
    signature:request.signature,
    eventName:request.eventName
  });
  assert.equal(replay.status,'duplicate');
  assert.equal((await authority.getLicense('lic_activation_protection_001')).leaseGeneration,1);
});
