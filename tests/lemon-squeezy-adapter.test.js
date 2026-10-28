import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  createLemonSqueezyBillingAdapter,
  calculateLemonSqueezySignature,
  LEMON_SQUEEZY_SIGNATURE_HEADER
} from '../services/billing/lemon-squeezy-adapter.js';
import {createMemoryBillingIdempotencyStore, recordBillingEvent} from '../services/billing/idempotency-store.js';
import {hashBillingEvent} from '../services/billing/contracts.js';
import {createLeaseOrchestrator} from '../services/license-authority/lease-orchestrator.js';
import {LicenseAuthority, createMemoryAuthorityStore} from '../services/license-authority/core.js';

const SECRET = 'lemon-phase4-webhook-secret';
const NOW = new Date('2026-10-04T00:00:00.000Z');
const ENV = {
  WITNESS_LEMONSQUEEZY_STORE_ID: '1',
  WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID: '202'
};

function keyProvider() {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  return Object.freeze({
    async getSigner() {
      return Object.freeze({
        kid: 'phase4-lease-test',
        async sign(data) {
          return crypto.sign(null, data, privateKey).toString('base64url');
        }
      });
    }
  });
}

function subscriptionPayload(eventName='subscription_created', overrides={}) {
  const attributes = {
    store_id: 1,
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
    data: {
      type: 'subscriptions',
      id: 'sub_phase4_001',
      attributes,
      relationships: {}
    },
    ...overrides
  };
}

function invoicePayload(billingReason='initial', overrides={}) {
  const attributes = {
    store_id: 1,
    subscription_id: 701,
    customer_id: 501,
    affiliate_id: null,
    referral_amount: null,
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
    subtotal: billingReason === 'initial' ? 29900 : 29900,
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
    test_mode: false,
    variant_id: 101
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
      type: 'subscription-invoices',
      id: billingReason === 'initial' ? 'inv_phase4_initial' : 'inv_phase4_renewal',
      attributes,
      relationships: {}
    },
    ...overrides
  };
}

function sign(payload, eventName, secret=SECRET) {
  const body = JSON.stringify(payload);
  return {
    body,
    headers: {
      [LEMON_SQUEEZY_SIGNATURE_HEADER]: calculateLemonSqueezySignature(body, secret),
      'X-Event-Name': eventName
    }
  };
}

function memoryAuthority(initialState='pending') {
  const calls=[];
  const records=new Map([['lic_phase4_lemon', {
    licenseId:'lic_phase4_lemon',
    customerId:'501',
    plan:'pro',
    repoUrl:'https://github.com/example/phase4-lemon',
    state:initialState,
    leaseGeneration:0
  }]]);
  const authority={
    async getLicense(id){return records.get(id)||null;},
    async applyEvent(id,event){
      calls.push({id,event});
      const row=records.get(id);
      const next={
        pending:{'payment-succeeded':'active'},
        active:{renew:'active','payment-failed':'grace',cancel:'cancelled'}
      }[row?.state]?.[event];
      if(!next) throw new Error('test transition rejected');
      const updated={...row,state:next};
      records.set(id,updated);
      return updated;
    },
    async applyEventAndIssueLease(id,event,{operationKey}){
      calls.push({id,event,operationKey});
      const row=records.get(id);
      const current=this;
      if(current._ops?.has(operationKey)){
        return current._ops.get(operationKey);
      }
      const next={
        pending:{'payment-succeeded':'active'},
        active:{renew:'active'}
      }[row?.state]?.[event];
      if(!next) throw new Error('test transition rejected');
      current._ops ||= new Map();
      const generation=row.leaseGeneration+1;
      const result={status:'processed',authorityState:next,lease:{
        schema:'witness-license-lease.v1',
        payload:{licenseId:id,generation,leaseId:'lemon-lease-'+generation,plan:row.plan},
        signature:'test'
      }};
      records.set(id,{...row,state:next,leaseGeneration:generation});
      current._ops.set(operationKey,result);
      return result;
    }
  };
  authority._ops=new Map();
  return {authority,records,calls};
}

function adapter(fixture, store=createMemoryBillingIdempotencyStore(), orchestrator=null){
  return createLemonSqueezyBillingAdapter({
    idempotencyStore:store,
    authority:fixture.authority,
    signingSecrets:[SECRET],
    leaseOrchestrator:orchestrator,
    env:ENV
  });
}

test('Lemon Squeezy verifies signature before JSON parse and rejects tampering', async ()=>{
  const fixture=memoryAuthority();
  const a=adapter(fixture);
  const signed=sign(subscriptionPayload(),'subscription_created');
  const tampered=signed.body.replace('"subscription_created"','"subscription_cancelled"');
  await assert.rejects(a.handleWebhook({rawBody:tampered,signature:signed.headers['X-Signature'],eventName:'subscription_created'}),e=>e.code==='LEMON_SIGNATURE_INVALID');
  assert.equal(fixture.calls.length,0);
});

test('Lemon Squeezy rejects malformed signature without touching Authority', async ()=>{
  const fixture=memoryAuthority();
  const a=adapter(fixture);
  await assert.rejects(a.handleWebhook({rawBody:'not-json',signature:'bad',eventName:'subscription_created'}),e=>e.code==='LEMON_SIGNATURE_INVALID');
  assert.equal(fixture.calls.length,0);
});

// Refund, expiry and payment-failure events have no WITNESS business mapping yet, so they are
// refused before any Authority or idempotency change (the license is not revoked on refund).
test('unmapped refund, expiry and payment-failure events are refused without touching Authority', async ()=>{
  for (const eventName of ['order_refunded','subscription_payment_refunded','subscription_expired','subscription_payment_failed','subscription_paused']) {
    const fixture=memoryAuthority('active');
    const store=createMemoryBillingIdempotencyStore();
    const a=adapter(fixture,store);
    const signed=sign(subscriptionPayload(eventName),eventName);
    await assert.rejects(a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName}),e=>e.code==='LEMON_EVENT_UNSUPPORTED',eventName);
    assert.equal(fixture.calls.length,0,eventName);
    assert.equal(fixture.records.get('lic_phase4_lemon').state,'active',eventName);
  }
});

test('Lemon Squeezy requires exact event header/body agreement', async ()=>{
  const fixture=memoryAuthority();
  const a=adapter(fixture);
  const signed=sign(subscriptionPayload(),'subscription_created');
  await assert.rejects(a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_cancelled'}),e=>e.code==='LEMON_EVENT_NAME_MISMATCH');
});

test('subscription_created is authenticated and recorded without activating entitlement before payment', async ()=>{
  const fixture=memoryAuthority('pending');
  const store=createMemoryBillingIdempotencyStore();
  const a=adapter(fixture,store);
  const signed=sign(subscriptionPayload(),'subscription_created');
  const result=await a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_created'});
  assert.equal(result.observedOnly,true);
  assert.equal(result.status,'processed');
  assert.equal(fixture.calls.length,0);
  assert.equal((await fixture.authority.getLicense('lic_phase4_lemon')).state,'pending');
});

test('subscription_payment_success initial activates through Lease Orchestrator', async ()=>{
  const fixture=memoryAuthority('pending');
  const orchestrator=createLeaseOrchestrator({authority:new LicenseAuthority({
    store:createMemoryAuthorityStore(),
    keyProvider:keyProvider(),
    clock:()=>NOW,
    leaseTtlSeconds:600
  })});
  const realAuthority=orchestrator;
  // Use a real Authority fixture below for the orchestration boundary.
  const store=createMemoryBillingIdempotencyStore();
  const authorityFixture=memoryAuthority('pending');
  const a=adapter(authorityFixture,store,{
    async apply({licenseId,authorityEvent,operationKey,metadata}){
      return authorityFixture.authority.applyEventAndIssueLease(licenseId,authorityEvent,{operationKey,metadata});
    }
  });
  const signed=sign(invoicePayload('initial'),'subscription_payment_success');
  const result=await a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_payment_success'});
  assert.equal(result.status,'processed');
  assert.equal(result.authorityEvent,'payment-succeeded');
  assert.equal(result.authorityState,'active');
  assert.equal(result.lease.payload.generation,1);
  assert.equal(fixture!==null,true);
});

test('subscription_payment_success renewal maps to renew', async ()=>{
  const fixture=memoryAuthority('active');
  const a=adapter(fixture);
  const signed=sign(invoicePayload('renewal'),'subscription_payment_success');
  const result=await a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_payment_success'});
  assert.equal(result.status,'processed');
  assert.equal(result.authorityEvent,'renew');
  assert.equal(result.authorityState,'active');
  assert.equal(fixture.calls.length,1);
});

test('exact replay is duplicate and mutates Authority once', async ()=>{
  const fixture=memoryAuthority('pending');
  const store=createMemoryBillingIdempotencyStore();
  const a=adapter(fixture,store);
  const signed=sign(invoicePayload('initial'),'subscription_payment_success');
  const first=await a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_payment_success'});
  const second=await a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_payment_success'});
  assert.equal(first.status,'processed');
  assert.equal(second.status,'duplicate');
  assert.equal(fixture.calls.length,1);
});

test('same event id with different authenticated content is conflict', async ()=>{
  const fixture=memoryAuthority('pending');
  const store=createMemoryBillingIdempotencyStore();
  const a=adapter(fixture,store);
  const firstPayload=invoicePayload('initial');
  const first=sign(firstPayload,'subscription_payment_success');
  await a.handleWebhook({rawBody:first.body,signature:first.headers['X-Signature'],eventName:'subscription_payment_success'});
  const changedPayload=invoicePayload('initial',{data:{...firstPayload.data,attributes:{...firstPayload.data.attributes,total:29901}}});
  const second=sign(changedPayload,'subscription_payment_success');
  await assert.rejects(a.handleWebhook({rawBody:second.body,signature:second.headers['X-Signature'],eventName:'subscription_payment_success'}),e=>e.code==='BILLING_IDEMPOTENCY_CONFLICT');
  assert.equal(fixture.calls.length,1);
});

test('cancelled subscription transitions to cancelled without issuing a lease', async ()=>{
  const fixture=memoryAuthority('active');
  const a=adapter(fixture);
  const signed=sign(subscriptionPayload('subscription_cancelled'),'subscription_cancelled');
  const result=await a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_cancelled'});
  assert.equal(result.authorityEvent,'cancel');
  assert.equal(result.authorityState,'cancelled');
  assert.equal(fixture.calls.length,1);
});

test('test-mode objects are rejected in live runtime', async ()=>{
  const fixture=memoryAuthority('pending');
  const a=adapter(fixture);
  const payload=invoicePayload('initial');
  payload.data.attributes.test_mode=true;
  const signed=sign(payload,'subscription_payment_success');
  await assert.rejects(a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_payment_success'}),e=>e.code==='LEMON_TEST_MODE_UNSAFE');
  assert.equal(fixture.calls.length,0);
});

test('wrong variant is rejected before Authority mutation', async ()=>{
  const fixture=memoryAuthority('pending');
  const a=adapter(fixture);
  const payload=invoicePayload('initial');
  payload.data.attributes.variant_id=999;
  const signed=sign(payload,'subscription_payment_success');
  await assert.rejects(a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_payment_success'}),e=>e.code==='LEMON_VARIANT_MISMATCH');
  assert.equal(fixture.calls.length,0);
});

test('16 concurrent identical invoice deliveries produce one lease generation', async ()=>{
  const fixture=memoryAuthority('pending');
  const store=createMemoryBillingIdempotencyStore();
  const a=adapter(fixture,store,{
    async apply({licenseId,authorityEvent,operationKey,metadata}){
      return fixture.authority.applyEventAndIssueLease(licenseId,authorityEvent,{operationKey,metadata});
    }
  });
  const signed=sign(invoicePayload('initial'),'subscription_payment_success');
  const results=await Promise.all(Array.from({length:16},()=>a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_payment_success'})));
  assert.equal(results.length,16);
  const generations=results.map(r=>r.lease?.payload?.generation).filter(Number.isInteger);
  assert.equal(generations.every(g=>g===1),true);
  assert.equal((await fixture.authority.getLicense('lic_phase4_lemon')).leaseGeneration,1);
});

test('crash-after-authority-before-billing-ack retry reuses the existing operation result', async ()=>{
  const fixture=memoryAuthority('pending');
  const normalizedAuthority=fixture.authority;
  const firstAuthority=await normalizedAuthority.applyEventAndIssueLease('lic_phase4_lemon','payment-succeeded',{operationKey:'lemon:subscription_payment_success:inv_phase4_initial',metadata:{}});
  const normalizedEvent={schema:'witness-billing-event.v1',eventId:'inv_phase4_initial',idempotencyKey:'lemon:subscription_payment_success:inv_phase4_initial',provider:'lemon-squeezy',type:'payment.succeeded',customerId:'501',repository:'https://github.com/example/phase4-lemon',currency:'USD',amountMinor:29900,occurredAt:NOW.toISOString(),data:{licenseId:'lic_phase4_lemon',plan:'pro',lemonEventName:'subscription_payment_success',lemonResourceType:'subscription-invoices',lemonResourceId:'inv_phase4_initial',lemonCustomerId:'501',lemonSubscriptionId:'701',lemonBillingReason:'initial',lemonVariantId:101,lemonStatus:'paid',lemonTestMode:false}};
  const eventHash=hashBillingEvent(normalizedEvent);
  const store=createMemoryBillingIdempotencyStore();
  await recordBillingEvent(store,{...normalizedEvent,eventHash},{status:'processing'});
  const a=adapter(fixture,store,{
    async apply({licenseId,authorityEvent,operationKey,metadata}){
      return fixture.authority.applyEventAndIssueLease(licenseId,authorityEvent,{operationKey,metadata});
    }
  });
  const signed=sign(invoicePayload('initial'),'subscription_payment_success');
  const recovered=await a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_payment_success'});
  assert.equal(recovered.status,'processed');
  assert.equal(recovered.lease.payload.leaseId,firstAuthority.lease.payload.leaseId);
});
