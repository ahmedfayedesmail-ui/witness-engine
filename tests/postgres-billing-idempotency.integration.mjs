import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

import {createPostgresBillingIdempotencyStore} from '../services/billing/postgres-idempotency-store.js';
import {recordBillingEvent} from '../services/billing/idempotency-store.js';

const databaseUrl = process.env.WITNESS_AUTHORITY_DATABASE_URL;

const event = {
  schema: 'witness-billing-event.v1',
  eventId: 'evt_pg_001',
  idempotencyKey: 'idem_pg_001',
  provider: 'stripe',
  type: 'payment.succeeded',
  customerId: 'cus_pg_001',
  repository: 'https://github.com/example/app',
  currency: 'USD',
  amountMinor: 29900,
  occurredAt: '2026-10-01T06:00:00.000Z',
  data: {licenseId: 'lic_pg_001'}
};

test('RED: PostgreSQL billing idempotency namespaces keys by provider', {skip: !databaseUrl}, async () => {
  const pool = new pg.Pool({connectionString: databaseUrl, max: 8});
  const migration = await fs.readFile(path.resolve('services/billing/migrations/001_billing_idempotency.sql'), 'utf8');

  try {
    await pool.query(migration);
    await pool.query('TRUNCATE witness_billing_idempotency');

    const store = createPostgresBillingIdempotencyStore({pool});

    const stripe = {
      ...event,
      eventId: 'evt_namespace_stripe',
      idempotencyKey: 'shared-provider-key',
      provider: 'stripe',
      eventHash: '1'.repeat(64)
    };
    const paymob = {
      ...event,
      eventId: 'evt_namespace_paymob',
      idempotencyKey: 'shared-provider-key',
      provider: 'paymob',
      currency: 'EGP',
      eventHash: '2'.repeat(64)
    };

    const first = await recordBillingEvent(store, stripe, {status:'processed'});
    assert.equal(first.action, 'accept');

    // Contract requirement: provider namespaces are independent.
    // On the current v1 schema this intentionally collides and makes this RED.
    const second = await recordBillingEvent(store, paymob, {status:'processed'});
    assert.equal(second.action, 'accept');

    const stripeRecord = await store.get('shared-provider-key', 'stripe');
    const paymobRecord = await store.get('shared-provider-key', 'paymob');
    assert.equal(stripeRecord.provider, 'stripe');
    assert.equal(paymobRecord.provider, 'paymob');
  } finally {
    await pool.query('TRUNCATE witness_billing_idempotency').catch(() => {});
    await pool.end();
  }
});

test('PostgreSQL billing idempotency serializes duplicate delivery and preserves processing state', {skip: !databaseUrl}, async () => {
  const pool = new pg.Pool({connectionString: databaseUrl, max: 8});
  const migration = await fs.readFile(path.resolve('services/billing/migrations/001_billing_idempotency.sql'), 'utf8');

  try {
    await pool.query(migration);
    await pool.query('TRUNCATE witness_billing_idempotency');

    const store = createPostgresBillingIdempotencyStore({pool});
    const withHash = {
      ...event,
      eventHash: 'a'.repeat(64)
    };

    const results = await Promise.all(
      Array.from({length: 8}, () => recordBillingEvent(store, withHash, {status:'processing'}))
    );
    assert.equal(results.filter((result) => result.action === 'accept').length, 1);
    assert.equal(results.filter((result) => result.action === 'resume').length, 7);

    const current = await store.get(event.idempotencyKey);
    assert.equal(current.status, 'processing');

    await store.put({
      ...current,
      status: 'processed',
      result: {ok:true},
      updatedAt: new Date().toISOString()
    });

    const replay = await recordBillingEvent(store, withHash, {status:'processing'});
    assert.equal(replay.action, 'duplicate');
  } finally {
    await pool.query('TRUNCATE witness_billing_idempotency').catch(() => {});
    await pool.end();
  }
});
