import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  createStripeBillingAdapter,
  createStripeTestSignature
} from '../services/billing/stripe-adapter.js';
import {
  createPaymobBillingAdapter,
  createPaymobTestHmac
} from '../services/billing/paymob-adapter.js';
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

const STRIPE_SECRET = 'whsec_phase3_defense_secret';
const PAYMOB_SECRET = 'phase3-paymob-hmac-secret';
const NOW = new Date('2026-10-02T07:00:00.000Z');

function createKeyProvider() {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  return Object.freeze({
    async getSigner() {
      return Object.freeze({
        kid: 'phase3-lease-test',
        async sign(data) {
          return crypto.sign(null, data, privateKey).toString('base64url');
        }
      });
    }
  });
}

function stripeEvent(overrides = {}) {
  return {
    id: 'evt_phase3_stripe_001',
    type: 'invoice.paid',
    created: Math.floor(NOW.getTime() / 1000),
    data: {
      object: {
        id: 'in_phase3_001',
        object: 'invoice',
        customer: 'cus_phase3_001',
        subscription: 'sub_phase3_001',
        amount_paid: 29900,
        amount_due: 29900,
        currency: 'usd',
        billing_reason: 'subscription_create',
        metadata: {
          witness_license_id: 'lic_phase3_stripe',
          witness_repository: 'https://github.com/example/phase3',
          witness_plan: 'pro'
        },
        lines: {data: [{price: {recurring: {interval: 'month'}, unit_amount: 29900}}]}
      }
    },
    ...overrides
  };
}

function paymobObject(overrides = {}) {
  return {
    id: 293000001,
    amount_cents: 1555000,
    created_at: NOW.toISOString(),
    currency: 'EGP',
    error_occured: false,
    has_parent_transaction: false,
    integration_id: 4097558,
    is_3d_secure: true,
    is_auth: false,
    is_capture: false,
    is_refunded: false,
    is_standalone_payment: true,
    is_voided: false,
    pending: false,
    success: true,
    owner: 302852,
    order: {
      id: 217500001,
      merchant_order_id: 'phase3-merchant-001'
    },
    source_data: {pan: '2346', sub_type: 'MasterCard', type: 'card'},
    payment_key_claims: {
      extra: {
        witness_license_id: 'lic_phase3_paymob',
        witness_customer_id: 'cus_phase3_paymob',
        witness_repository: 'https://github.com/example/phase3-paymob',
        witness_plan: 'pro',
        witness_billing_reason: 'initial'
      }
    },
    ...overrides
  };
}

function memoryStripeAuthority(initialState = 'pending') {
  const calls = [];
  const records = new Map([[
    'lic_phase3_stripe',
    {
      licenseId: 'lic_phase3_stripe',
      customerId: 'cus_phase3_001',
      plan: 'pro',
      repoUrl: 'https://github.com/example/phase3',
      state: initialState,
      leaseGeneration: 0
    }
  ]]);
  const authority = {
    async getLicense(id) { return records.get(id) || null; },
    async applyEvent(id, event) {
      calls.push({id, event});
      const row = records.get(id);
      const next = {
        pending: {'payment-succeeded': 'active'},
        active: {renew: 'active', 'payment-failed': 'grace'}
      }[row?.state]?.[event];
      if (!next) throw new Error('test transition rejected');
      const updated = {...row, state: next};
      records.set(id, updated);
      return updated;
    },
    async applyEventAndIssueLease(id, event, {operationKey}) {
      calls.push({id, event, operationKey});
      const row = records.get(id);
      const next = {
        pending: {'payment-succeeded': 'active'},
        active: {renew: 'active', 'payment-failed': 'grace'}
      }[row?.state]?.[event];
      if (!next) throw new Error('test transition rejected');
      const generation = row.leaseGeneration + 1;
      const updated = {...row, state: next, leaseGeneration: generation};
      records.set(id, updated);
      return {
        status: 'processed',
        authorityState: next,
        lease: {
          schema: 'witness-license-lease.v1',
          payload: {licenseId: id, generation, leaseId: 'lease-phase3-' + generation, plan: row.plan},
          signature: 'test'
        }
      };
    }
  };
  return {authority, records, calls};
}

function memoryPaymobAuthority(initialState = 'pending') {
  const calls = [];
  const records = new Map([[
    'lic_phase3_paymob',
    {
      licenseId: 'lic_phase3_paymob',
      customerId: 'cus_phase3_paymob',
      plan: 'pro',
      repoUrl: 'https://github.com/example/phase3-paymob',
      state: initialState,
      leaseGeneration: 0
    }
  ]]);
  const authority = {
    async getLicense(id) { return records.get(id) || null; },
    async applyEvent(id, event) {
      calls.push({id, event});
      const row = records.get(id);
      const next = {
        pending: {'payment-succeeded': 'active'},
        active: {renew: 'active', 'payment-failed': 'grace'}
      }[row?.state]?.[event];
      if (!next) throw new Error('test transition rejected');
      const updated = {...row, state: next};
      records.set(id, updated);
      return updated;
    },
    async applyEventAndIssueLease(id, event, {operationKey}) {
      calls.push({id, event, operationKey});
      const row = records.get(id);
      const next = {
        pending: {'payment-succeeded': 'active'},
        active: {renew: 'active', 'payment-failed': 'grace'}
      }[row?.state]?.[event];
      if (!next) throw new Error('test transition rejected');
      const generation = row.leaseGeneration + 1;
      const updated = {...row, state: next, leaseGeneration: generation};
      records.set(id, updated);
      return {
        status: 'processed',
        authorityState: next,
        lease: {
          schema: 'witness-license-lease.v1',
          payload: {licenseId: id, generation, leaseId: 'paymob-lease-phase3-' + generation, plan: row.plan},
          signature: 'test'
        }
      };
    }
  };
  return {authority, records, calls};
}

function stripeAdapter(fixture, store = createMemoryBillingIdempotencyStore(), leaseOrchestrator = null) {
  return createStripeBillingAdapter({
    idempotencyStore: store,
    authority: fixture.authority,
    webhookSecrets: [STRIPE_SECRET],
    clock: () => NOW,
    leaseOrchestrator
  });
}

function stripeSignedBody(event, secret = STRIPE_SECRET) {
  const body = JSON.stringify(event);
  return {body, signature: createStripeTestSignature(body, secret, Math.floor(NOW.getTime() / 1000))};
}

function paymobAdapter(fixture, store = createMemoryBillingIdempotencyStore(), leaseOrchestrator = null) {
  return createPaymobBillingAdapter({
    idempotencyStore: store,
    authority: fixture.authority,
    hmacSecrets: [PAYMOB_SECRET],
    leaseOrchestrator
  });
}

test('provider webhook defense matrix blocks hostile inputs before Authority mutation', async () => {
  const scenarios = [];

  {
    const fixture = memoryStripeAuthority('pending');
    const adapter = stripeAdapter(fixture);
    const signed = stripeSignedBody(stripeEvent(), 'wrong-secret');
    await assert.rejects(adapter.handleWebhook({rawBody:signed.body, signatureHeader:signed.signature}), e => e.code === 'STRIPE_SIGNATURE_INVALID');
    scenarios.push({id:'stripe-signature-001',provider:'stripe',vector:'wrong secret',expected:'reject',observed:'STRIPE_SIGNATURE_INVALID',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length, 0);
  }

  {
    const fixture = memoryStripeAuthority('pending');
    const adapter = stripeAdapter(fixture);
    const signed = stripeSignedBody(stripeEvent());
    const tampered = signed.body.replace('invoice.paid','invoice.payment_failed');
    await assert.rejects(adapter.handleWebhook({rawBody:tampered, signatureHeader:signed.signature}), e => e.code === 'STRIPE_SIGNATURE_INVALID');
    scenarios.push({id:'stripe-signature-002',provider:'stripe',vector:'tampered body',expected:'reject',observed:'STRIPE_SIGNATURE_INVALID',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length, 0);
  }

  {
    const fixture = memoryStripeAuthority('pending');
    const adapter = stripeAdapter(fixture);
    const body = JSON.stringify(stripeEvent());
    const signature = createStripeTestSignature(body, STRIPE_SECRET, Math.floor(NOW.getTime()/1000)-301);
    await assert.rejects(adapter.handleWebhook({rawBody:body,signatureHeader:signature}), e => e.code === 'STRIPE_SIGNATURE_TIMESTAMP_OUT_OF_TOLERANCE');
    scenarios.push({id:'stripe-freshness-001',provider:'stripe',vector:'stale timestamp',expected:'reject',observed:'STRIPE_SIGNATURE_TIMESTAMP_OUT_OF_TOLERANCE',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,0);
  }

  {
    const fixture = memoryStripeAuthority('pending');
    const adapter = stripeAdapter(fixture);
    await assert.rejects(adapter.handleWebhook({rawBody:JSON.stringify(stripeEvent()),signatureHeader:'malformed'}), e => e.code === 'STRIPE_SIGNATURE_HEADER_INVALID');
    scenarios.push({id:'stripe-format-001',provider:'stripe',vector:'malformed header',expected:'reject',observed:'STRIPE_SIGNATURE_HEADER_INVALID',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,0);
  }

  {
    const fixture = memoryStripeAuthority('pending');
    const adapter = stripeAdapter(fixture);
    const event = stripeEvent({type:'customer.created',data:{object:{id:'cus_bad'}}});
    const signed = stripeSignedBody(event);
    await assert.rejects(adapter.handleWebhook({rawBody:signed.body,signatureHeader:signed.signature}), e => e.code === 'STRIPE_EVENT_UNSUPPORTED');
    scenarios.push({id:'stripe-policy-001',provider:'stripe',vector:'unsupported event',expected:'reject',observed:'STRIPE_EVENT_UNSUPPORTED',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,0);
  }

  {
    const fixture = memoryStripeAuthority('pending');
    const adapter = stripeAdapter(fixture);
    const event = stripeEvent({data:{object:{...stripeEvent().data.object,metadata:{witness_license_id:'lic_phase3_stripe',witness_repository:'https://github.com/other/repo',witness_plan:'pro'}}}});
    const signed = stripeSignedBody(event);
    await assert.rejects(adapter.handleWebhook({rawBody:signed.body,signatureHeader:signed.signature}), e => e.code === 'STRIPE_REPOSITORY_MISMATCH');
    scenarios.push({id:'stripe-correlation-001',provider:'stripe',vector:'repository mismatch',expected:'reject',observed:'STRIPE_REPOSITORY_MISMATCH',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,0);
  }

  {
    const fixture = memoryStripeAuthority('active');
    const store = createMemoryBillingIdempotencyStore();
    const adapter = stripeAdapter(fixture, store);
    const signed = stripeSignedBody(stripeEvent({data:{object:{...stripeEvent().data.object,billing_reason:'subscription_cycle'}}}));
    const first = await adapter.handleWebhook({rawBody:signed.body,signatureHeader:signed.signature});
    const second = await adapter.handleWebhook({rawBody:signed.body,signatureHeader:signed.signature});
    assert.equal(first.status,'processed');
    assert.equal(second.status,'duplicate');
    assert.equal(fixture.calls.length,1);
    scenarios.push({id:'stripe-replay-001',provider:'stripe',vector:'exact replay',expected:'duplicate',observed:'duplicate',passed:true,authorityMutations:fixture.calls.length});
  }

  {
    const fixture = memoryStripeAuthority('active');
    const store = createMemoryBillingIdempotencyStore();
    const adapter = stripeAdapter(fixture, store);
    const first = stripeSignedBody(stripeEvent({data:{object:{...stripeEvent().data.object,billing_reason:'subscription_cycle'}}}));
    const changed = stripeEvent({data:{object:{...stripeEvent().data.object,id:'in_phase3_changed',billing_reason:'subscription_cycle'}}});
    const second = stripeSignedBody(changed);
    await adapter.handleWebhook({rawBody:first.body,signatureHeader:first.signature});
    await assert.rejects(adapter.handleWebhook({rawBody:second.body,signatureHeader:second.signature}), e => e.code === 'BILLING_IDEMPOTENCY_CONFLICT');
    scenarios.push({id:'stripe-replay-002',provider:'stripe',vector:'same idempotency key with different content',expected:'conflict',observed:'BILLING_IDEMPOTENCY_CONFLICT',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,1);
  }

  {
    const realAuthority = new LicenseAuthority({
      store:createMemoryAuthorityStore(),
      keyProvider:createKeyProvider(),
      clock:()=>NOW,
      leaseTtlSeconds:600
    });
    await realAuthority.createLicense({
      licenseId:'lic_phase3_stripe',
      customerId:'cus_phase3_001',
      plan:'pro',
      repoUrl:'https://github.com/example/phase3'
    });
    const orchestrator = createLeaseOrchestrator({authority:realAuthority});
    const store = createMemoryBillingIdempotencyStore();
    const adapter = stripeAdapter({authority:realAuthority}, store, orchestrator);
    const signed = stripeSignedBody(stripeEvent());
    const results = await Promise.all(Array.from({length:16},()=>adapter.handleWebhook({
      rawBody:signed.body,
      signatureHeader:signed.signature
    })));
    const generations = results.map(result=>result.lease?.payload?.generation).filter(Number.isInteger);
    const leaseIds = new Set(results.map(result=>result.lease?.payload?.leaseId).filter(Boolean));
    const current = await realAuthority.getLicense('lic_phase3_stripe');
    assert.equal(results.length,16);
    assert.equal(generations.length > 0,true);
    assert.equal(generations.every(generation=>generation===1),true);
    assert.equal(leaseIds.size,1);
    assert.equal(current.state,'active');
    assert.equal(current.leaseGeneration,1);
    scenarios.push({id:'stripe-concurrency-001',provider:'stripe',vector:'16 concurrent identical deliveries through Lease Orchestrator',expected:'one Authority transition / one lease generation',observed:'one lease generation returned to all deliveries',passed:true,authorityMutations:1});
  }
  {
    const store = createMemoryAuthorityStore();
    const authority = new LicenseAuthority({store,keyProvider:createKeyProvider(),clock:()=>NOW,leaseTtlSeconds:600});
    await authority.createLicense({licenseId:'lic_phase3_stripe',customerId:'cus_phase3_001',plan:'pro',repoUrl:'https://github.com/example/phase3'});
    const leaseOrchestrator = createLeaseOrchestrator({authority});
    const event = stripeEvent();
    const normalized = {
      schema:'witness-billing-event.v1',
      eventId:event.id,idempotencyKey:event.id,provider:'stripe',type:'payment.succeeded',
      customerId:'cus_phase3_001',repository:'https://github.com/example/phase3',currency:'USD',amountMinor:29900,
      occurredAt:NOW.toISOString(),
      data:{licenseId:'lic_phase3_stripe',plan:'pro',stripeEventId:event.id,stripeEventType:'invoice.paid',stripeObjectId:'in_phase3_001',stripeCustomerId:'cus_phase3_001',stripeSubscriptionId:'sub_phase3_001',stripeBillingReason:'subscription_create',expectedUnitAmountMinor:29900}
    };
    const eventHash=hashBillingEvent(normalized);
    const authoritative=await authority.applyEventAndIssueLease('lic_phase3_stripe','payment-succeeded',{operationKey:event.id,metadata:{billingProvider:'stripe',billingEventId:event.id,billingEventHash:eventHash,idempotencyKey:event.id}});
    const billingStore=createMemoryBillingIdempotencyStore();
    await recordBillingEvent(billingStore,{...normalized,eventHash},{status:'processing'});
    const adapter=stripeAdapter({authority},billingStore,leaseOrchestrator);
    const signed=stripeSignedBody(event);
    const recovered=await adapter.handleWebhook({rawBody:signed.body,signatureHeader:signed.signature});
    assert.equal(recovered.status,'processed');
    assert.equal(recovered.lease.payload.leaseId,authoritative.lease.payload.leaseId);
    assert.equal((await authority.getLicense('lic_phase3_stripe')).leaseGeneration,1);
    scenarios.push({id:'stripe-crash-001',provider:'stripe',vector:'crash after Authority commit before billing acknowledgment',expected:'same lease on retry',observed:'same lease',passed:true,authorityMutations:1});
  }

  {
    const fixture = memoryPaymobAuthority('pending');
    const adapter = paymobAdapter(fixture);
    const obj=paymobObject();
    await assert.rejects(adapter.handleTransactionCallback({body:{type:'TRANSACTION',obj},receivedHmac:'wrong'}),e=>e.code==='PAYMOB_HMAC_INVALID');
    scenarios.push({id:'paymob-hmac-001',provider:'paymob',vector:'wrong HMAC',expected:'reject',observed:'PAYMOB_HMAC_INVALID',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,0);
  }

  {
    const fixture = memoryPaymobAuthority('pending');
    const adapter = paymobAdapter(fixture);
    const obj=paymobObject();
    const hmac=createPaymobTestHmac(obj,PAYMOB_SECRET);
    const tampered={...obj,amount_cents:999};
    await assert.rejects(adapter.handleTransactionCallback({body:{type:'TRANSACTION',obj:tampered},receivedHmac:hmac}),e=>e.code==='PAYMOB_HMAC_INVALID');
    scenarios.push({id:'paymob-hmac-002',provider:'paymob',vector:'tampered payload',expected:'reject',observed:'PAYMOB_HMAC_INVALID',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,0);
  }

  {
    const fixture = memoryPaymobAuthority('pending');
    const adapter = paymobAdapter(fixture);
    await assert.rejects(adapter.handleTransactionCallback({body:{type:'TRANSACTION',obj:paymobObject()},receivedHmac:'abc'}),e=>e.code==='PAYMOB_HMAC_INVALID');
    scenarios.push({id:'paymob-format-001',provider:'paymob',vector:'malformed HMAC',expected:'reject',observed:'PAYMOB_HMAC_INVALID',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,0);
  }

  {
    const fixture = memoryPaymobAuthority('pending');
    const adapter = paymobAdapter(fixture);
    const obj=paymobObject({pending:true});
    const hmac=createPaymobTestHmac(obj,PAYMOB_SECRET);
    await assert.rejects(adapter.handleTransactionCallback({body:{type:'TRANSACTION',obj},receivedHmac:hmac}),e=>e.code==='PAYMOB_PAYMENT_PENDING');
    scenarios.push({id:'paymob-policy-001',provider:'paymob',vector:'pending callback',expected:'reject',observed:'PAYMOB_PAYMENT_PENDING',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,0);
  }

  {
    const fixture = memoryPaymobAuthority('pending');
    const adapter = paymobAdapter(fixture);
    const obj=paymobObject({payment_key_claims:{extra:{...paymobObject().payment_key_claims.extra,witness_customer_id:'cus_other'}}});
    const hmac=createPaymobTestHmac(obj,PAYMOB_SECRET);
    await assert.rejects(adapter.handleTransactionCallback({body:{type:'TRANSACTION',obj},receivedHmac:hmac}),e=>e.code==='PAYMOB_CUSTOMER_MISMATCH');
    scenarios.push({id:'paymob-correlation-001',provider:'paymob',vector:'customer mismatch',expected:'reject',observed:'PAYMOB_CUSTOMER_MISMATCH',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,0);
  }

  {
    const fixture = memoryPaymobAuthority('pending');
    const adapter = paymobAdapter(fixture);
    const obj=paymobObject({amount_cents:12345});
    const hmac=createPaymobTestHmac(obj,PAYMOB_SECRET);
    await assert.rejects(adapter.handleTransactionCallback({body:{type:'TRANSACTION',obj},receivedHmac:hmac}),e=>e.code==='PAYMOB_AMOUNT_MISMATCH');
    scenarios.push({id:'paymob-correlation-002',provider:'paymob',vector:'amount mismatch',expected:'reject',observed:'PAYMOB_AMOUNT_MISMATCH',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,0);
  }

  {
    const fixture = memoryPaymobAuthority('pending');
    const store=createMemoryBillingIdempotencyStore();
    const adapter=paymobAdapter(fixture,store);
    const obj=paymobObject();
    const body={type:'TRANSACTION',obj};
    const hmac=createPaymobTestHmac(obj,PAYMOB_SECRET);
    const first=await adapter.handleTransactionCallback({body,receivedHmac:hmac});
    const second=await adapter.handleTransactionCallback({body,receivedHmac:hmac});
    assert.equal(first.status,'processed');
    assert.equal(second.status,'duplicate');
    assert.equal(fixture.calls.length,1);
    scenarios.push({id:'paymob-replay-001',provider:'paymob',vector:'exact replay',expected:'duplicate',observed:'duplicate',passed:true,authorityMutations:fixture.calls.length});
  }

  {
    const fixture = memoryPaymobAuthority('pending');
    const store=createMemoryBillingIdempotencyStore();
    const adapter=paymobAdapter(fixture,store);
    const firstObj=paymobObject();
    const first={type:'TRANSACTION',obj:firstObj};
    const firstHmac=createPaymobTestHmac(firstObj,PAYMOB_SECRET);
    await adapter.handleTransactionCallback({body:first,receivedHmac:firstHmac});
    const changedObj=paymobObject({order:{id:217500999,merchant_order_id:'phase3-merchant-999'}});
    const changed={type:'TRANSACTION',obj:changedObj};
    const changedHmac=createPaymobTestHmac(changedObj,PAYMOB_SECRET);
    await assert.rejects(adapter.handleTransactionCallback({body:changed,receivedHmac:changedHmac}),e=>e.code==='BILLING_IDEMPOTENCY_CONFLICT');
    scenarios.push({id:'paymob-replay-002',provider:'paymob',vector:'same idempotency key with different content',expected:'conflict',observed:'BILLING_IDEMPOTENCY_CONFLICT',passed:true,authorityMutations:fixture.calls.length});
    assert.equal(fixture.calls.length,1);
  }

  {
    const realAuthority = new LicenseAuthority({
      store:createMemoryAuthorityStore(),
      keyProvider:createKeyProvider(),
      clock:()=>NOW,
      leaseTtlSeconds:600
    });
    await realAuthority.createLicense({
      licenseId:'lic_phase3_paymob',
      customerId:'cus_phase3_paymob',
      plan:'pro',
      repoUrl:'https://github.com/example/phase3-paymob'
    });
    const orchestrator = createLeaseOrchestrator({authority:realAuthority});
    const store = createMemoryBillingIdempotencyStore();
    const adapter = paymobAdapter({authority:realAuthority}, store, orchestrator);
    const obj=paymobObject();
    const body={type:'TRANSACTION',obj};
    const hmac=createPaymobTestHmac(obj,PAYMOB_SECRET);
    const results=await Promise.all(Array.from({length:16},()=>adapter.handleTransactionCallback({body,receivedHmac:hmac})));
    const generations = results.map(result=>result.lease?.payload?.generation).filter(Number.isInteger);
    const leaseIds = new Set(results.map(result=>result.lease?.payload?.leaseId).filter(Boolean));
    const current = await realAuthority.getLicense('lic_phase3_paymob');
    assert.equal(results.length,16);
    assert.equal(generations.length > 0,true);
    assert.equal(generations.every(generation=>generation===1),true);
    assert.equal(leaseIds.size,1);
    assert.equal(current.state,'active');
    assert.equal(current.leaseGeneration,1);
    scenarios.push({id:'paymob-concurrency-001',provider:'paymob',vector:'16 concurrent identical deliveries through Lease Orchestrator',expected:'one Authority transition / one lease generation',observed:'one lease generation returned to all deliveries',passed:true,authorityMutations:1});
  }
  {
    const authority=new LicenseAuthority({store:createMemoryAuthorityStore(),keyProvider:createKeyProvider(),clock:()=>NOW,leaseTtlSeconds:600});
    await authority.createLicense({licenseId:'lic_phase3_paymob',customerId:'cus_phase3_paymob',plan:'pro',repoUrl:'https://github.com/example/phase3-paymob'});
    const leaseOrchestrator=createLeaseOrchestrator({authority});
    const obj=paymobObject();
    const normalized={
      schema:'witness-billing-event.v1',eventId:String(obj.id),idempotencyKey:String(obj.id),provider:'paymob',type:'payment.succeeded',
      customerId:'cus_phase3_paymob',repository:'https://github.com/example/phase3-paymob',currency:'EGP',amountMinor:obj.amount_cents,
      occurredAt:obj.created_at,
      data:{licenseId:'lic_phase3_paymob',plan:'pro',paymobTransactionId:String(obj.id),paymobOrderId:String(obj.order.id),paymobIntegrationId:Number(obj.integration_id),paymobMerchantOrderId:obj.order.merchant_order_id,paymobSuccess:true,paymobPending:false,paymobBillingReason:'initial',expectedAmountMinor:1555000}
    };
    const eventHash=hashBillingEvent(normalized);
    const authoritative=await authority.applyEventAndIssueLease('lic_phase3_paymob','payment-succeeded',{operationKey:String(obj.id),metadata:{billingProvider:'paymob',billingEventId:String(obj.id),billingEventHash:eventHash,idempotencyKey:String(obj.id)}});
    const billingStore=createMemoryBillingIdempotencyStore();
    await recordBillingEvent(billingStore,{...normalized,eventHash},{status:'processing'});
    const adapter=paymobAdapter({authority},billingStore,leaseOrchestrator);
    const recovered=await adapter.handleTransactionCallback({body:{type:'TRANSACTION',obj},receivedHmac:createPaymobTestHmac(obj,PAYMOB_SECRET)});
    assert.equal(recovered.status,'processed');
    assert.equal(recovered.lease.payload.leaseId,authoritative.lease.payload.leaseId);
    assert.equal((await authority.getLicense('lic_phase3_paymob')).leaseGeneration,1);
    scenarios.push({id:'paymob-crash-001',provider:'paymob',vector:'crash after Authority commit before billing acknowledgment',expected:'same lease on retry',observed:'same lease',passed:true,authorityMutations:1});
  }

  assert.equal(scenarios.every(s=>s.passed),true);
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const proof=buildBillingDefenseProof({
    sourceRunId:'phase3-defense-test',
    repositoryHead:'phase-3-webhook-defense-2026-10-02',
    scenarios
  });
  assert.equal(proof.summary.failed,0);
  assert.equal(proof.summary.authorityMutations,scenarios.reduce((n,s)=>n+s.authorityMutations,0));

  const signed=signBillingDefenseProof(proof,{privateKey,kid:'phase3-defense-key'});
  assert.equal(
    crypto.verify(null,createBillingDefenseSigningBytes(signed),publicKey,Buffer.from(signed.publisherSignature.signature,'base64url')),
    true
  );
  const verified=verifyBillingDefenseProof(signed,{publicKeys:{
    'phase3-defense-key':publicKey.export({type:'spki',format:'pem'})
  }});
  assert.equal(verified.valid,true);
  assert.equal(verified.authenticated,true);
});

test('provider webhook defense proof rejects tampering and scenario digest edits', async () => {
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const proof=buildBillingDefenseProof({
    sourceRunId:'phase3-tamper-test',
    repositoryHead:'test-head',
    scenarios:[{
      id:'stripe-1',provider:'stripe',vector:'tampered body',
      expected:'reject',observed:'STRIPE_SIGNATURE_INVALID',
      passed:true,authorityMutations:0
    }]
  });
  const signed=signBillingDefenseProof(proof,{privateKey,kid:'phase3-defense-key'});
  signed.summary.passed=0;
  const result=verifyBillingDefenseProof(signed,{publicKeys:{
    'phase3-defense-key':publicKey.export({type:'spki',format:'pem'})
  }});
  assert.equal(result.valid,false);

  const signed2=signBillingDefenseProof(proof,{privateKey,kid:'phase3-defense-key'});
  signed2.scenarios.push({...signed2.scenarios[0],id:'tampered'});
  const result2=verifyBillingDefenseProof(signed2,{publicKeys:{
    'phase3-defense-key':publicKey.export({type:'spki',format:'pem'})
  }});
  assert.equal(result2.valid,false);
});
