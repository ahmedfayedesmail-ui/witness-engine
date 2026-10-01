import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  calculatePaymobTransactionHmac,
  createPaymobBillingAdapter,
  createPaymobTestHmac,
  verifyPaymobTransactionHmac
} from '../services/billing/paymob-adapter.js';
import { createMemoryBillingIdempotencyStore } from '../services/billing/idempotency-store.js';
import { createLeaseOrchestrator } from '../services/license-authority/lease-orchestrator.js';
import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';

const SECRET = 'witness-test-hmac-secret';
const NOW = '2024-06-13T11:33:44.592345';

function transaction(overrides = {}) {
  return {
    id: 192036465,
    amount_cents: 1555000,
    created_at: NOW,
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
      id: 217503754,
      merchant_order_id: 'merchant_001'
    },
    source_data: {
      pan: '2346',
      sub_type: 'MasterCard',
      type: 'card'
    },
    payment_key_claims: {
      extra: {
        witness_license_id: 'lic_paymob_001',
        witness_customer_id: 'cus_paymob_001',
        witness_repository: 'https://github.com/example/paymob-app',
        witness_plan: 'pro',
        witness_billing_reason: 'initial'
      }
    },
    ...overrides
  };
}

function authorityFixture(initialState = 'pending') {
  const records = new Map([[
    'lic_paymob_001',
    {
      licenseId: 'lic_paymob_001',
      customerId: 'cus_paymob_001',
      plan: 'pro',
      repoUrl: 'https://github.com/example/paymob-app',
      state: initialState,
      leaseGeneration: 0
    }
  ]]);
  const calls = [];

  const authority = {
    async getLicense(id) {
      return records.get(id) || null;
    },
    async applyEvent(id, event) {
      calls.push({id, event});
      const next = {
        pending: {'payment-succeeded': 'active'},
        grace: {'payment-succeeded': 'active'},
        active: {renew: 'active', 'payment-failed': 'grace'}
      }[records.get(id)?.state]?.[event];
      if (!next) throw new Error('test transition rejected');
      records.set(id, {...records.get(id), state: next});
      return records.get(id);
    },
    async applyEventAndIssueLease(id, event, {operationKey}) {
      calls.push({id, event, operationKey});
      const current = records.get(id);
      const next = {
        pending: {'payment-succeeded': 'active'},
        grace: {'payment-succeeded': 'active'},
        active: {renew: 'active', 'payment-failed': 'grace'}
      }[current?.state]?.[event];
      if (!next) throw new Error('test transition rejected');
      records.set(id, {...current, state: next, leaseGeneration: current.leaseGeneration + 1});
      return {
        status: 'processed',
        authorityState: next,
        lease: {
          schema: 'witness-license-lease.v1',
          payload: {licenseId: id, generation: current.leaseGeneration + 1, plan: current.plan},
          signature: 'test'
        }
      };
    }
  };

  return {authority, records, calls};
}

test('Paymob transaction HMAC matches the documented 20-field SHA-512 contract', () => {
  const obj = transaction();
  const expected =
    'dae35d3dc646fd6e99ab1b759b3db7bbaf1932d1541d3b27b543062b08e44a5958337acea15b50098118bb5dc582a5c276e89a0ec27de9fba275bce474ebdea1';

  assert.equal(calculatePaymobTransactionHmac(obj, SECRET), expected);
  assert.equal(createPaymobTestHmac(obj, SECRET), expected);
  assert.equal(verifyPaymobTransactionHmac({
    obj,
    receivedHmac: expected,
    hmacSecrets: [SECRET]
  }), true);
});

test('Paymob HMAC fails closed on tampering, wrong secret and malformed digest', () => {
  const obj = transaction();
  const signature = createPaymobTestHmac(obj, SECRET);

  const tampered = {...obj, amount_cents: 99999};

  assert.equal(
    verifyPaymobTransactionHmac({obj: tampered, receivedHmac: signature, hmacSecrets:[SECRET]}),
    false
  );

  assert.equal(
    verifyPaymobTransactionHmac({obj, receivedHmac: signature, hmacSecrets:['wrong-secret']}),
    false
  );

  assert.throws(
    () => verifyPaymobTransactionHmac({obj, receivedHmac:'abc', hmacSecrets:[SECRET]}),
    (error) => error.code === 'PAYMOB_HMAC_INVALID'
  );
});

test('Paymob payment success reaches atomic lease orchestration and replays safely', async () => {
  const fixture = authorityFixture('pending');
  const adapter = createPaymobBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: fixture.authority,
    hmacSecrets: [SECRET],
    leaseOrchestrator: createLeaseOrchestrator({
      authority: fixture.authority
    })
  });

  const obj = transaction();
  const body = {type:'TRANSACTION', obj};
  const receivedHmac = createPaymobTestHmac(obj, SECRET);

  const first = await adapter.handleTransactionCallback({body, receivedHmac});
  const second = await adapter.handleTransactionCallback({body, receivedHmac});

  assert.equal(first.status, 'processed');
  assert.equal(first.authorityEvent, 'payment-succeeded');
  assert.equal(first.lease.payload.generation, 1);
  assert.equal(second.status, 'duplicate');
  assert.equal(fixture.calls.length, 1);
  assert.equal(fixture.records.get('lic_paymob_001').leaseGeneration, 1);
});

test('Paymob renewal uses explicit callback extra and requires active Authority state', async () => {
  const fixture = authorityFixture('active');
  const adapter = createPaymobBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: fixture.authority,
    hmacSecrets: [SECRET]
  });

  const obj = transaction({
    id: 192036466,
    payment_key_claims: {
      extra: {
        witness_license_id: 'lic_paymob_001',
        witness_customer_id: 'cus_paymob_001',
        witness_repository: 'https://github.com/example/paymob-app',
        witness_plan: 'pro',
        witness_billing_reason: 'renewal'
      }
    }
  });

  const body = {type:'TRANSACTION', obj};
  const receivedHmac = createPaymobTestHmac(obj, SECRET);
  const result = await adapter.handleTransactionCallback({body, receivedHmac});

  assert.equal(result.status, 'processed');
  assert.equal(result.authorityEvent, 'renew');
  assert.equal(result.authorityState, 'active');
});

test('Paymob pending callbacks never mutate Authority', async () => {
  const fixture = authorityFixture('pending');
  const adapter = createPaymobBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: fixture.authority,
    hmacSecrets: [SECRET]
  });

  const obj = transaction({pending: true});
  const body = {type:'TRANSACTION', obj};
  const receivedHmac = createPaymobTestHmac(obj, SECRET);

  await assert.rejects(
    adapter.handleTransactionCallback({body, receivedHmac}),
    (error) => error.code === 'PAYMOB_PAYMENT_PENDING'
  );
  assert.equal(fixture.calls.length, 0);
});

test('Paymob rejects callback correlation mismatches before Authority mutation', async () => {
  const fixture = authorityFixture('pending');
  const adapter = createPaymobBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: fixture.authority,
    hmacSecrets: [SECRET]
  });

  const obj = transaction({
    payment_key_claims: {
      extra: {
        witness_license_id: 'lic_paymob_001',
        witness_customer_id: 'cus_other',
        witness_repository: 'https://github.com/example/paymob-app',
        witness_plan: 'pro',
        witness_billing_reason: 'initial'
      }
    }
  });

  const body = {type:'TRANSACTION', obj};
  const receivedHmac = createPaymobTestHmac(obj, SECRET);

  await assert.rejects(
    adapter.handleTransactionCallback({body, receivedHmac}),
    (error) => error.code === 'PAYMOB_CUSTOMER_MISMATCH'
  );
  assert.equal(fixture.calls.length, 0);
});

test('Paymob failed transaction maps to payment-failed without issuing a lease', async () => {
  const fixture = authorityFixture('active');
  const adapter = createPaymobBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: fixture.authority,
    hmacSecrets: [SECRET]
  });

  const obj = transaction({
    id: 192036467,
    success: false,
    payment_key_claims: {
      extra: {
        witness_license_id: 'lic_paymob_001',
        witness_customer_id: 'cus_paymob_001',
        witness_repository: 'https://github.com/example/paymob-app',
        witness_plan: 'pro',
        witness_billing_reason: 'renewal'
      }
    }
  });
  const body = {type:'TRANSACTION', obj};
  const receivedHmac = createPaymobTestHmac(obj, SECRET);

  const result = await adapter.handleTransactionCallback({body, receivedHmac});
  assert.equal(result.status, 'processed');
  assert.equal(result.authorityEvent, 'payment-failed');
  assert.equal(result.authorityState, 'grace');
});
