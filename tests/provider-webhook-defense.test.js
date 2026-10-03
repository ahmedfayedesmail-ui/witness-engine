import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  createLemonSqueezyBillingAdapter,
  calculateLemonSqueezySignature
} from '../services/billing/lemon-squeezy-adapter.js';
import {createMemoryBillingIdempotencyStore, recordBillingEvent} from '../services/billing/idempotency-store.js';
import {createLeaseOrchestrator} from '../services/license-authority/lease-orchestrator.js';
import {LicenseAuthority, createMemoryAuthorityStore} from '../services/license-authority/core.js';
import {hashBillingEvent} from '../services/billing/contracts.js';
import {
  buildBillingDefenseProof,
  createBillingDefenseSigningBytes,
  signBillingDefenseProof,
  verifyBillingDefenseProof
} from '../src/provider-webhook-defense.js';

const SECRET = 'lemon-phase4-defense-secret';
const NOW = new Date('2026-10-04T00:00:00.000Z');
const ENV = Object.freeze({
  WITNESS_LEMONSQUEEZY_STORE_ID: '555555',
  WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID: '202'
});

function subscriptionPayload(eventName='subscription_created', overrides={}) {
  const attributes = {
    store_id: 555555,
    customer_id: 501,
    order_id: 601,
    order_item_id: 701,
    product_id: 801,
    variant_id: 101,
    product_name: 'WITNESS Pro',
    variant_name: 'Pro Monthly',
    user_name: 'Test Buyer',
    user_email: 'buyer@example.invalid',
    status: eventName === 'subscription_cancelled' ? 'cancelled' : 'active',
    status_formatted: eventName === 'subscription_cancelled' ? 'Cancelled' : 'Active',
    pause: null,
    cancelled: eventName === 'subscription_cancelled',
    trial_ends_at: null,
    billing_anchor: 4,
    first_subscription_item: {id: 1, subscription_id: 701, price_id: 901, quantity: 1, created_at: NOW.toISOString(), updated_at: NOW.toISOString()},
    urls: {},
    renews_at: NOW.toISOString(),
    ends_at: eventName === 'subscription_cancelled' ? NOW.toISOString() : null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    test_mode: false
  };
  return {
    meta: {
      event_name: eventName,
      custom_data: {
        witness_license_id: 'lic_phase4_lemon',
        witness_customer_id: '501',
        witness_repository: 'https://github.com/example/phase4-lemon',
        witness_plan: 'pro'
      }
    },
    data: {type:'subscriptions',id:'sub_phase4_001',attributes,relationships:{}},
    ...overrides
  };
}

function invoicePayload(billingReason='initial', overrides={}) {
  const attributes = {
    store_id: 555555,
    subscription_id: 701,
    customer_id: 501,
    user_name: 'Test Buyer',
    user_email: 'buyer@example.invalid',
    billing_reason: billingReason,
    card_brand: 'visa',
    card_last_four: '4242',
    currency: 'USD',
    currency_rate: '1.00000000',
    status: 'paid',
    status_formatted: 'Paid',
    refunded: false,
    refunded_at: null,
    subtotal: 29900,
    discount_total: 0,
    tax: 0,
    tax_inclusive: false,
    total: 29900,
    refunded_amount: 0,
    subtotal_usd: 29900,
    discount_total_usd: 0,
    tax_usd: 0,
    total_usd: 29900,
    refunded_amount_usd: 0,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    test_mode: false
  };
  return {
    meta: {
      event_name: 'subscription_payment_success',
      custom_data: {
        witness_license_id: 'lic_phase4_lemon',
        witness_customer_id: '501',
        witness_repository: 'https://github.com/example/phase4-lemon',
        witness_plan: 'pro'
      }
    },
    data: {
      type:'subscription-invoices',
      id: billingReason === 'initial' ? 'inv_phase4_initial' : 'inv_phase4_renewal',
      attributes,
      relationships:{subscription:{data:{type:'subscriptions',id:'701'}}}
    },
    ...overrides
  };
}

function signed(payload, eventName='subscription_payment_success', secret=SECRET) {
  const body=JSON.stringify(payload);
  return {
    body,
    signature:calculateLemonSqueezySignature(body,secret),
    eventName
  };
}

function fixture(initialState='pending') {
  const calls=[];
  const records=new Map([['lic_phase4_lemon',{
    licenseId:'lic_phase4_lemon',
    customerId:'501',
    plan:'pro',
    repoUrl:'https://github.com/example/phase4-lemon',
    state:initialState,
    leaseGeneration:0
  }]]);
  const ops=new Map();
  const authority={
    async getLicense(id){return records.get(id)||null;},
    async applyEvent(id,event){
      calls.push({id,event});
      const row=records.get(id);
      const next={pending:{'payment-succeeded':'active'},active:{renew:'active','payment-failed':'grace',cancel:'cancelled'}}[row?.state]?.[event];
      if(!next) throw new Error('test transition rejected');
      const updated={...row,state:next};
      records.set(id,updated);
      return updated;
    },
    async applyEventAndIssueLease(id,event,{operationKey}){
      if(ops.has(operationKey)) return ops.get(operationKey);
      calls.push({id,event,operationKey});
      const row=records.get(id);
      const next={pending:{'payment-succeeded':'active'},active:{renew:'active'}}[row?.state]?.[event];
      if(!next) throw new Error('test transition rejected');
      const result={status:'processed',authorityState:next,lease:{
        schema:'witness-license-lease.v1',
        payload:{licenseId:id,generation:row.leaseGeneration+1,leaseId:'lemon-lease-'+(row.leaseGeneration+1),plan:row.plan},
        signature:'test'
      }};
      records.set(id,{...row,state:next,leaseGeneration:row.leaseGeneration+1});
      ops.set(operationKey,result);
      return result;
    }
  };
  return {authority,records,calls};
}

function adapter(f, store=createMemoryBillingIdempotencyStore(), orchestrator=null){
  return createLemonSqueezyBillingAdapter({
    idempotencyStore:store,
    authority:f.authority,
    signingSecrets:[SECRET],
    leaseOrchestrator:orchestrator,
    env:ENV
  });
}

test('Lemon matrix rejects wrong signature and tampered raw body before Authority', async()=>{
  const f=fixture();
  const a=adapter(f);
  const s=signed(subscriptionPayload(),'subscription_created');
  const tampered=s.body.replace('subscription_created','subscription_cancelled');
  await assert.rejects(a.handleWebhook({rawBody:tampered,signature:s.signature,eventName:s.eventName}),e=>e.code==='LEMON_SIGNATURE_INVALID');
  assert.equal(f.calls.length,0);
});

test('Lemon matrix rejects malformed JSON after signature verification', async()=>{
  const f=fixture();
  const a=adapter(f);
  const body='{"broken":';
  const signature=calculateLemonSqueezySignature(body,SECRET);
  await assert.rejects(a.handleWebhook({rawBody:body,signature,eventName:'subscription_created'}),e=>e.code==='LEMON_PAYLOAD_INVALID');
  assert.equal(f.calls.length,0);
});

test('Lemon matrix binds X-Event-Name to meta.event_name', async()=>{
  const f=fixture();
  const a=adapter(f);
  const s=signed(subscriptionPayload(),'subscription_created');
  await assert.rejects(a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:'subscription_cancelled'}),e=>e.code==='LEMON_EVENT_NAME_MISMATCH');
  assert.equal(f.calls.length,0);
});

test('subscription_created is authenticated, variant/store-bound, and observed without entitlement activation', async()=>{
  const f=fixture('pending');
  const a=adapter(f);
  const s=signed(subscriptionPayload(),'subscription_created');
  const r=await a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName});
  assert.equal(r.observedOnly,true);
  assert.equal(r.status,'processed');
  assert.equal(f.calls.length,0);
  assert.equal(f.records.get('lic_phase4_lemon').state,'pending');
});

test('subscription_payment_success initial activates through the lease boundary', async()=>{
  const f=fixture('pending');
  const a=adapter(f,createMemoryBillingIdempotencyStore(),{apply:({licenseId,authorityEvent,operationKey,metadata})=>f.authority.applyEventAndIssueLease(licenseId,authorityEvent,{operationKey,metadata})});
  const s=signed(invoicePayload('initial'),'subscription_payment_success');
  const r=await a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName});
  assert.equal(r.status,'processed');
  assert.equal(r.authorityEvent,'payment-succeeded');
  assert.equal(r.authorityState,'active');
  assert.equal(r.lease.payload.generation,1);
});

test('subscription_payment_success renewal maps to renew', async()=>{
  const f=fixture('active');
  const a=adapter(f);
  const s=signed(invoicePayload('renewal'),'subscription_payment_success');
  const r=await a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName});
  assert.equal(r.authorityEvent,'renew');
  assert.equal(r.authorityState,'active');
  assert.equal(f.calls.length,1);
});

test('subscription_cancelled maps to cancel with no new lease', async()=>{
  const f=fixture('active');
  const a=adapter(f);
  const s=signed(subscriptionPayload('subscription_cancelled'),'subscription_cancelled');
  const r=await a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName});
  assert.equal(r.authorityEvent,'cancel');
  assert.equal(r.authorityState,'cancelled');
  assert.equal(r.lease,undefined);
});

test('exact replay is duplicate and Authority mutates once', async()=>{
  const f=fixture('pending');
  const store=createMemoryBillingIdempotencyStore();
  const a=adapter(f,store,{apply:({licenseId,authorityEvent,operationKey,metadata})=>f.authority.applyEventAndIssueLease(licenseId,authorityEvent,{operationKey,metadata})});
  const s=signed(invoicePayload('initial'),'subscription_payment_success');
  const one=await a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName});
  const two=await a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName});
  assert.equal(one.status,'processed');
  assert.equal(two.status,'duplicate');
  assert.equal(f.calls.length,1);
});

test('same authenticated event identity with different payload is a conflict', async()=>{
  const f=fixture('pending');
  const store=createMemoryBillingIdempotencyStore();
  const a=adapter(f,store,{apply:({licenseId,authorityEvent,operationKey,metadata})=>f.authority.applyEventAndIssueLease(licenseId,authorityEvent,{operationKey,metadata})});
  const firstPayload=invoicePayload('initial');
  const first=signed(firstPayload);
  await a.handleWebhook({rawBody:first.body,signature:first.signature,eventName:first.eventName});
  const changed=signed(invoicePayload('initial',{data:{...firstPayload.data,attributes:{...firstPayload.data.attributes,total:29901}}}));
  await assert.rejects(a.handleWebhook({rawBody:changed.body,signature:changed.signature,eventName:changed.eventName}),e=>e.code==='BILLING_IDEMPOTENCY_CONFLICT');
  assert.equal(f.calls.length,1);
});

test('test-mode object is rejected before Authority mutation', async()=>{
  const f=fixture('pending');
  const a=adapter(f);
  const payload=invoicePayload('initial');
  payload.data.attributes.test_mode=true;
  const s=signed(payload);
  await assert.rejects(a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName}),e=>e.code==='LEMON_TEST_MODE_UNSAFE');
  assert.equal(f.calls.length,0);
});

test('wrong store and wrong variant fail closed', async()=>{
  const f=fixture('pending');
  const a=adapter(f);
  const storePayload=invoicePayload('initial');
  storePayload.data.attributes.store_id=555554;
  let s=signed(storePayload);
  await assert.rejects(a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName}),e=>e.code==='LEMON_STORE_MISMATCH');
  const variantPayload=invoicePayload('initial');
  variantPayload.data.attributes.variant_id=999;
  s=signed(variantPayload);
  await assert.rejects(a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName}),e=>e.code==='LEMON_VARIANT_MISMATCH');
  assert.equal(f.calls.length,0);
});

test('customer and repository correlation fail closed', async()=>{
  const f=fixture('pending');
  const a=adapter(f);
  const customer=invoicePayload('initial');
  customer.meta.custom_data.witness_customer_id='other';
  let s=signed(customer);
  await assert.rejects(a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName}),e=>e.code==='LEMON_CUSTOMER_MISMATCH');
  const repo=invoicePayload('initial');
  repo.meta.custom_data.witness_repository='https://github.com/other/repo';
  s=signed(repo);
  await assert.rejects(a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName}),e=>e.code==='LEMON_REPOSITORY_MISMATCH');
  assert.equal(f.calls.length,0);
});

test('16 concurrent identical deliveries produce one lease generation', async()=>{
  const authority=new LicenseAuthority({store:createMemoryAuthorityStore(),keyProvider:{
    async getSigner(){const {privateKey}=crypto.generateKeyPairSync('ed25519');return {kid:'phase4-test',async sign(data){return crypto.sign(null,data,privateKey).toString('base64url')}}},
  },clock:()=>NOW,leaseTtlSeconds:600});
  await authority.createLicense({licenseId:'lic_phase4_lemon',customerId:'501',plan:'pro',repoUrl:'https://github.com/example/phase4-lemon'});
  const orchestrator=createLeaseOrchestrator({authority});
  const store=createMemoryBillingIdempotencyStore();
  const a=adapter({authority},store,orchestrator);
  const s=signed(invoicePayload('initial'),'subscription_payment_success');
  const results=await Promise.all(Array.from({length:16},()=>a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName})));
  assert.equal(results.length,16);
  const generations=results.map(r=>r.lease?.payload?.generation).filter(Number.isInteger);
  const leases=new Set(results.map(r=>r.lease?.payload?.leaseId).filter(Boolean));
  const current=await authority.getLicense('lic_phase4_lemon');
  assert.equal(generations.every(g=>g===1),true);
  assert.equal(leases.size,1);
  assert.equal(current.leaseGeneration,1);
  assert.equal(current.state,'active');
});

test('crash-after-authority-before-billing-ack retries through the same operation key', async()=>{
  const f=fixture('pending');
  const first=await f.authority.applyEventAndIssueLease('lic_phase4_lemon','payment-succeeded',{operationKey:'lemon:subscription_payment_success:inv_phase4_initial',metadata:{}});
  const normalized={
    schema:'witness-billing-event.v1',
    eventId:'inv_phase4_initial',
    idempotencyKey:'lemon:subscription_payment_success:inv_phase4_initial',
    provider:'lemon-squeezy',
    type:'payment.succeeded',
    customerId:'501',
    repository:'https://github.com/example/phase4-lemon',
    currency:'USD',
    amountMinor:29900,
    occurredAt:NOW.toISOString(),
    data:{licenseId:'lic_phase4_lemon',plan:'pro',lemonEventName:'subscription_payment_success',lemonResourceType:'subscription-invoices',lemonResourceId:'inv_phase4_initial',lemonCustomerId:'501',lemonSubscriptionId:'701',lemonBillingReason:'initial',lemonVariantId:101,lemonStatus:'paid',lemonTestMode:false}
  };
  const store=createMemoryBillingIdempotencyStore();
  await recordBillingEvent(store,{...normalized,eventHash:hashBillingEvent(normalized)},{status:'processing'});
  const a=adapter(f,store,{apply:({licenseId,authorityEvent,operationKey,metadata})=>f.authority.applyEventAndIssueLease(licenseId,authorityEvent,{operationKey,metadata})});
  const s=signed(invoicePayload('initial'),'subscription_payment_success');
  const recovered=await a.handleWebhook({rawBody:s.body,signature:s.signature,eventName:s.eventName});
  assert.equal(recovered.status,'processed');
  assert.equal(recovered.lease.payload.leaseId,first.lease.payload.leaseId);
  assert.equal(f.records.get('lic_phase4_lemon').leaseGeneration,1);
});

test('signed defense proof is tamper-evident', async()=>{
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const proof=buildBillingDefenseProof({
    sourceRunId:'phase4-defense-test',
    repositoryHead:'feature/lemon-squeezy-live-billing-2026-10-04',
    scenarios:[{id:'lemon-replay',provider:'lemon-squeezy',vector:'exact replay',expected:'duplicate',observed:'duplicate',passed:true,authorityMutations:1}]
  });
  const signedProof=signBillingDefenseProof(proof,{privateKey,kid:'phase4-defense-key'});
  const publicPem=publicKey.export({type:'spki',format:'pem'});
  assert.equal(verifyBillingDefenseProof(signedProof,{publicKeys:{'phase4-defense-key':publicPem}}).valid,true);
  signedProof.scenarios[0].observed='accepted';
  assert.equal(verifyBillingDefenseProof(signedProof,{publicKeys:{'phase4-defense-key':publicPem}}).valid,false);
  const bytes=createBillingDefenseSigningBytes(signedProof);
  assert.ok(bytes.length>0);
});
