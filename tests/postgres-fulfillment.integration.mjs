import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

import {createPostgresLicenseFulfillmentStore} from '../services/billing/postgres-fulfillment-store.js';

const databaseUrl = process.env.WITNESS_AUTHORITY_DATABASE_URL;

async function ensureSupabaseApiRoles(pool) {
  const definitions = {
    anon: 'NOLOGIN',
    authenticated: 'NOLOGIN',
    service_role: 'NOLOGIN BYPASSRLS'
  };
  for (const [role, attributes] of Object.entries(definitions)) {
    const exists = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
    if (exists.rowCount === 0) await pool.query('CREATE ROLE ' + role + ' ' + attributes);
  }
}

const baseRecord = {
  schema: 'witness-billing-fulfillment.v1',
  recordSchema: 'witness-license-fulfillment-record.v1',
  activationId: 'pg_activation_001',
  licenseId: 'lic_pg_activation_001',
  customerId: 'customer_pg_001',
  customerEmail: 'customer@example.com',
  plan: 'pro',
  repoUrl: 'https://github.com/example/acme-app',
  repositoryBinding: {
    schema: 'witness-repository-binding.v1',
    status: 'verified',
    repoUrl: 'https://github.com/example/acme-app',
    method: 'test-proof',
    proofId: 'pg-proof-001',
    verifiedAt: '2026-10-04T11:59:00.000Z'
  },
  status: 'prepared',
  paymentHistory: [],
  latestPayment: null,
  license: null,
  delivery: null,
  createdAt: '2026-10-04T12:00:00.000Z',
  updatedAt: '2026-10-04T12:00:00.000Z',
  checkoutMetadata: {
    witness_activation_id: 'pg_activation_001',
    witness_license_id: 'lic_pg_activation_001',
    witness_customer_id: 'customer_pg_001',
    witness_repository: 'https://github.com/example/acme-app',
    witness_plan: 'pro'
  }
};

test('PostgreSQL fulfillment state survives a fresh store instance and serializes activation updates', {skip: !databaseUrl}, async () => {
  const pool = new pg.Pool({connectionString: databaseUrl, max: 12});
  const migration = await fs.readFile(
    path.resolve('services/license-authority/migrations/004_license_fulfillment.sql'),
    'utf8'
  );

  try {
    await ensureSupabaseApiRoles(pool);
    await pool.query(migration);
    await pool.query('TRUNCATE witness_license_fulfillment');

    const store = createPostgresLicenseFulfillmentStore({pool});
    await store.put(baseRecord);

    const freshStore = createPostgresLicenseFulfillmentStore({pool});
    const recovered = await freshStore.get(baseRecord.activationId);
    assert.deepEqual(recovered, baseRecord);

    await Promise.all(
      Array.from({length: 8}, (_, index) =>
        freshStore.transaction(async tx => {
          const current = await tx.get(baseRecord.activationId);
          const updated = {
            ...current,
            updatedAt: new Date(Date.parse(current.updatedAt) + 1000).toISOString(),
            delivery: {
              schema: 'witness-license-delivery.v1',
              deliveryId: 'pg-delivery-' + (Number(current.delivery?.attempts || 0) + 1),
              status: 'pending',
              attempts: Number(current.delivery?.attempts || 0) + 1
            }
          };
          await tx.put(updated);
        })
      )
    );

    const final = await store.get(baseRecord.activationId);
    assert.equal(final.delivery.attempts >= 8, true);
    assert.equal(final.activationId, baseRecord.activationId);
    assert.equal(final.licenseId, baseRecord.licenseId);
  } finally {
    await pool.query('TRUNCATE witness_license_fulfillment').catch(() => {});
    await pool.end();
  }
});
