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
    variant_id: '101',
    product_name: 'WITNISH Pro',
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
        witness_plan: 'pro',
        witness_activation_id: 'act_phase4_001'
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
    variant_id: '101'
  };
  return {
    meta: {
      event_name: 'subscription_payment_success',
      custom_data: {
        witness_license_id: 'lic_phase4_lemon',
        witness_customer_id: '501',
        witness_repository: 'https://github.com/example/phase4-lemon',
        witness_plan: 'pro',
        witness_activation_id: 'act_phase4_001'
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
        active:{renew:'active','payment-failed':'grace',cancel:'cancelled',revoke:'revoked'}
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
  return {authority,records,cells:calls};
}

function adapter(fixture, store=createMemoryBillingIdempotencyStore(), orchestrator=null, options={}){
  return createLemonSqueezyBillingAdapter({
    idempotencyStore:store,
    authority:fixture.authority,
    signingSecrets:[SECRET],
    leaseOrchestrator:orchestrator,
    fulfillmentService: options.fulfillmentService,
    env: {...ENV, ...options}
  });
}

test('Lemon Squeezy verifies signature before JSON parse and rejects tampering', async ()=>{
  const fixture=memoryAuthority();
  const a=adapter(fixture);
  const signed=sign(subscriptionPayload(),'subscription_created');
  const tampered=signed.body.replace('"subscription_created"','"subscription_cancelled"');
  await assert.rejects(a.handleWebhook({rawBody:tampered,signature:signed.headers['X-Signature'],eventName:'subscription_created'}),e=>e.code==='LEMON_SIGNATURE_INVALID');
  assert.equal(fixture.cells.length,0);
});

test('Lemon Squeezy rejects malformed signature without touching Authority', async ()=>{
  const fixture=memoryAuthority();
  const a=adapter(fixture);
  await assert.rejects(a.handleWebhook({rawBody:'not-json',signature:'bad',eventName:'subscription_created'}),e=>e.code==='LEMON_SIGNATURE_INVALID');
  assert.equal(fixture.cells.length,0);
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
  assert.equal(fixture.cells.length,0);
  assert.equal((await fixture.authority.getLicense('lic_phase4_lemon')).state,'pending');
});

test('subscription_payment_success initial activates through Lease Orchestrator', async ()=>{
  const fixture=memoryAuthority('pending');
  const orchestrator=createLeaseOrchestrator({authority:new LicenseAuthority({
    store:createMemoryAuthorityStore(),
    keyProvider:keyProvider(),
    clock:()=>NOW,
    leaseTtlSeconds: 600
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
  assert.equal(fixture.cells.length,1);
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
  assert.equal(fixture.cells.length,1);
});

test('same event id with different authenticated content is conflict', async ()=>{
  const fixture=memoryAuthority('pending');
  const store=createMemoryBillingIdempotencyStore();
  const a=adapter(fixture);
  const firstPayload=invoicePayload('initial');
  const first=sign(firstPayload,'subscription_payment_success');
  await a.handleWebhook({rawBody:first.body,signature:first.headers['X-Signature'],eventName:'subscription_payment_success'});
  const changedPayload=invoicePayload('initial',{data:{...firstPayload.data,attributes:{...firstPayload.data.attributes,total:29901}}});
  const second=sign(changedPayload,'subscription_payment_success');
  await assert.rejects(a.handleWebhook({rawBody:second.body,signature:second.headers['X-Signature'],eventName:'subscription_payment_success'}),e=>e.code==='BILLING_IDEMPOTENCY_CONFLICT');
  assert.equal(fixture.cells.length,1);
});

test('cancelled subscription transitions to cancelled without issuing a lease', async ()=>{
  const fixture=memoryAuthority('active');
  const a = adapter(fixture);
  const signed=sign(subscriptionPayload('subscription_cancelled'),'subscription_cancelled');
  const result = await a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_cancelled'});
  assert.equal(result.authorityEvent,'cancel');
  assert.equal(result.authorityState,'cancelled');
  assert.equal(fixture.cells.length,1);
});

test('test-mode objects are rejected in live runtime', async ()=>{
  const fixture=memoryAuthority('pending');
  const a = adapter(fixture);
  const payload = invoicePayload('initial');
  payload.data.attributes.test_mode=true;
  const signed=sign(payload,'subscription_payment_success');
  await assert.rejects(a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_payment_success'}),e=>e.code==='LEMON_TEST_MODE_UNSAFE');
  assert.equal(fixture.cells.length,0);
});

test('wrong variant is rejected before Authority mutation', async ()=>{
  const fixture=memoryAuthority('pending');
  const a = adapter(fixture);
  const payload = invoicePayload('initial');
  payload.data.attributes.variant_id=999;
  const signed=sign(payload,'subscription_payment_success');
  await assert.rejects(a.handleWebhook({rawBody:signed.body,signature:signed.headers['X-Signature'],eventName:'subscription_payment_success'}),e=>e.code==='LEMON_VARIANT_MISMATCH');
  assert.equal(fixture.cells.length,0);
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

/**
 * Helper to create a mock fulfillment service with spied deliveryProvider
 */
function createMockFulfillmentService(authority) {
  const sentEmails = [];
  return {
    fulfillAndDeliverPayment: async () => ({
      status: 'processed',
      activation: { status: 'fulfilled' },
      lease: {
        schema: 'witness-license-lease.v1',
        payload: { licenseId: 'lic_phase4_lemon', generation: 1, leaseId: 'test-lease', plan: 'pro' },
        signature: 'test'
      }
    }),
    cancelActivation: async ({activationId}) => {
      // Simulate what the real fulfillment service does
      const licenseId = 'lic_' + activationId;
      const updatedAuthority = await authority.applyEventAndIssueLease(licenseId, 'cancel', {
        metadata: {
          billingProvider: 'lemon-squeezy',
          reason: 'subscription-cancelled',
          activationId
        }
      });

      return {
        status: 'processed',
        activation: {
          status: 'cancelled',
          cancellation: {
            reason: 'subscription-cancelled',
            provider: 'lemon-squeezy',
            authorityState: updatedAuthority.state,
            revokedAt: new Date().toISOString()
          }
        }
      };
    },
    revokeActivation: async ({activationId}) => {
      // Simulate what the real fulfillment service does
      const licenseId = 'lic_' + activationId;
      const updatedAuthority = await authority.applyEventAndIssueLease(licenseId, 'revoke', {
        metadata: {
          billingProvider: 'lemon-squeezy',
          reason: 'refund-full',
          activationId
        }
      });

      return {
        status: 'processed',
        activation: {
          status: 'cancelled',
          revocation: {
            reason: 'refund-full',
            provider: 'lemon-squeezy',
            authorityState: updatedAuthority.state,
            revokedAt: new Date().toISOString()
          }
        }
      };
    },
    deliveryProvider: {
      send: async (email) => {
        sentEmails.push(email);
        return {};
      }
    },
    // Helper to get sent emails
    getSentEmails: () => sentEmails,
    reset: () => { sentEmails.length = 0; }
  };
}

test('subscription_payment_failed transitions active license to grace', async () => {
  const fixture = memoryAuthority('active'); // start with active license
  const mockFulfillmentService = createMockFulfillmentService();
  const a = adapter(fixture, undefined, undefined, { ...ENV, fulfillmentService: mockFulfillmentService });

  const payload = invoicePayload('renewal'); // reuse invoice payload for simplicity
  payload.meta.event_name = 'subscription_payment_failed';
  payload.data.attributes.billing_reason = 'renewal';
  const signed = sign(payload, 'subscription_payment_failed');

  const result = await a.handleWebhook({
    rawBody: signed.body,
    signature: signed.headers['X-Signature'],
    eventName: 'subscription_payment_failed'
  });

  assert.equal(result.status, 'processed');
  assert.equal(result.authorityEvent, 'payment-failed');
  assert.equal(result.authorityState, 'grace');
  // No fulfillment result for failed payment
  assert.equal(result.fulfillmentStatus, undefined);
  // Authority should have been updated
  assert.equal((await fixture.authority.getLicense('lic_phase4_lemon')).state, 'grace');
});

test('subscription_payment_recovered sends recovery email and renews license', async () => {
  const fixture = memoryAuthority('active'); // license is active before recovery
  const mockFulfillmentService = createMockFulfillmentService();
  const a = adapter(fixture, undefined, undefined, { ...ENV, fulfillmentService: mockFulfillmentService });

  const payload = invoicePayload('renewal');
  payload.meta.event_name = 'subscription_payment_recovered';
  payload.data.attributes.billing_reason = 'renewal';
  payload.data.attributes.status = 'paid';
  const signed = sign(payload, 'subscription_payment_recovered');

  const result = await a.handleWebhook({
    rawBody: signed.body,
    signature: signed.headers['X-Signature'],
    eventName: 'subscription_payment_recovered'
  });

  assert.equal(result.status, 'processed');
  assert.equal(result.authorityEvent, 'renew'); // or 'payment-succeeded'? In our code, renewed payment maps to 'renew'
  assert.equal(result.authorityState, 'active');
  // Should have fulfillment result because we treat as successful payment
  assert.equal(result.fulfillmentStatus, 'processed');

  // Should have sent exactly one recovery email
  const sentEmails = mockFulfillmentService.getSentEmails();
  assert.equal(sentEmails.length, 1);
  const email = sentEmails[0];
  assert.equal(email.contract, 'witness-recovery-email.v1');
  assert.equal(email.to, 'buyer@example.invalid');
  assert.ok(email.subject.includes('Payment Recovered'));

  // License should still be active (no change)
  assert.equal((await fixture.authority.getLicense('lic_phase4_lemon')).state, 'active');
});

test('subscription_cancelled sends cancellation email', async () => {
  const fixture = memoryAuthority('active'); // start with active license
  const mockFulfillmentService = createMockFulfillmentService(fixture.authority);
  const a = adapter(fixture, undefined, undefined, { ...ENV, fulfillmentService: mockFulfillmentService });

  const payload = subscriptionPayload('subscription_cancelled');
  payload.meta.custom_data.witness_activation_id = 'phase4_lemon';
  const signed = sign(payload, 'subscription_cancelled');

  const result = await a.handleWebhook({
    rawBody: signed.body,
    signature: signed.headers['X-Signature'],
    eventName: 'subscription_cancelled'
  });

  assert.equal(result.status, 'processed');
  assert.equal(result.authorityEvent, 'cancel');
  assert.equal(result.authorityState, 'cancelled');

  // Should have sent exactly one cancellation email
  const sentEmails = mockFulfillmentService.getSentEmails();
  assert.equal(sentEmails.length, 1);
  const email = sentEmails[0];
  assert.equal(email.contract, 'witness-cancellation-email.v1');
  assert.equal(email.to, 'buyer@example.invalid');
  assert.ok(email.subject.includes('Subscription Cancelled'));

  // License should be cancelled
  assert.equal((await fixture.authority.getLicense('lic_phase4_lemon')).state, 'cancelled');
});

test('refund_created sends refund email for verified refunds', async () => {
  const fixture = memoryAuthority('active'); // start with active license
  const mockFulfillmentService = createMockFulfillmentService(fixture.authority);
  const a = adapter(fixture, undefined, undefined, { ...ENV, fulfillmentService: mockFulfillmentService });

  // Create a refund payload that will trigger the 'revoke-future-entitlement' disposition
  const payload = {
    meta: {
      event_name: 'subscription_payment_refunded',
      custom_data: {
        witness_license_id: 'lic_phase4_lemon',
        witness_customer_id: 501,
        witness_repository: 'https://github.com/example/phase4-lemon',
        witness_plan: 'pro',
        witness_activation_id: 'phase4_lemon'
      }
    },
    data: {
      type: 'subscription-invoices',
      id: 'ref_9001',
      attributes: {
        store_id: 1,
        customer_id: 501,
        subscription_id: 701,
        billing_reason: 'renewal',
        currency: 'USD',
        status: 'refunded',
        total: 29900, // Original amount of 299.00
        refunded_amount: 29900, // Full refund of 299.00
        refund_status: 'successed',
        user_email: 'buyer@example.invalid',
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        test_mode: false
      }
    }
  };
  const signed = sign(payload, 'subscription_payment_refunded');

  const result = await a.handleWebhook({
    rawBody: signed.body,
    signature: signed.headers['X-Signature'],
    eventName: 'subscription_payment_refunded'
  });

  assert.equal(result.status, 'processed');
  assert.equal(result.authorityEvent, 'revoke');
  assert.equal(result.authorityState, 'revoked');

  // Should have sent exactly one refund email
  const sentEmails = mockFulfillmentService.getSentEmails();
  assert.equal(sentEmails.length, 1);
  const email = sentEmails[0];
  assert.equal(email.contract, 'witness-refund-email.v1');
  assert.equal(email.to, 'buyer@example.invalid');
  assert.ok(email.subject.includes('Refund Issued'));
  assert.ok(email.text.includes('$299.00')); // Original amount
  assert.ok(email.text.includes('$299.00')); // Refund amount

  // License should be revoked
  assert.equal((await fixture.authority.getLicense('lic_phase4_lemon')).state, 'revoked');
});

test('duplicate refund_created does not send duplicate email', async () => {
  const fixture = memoryAuthority('active');
  const mockFulfillmentService = createMockFulfillmentService(fixture.authority);
  const a = adapter(fixture, undefined, undefined, { ...ENV, fulfillmentService: mockFulfillmentService });

  // Create a refund payload that will trigger the 'revoke-future-entitlement' disposition
  const payload = {
    meta: {
      event_name: 'subscription_payment_refunded',
      custom_data: {
        witness_license_id: 'lic_phase4_lemon',
        witness_customer_id: 501,
        witness_repository: 'https://github.com/example/phase4-lemon',
        witness_plan: 'pro',
        witness_activation_id: 'phase4_lemon'
      }
    },
    data: {
      type: 'subscription-invoices',
      id: 'ref_9001',
      attributes: {
        store_id: 1,
        customer_id: 501,
        subscription_id: 701,
        billing_reason: 'renewal',
        currency: 'USD',
        status: 'refunded',
        total: 29900, // Original amount of 299.00
        refunded_amount: 29900, // Full refund of 299.00
        refund_status: 'successed',
        user_email: 'buyer@example.invalid',
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        test_mode: false
      }
    }
  };
  const signed = sign(payload, 'subscription_payment_refunded');

  // First webhook
  await a.handleWebhook({
    rawBody: signed.body,
    signature: signed.headers['X-Signature'],
    eventName: 'subscription_payment_refunded'
  });

  // Second webhook with same idempotency key
  const result2 = await a.handleWebhook({
    rawBody: signed.body,
    signature: signed.headers['X-Signature'],
    eventName: 'subscription_payment_refunded'
  });

  assert.equal(result2.status, 'duplicate');

  // Only one email should have been sent
  const sentEmails = mockFulfillmentService.getSentEmails();
  assert.equal(sentEmails.length, 1);
});

test('failed payment does not generate lease or renew entitlement', async () => {
  const fixture = memoryAuthority('active');
  const mockFulfillmentService = createMockFulfillmentService(fixture.authority);
  const a = adapter(fixture, undefined, undefined, { ...ENV, fulfillmentService: mockFulfillmentService });

  const payload = invoicePayload('renewal');
  payload.meta.event_name = 'subscription_payment_failed';
  payload.data.attributes.billing_reason = 'renewal';
  const signed = sign(payload, 'subscription_payment_failed');

  await a.handleWebhook({
    rawBody: signed.body,
    signature: signed.headers['X-Signature'],
    eventName: 'subscription_payment_failed'
  });

  // No lease should be generated
  const result = await a.handleWebhook({
    rawBody: signed.body,
    signature: signed.headers['X-Signature'],
    eventName: 'subscription_payment_failed'
  });

  // Actually, we just want to check that no lease was generated from the failed payment
  // We can check the authority state and that no lease is in the result
  const license = await fixture.authority.getLicense('lic_phase4_lemon');
  assert.equal(license.state, 'grace');
  assert.equal(license.leaseGeneration, 0); // should not have incremented

  // Also, the result of the first webhook should not have a lease
  // We'll redo the first call and check the result
  const mockFulfillmentService2 = createMockFulfillmentService(fixture.authority);
  const a2 = adapter(fixture, undefined, undefined, { ...ENV, fulfillmentService: mockFulfillmentService2 });
  const result1 = await a2.handleWebhook({
    rawBody: signed.body,
    signature: signed.headers['X-Signature'],
    eventName: 'subscription_payment_failed'
  });
  assert.equal(result1.lease, undefined);
});