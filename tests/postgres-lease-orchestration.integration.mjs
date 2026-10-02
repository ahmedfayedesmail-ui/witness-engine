import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';
import { createPostgresAuthorityStore } from '../services/license-authority/postgres-store.js';

const databaseUrl = process.env.WITNESS_AUTHORITY_DATABASE_URL;

function createKeyProvider() {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  return Object.freeze({
    async getSigner() {
      return Object.freeze({
        kid: 'authority-postgres-test',
        async sign(data) {
          return crypto.sign(null, data, privateKey).toString('base64url');
        }
      });
    }
  });
}

test('PostgreSQL transaction atomically applies Authority event and issues one lease under concurrent replay', {skip: !databaseUrl}, async () => {
  const pool = new pg.Pool({connectionString: databaseUrl, max: 10});
  const authorityMigration = await fs.readFile(
    path.resolve('services/license-authority/migrations/001_authority.sql'),
    'utf8'
  );
  const orchestrationMigration = await fs.readFile(
    path.resolve('services/license-authority/migrations/002_lease_orchestration.sql'),
    'utf8'
  );

  try {
    await pool.query(authorityMigration);
    await pool.query(orchestrationMigration);
    await pool.query('TRUNCATE witness_license_lease_orchestration');
    await pool.query('TRUNCATE witness_license_authority_audit, witness_license_authority_records RESTART IDENTITY CASCADE');

    const store = createPostgresAuthorityStore({pool});
    const authority = new LicenseAuthority({
      store,
      keyProvider: createKeyProvider(),
      clock: () => new Date('2026-10-01T04:00:00.000Z'),
      leaseTtlSeconds: 600
    });

    await authority.createLicense({
      licenseId: 'lic_pg_orch_001',
      customerId: 'customer_pg_orch_001',
      plan: 'pro',
      repoUrl: 'https://github.com/example/pg-orch-app'
    });

    const request = {
      operationKey: 'stripe:evt_pg_orch_001',
      metadata: {
        billingProvider: 'stripe',
        billingEventId: 'evt_pg_orch_001',
        billingEventHash: 'd'.repeat(64),
        idempotencyKey: 'evt_pg_orch_001'
      }
    };

    const results = await Promise.all(
      Array.from({length: 8}, () =>
        authority.applyEventAndIssueLease('lic_pg_orch_001', 'activate', request)
      )
    );

    assert.equal(results.filter((result) => result.status === 'processed').length, 1);
    assert.equal(results.filter((result) => result.status === 'duplicate').length, 7);

    const current = await authority.getLicense('lic_pg_orch_001');
    assert.equal(current.state, 'active');
    assert.equal(current.leaseGeneration, 1);

    const operation = await store.getLeaseOperation('stripe:evt_pg_orch_001');
    assert.equal(operation.status, 'issued');
    assert.equal(operation.lease.payload.generation, 1);

    const auditCount = await pool.query(
      'SELECT count(*)::int AS count FROM witness_license_authority_audit WHERE license_id = $1',
      ['lic_pg_orch_001']
    );
    assert.equal(auditCount.rows[0].count, 3);
  } finally {
    await pool.query('TRUNCATE witness_license_lease_orchestration').catch(() => {});
    await pool.query('TRUNCATE witness_license_authority_audit, witness_license_authority_records RESTART IDENTITY CASCADE').catch(() => {});
    await pool.end();
  }
});


test('PostgreSQL lease orchestration survives a crash-window replay with no second lease generation', {skip: !databaseUrl}, async () => {
  const pool = new pg.Pool({connectionString: databaseUrl, max: 10});
  const authorityMigration = await fs.readFile(
    path.resolve('services/license-authority/migrations/001_authority.sql'),
    'utf8'
  );
  const orchestrationMigration = await fs.readFile(
    path.resolve('services/license-authority/migrations/002_lease_orchestration.sql'),
    'utf8'
  );

  try {
    await pool.query(authorityMigration);
    await pool.query(orchestrationMigration);
    await pool.query('TRUNCATE witness_license_lease_orchestration');
    await pool.query('TRUNCATE witness_license_authority_audit, witness_license_authority_records RESTART IDENTITY CASCADE');

    const store = createPostgresAuthorityStore({pool});
    const authority = new LicenseAuthority({
      store,
      keyProvider: createKeyProvider(),
      clock: () => new Date('2026-10-01T04:30:00.000Z'),
      leaseTtlSeconds: 600
    });

    await authority.createLicense({
      licenseId: 'lic_pg_crash_001',
      customerId: 'customer_pg_crash_001',
      plan: 'pro',
      repoUrl: 'https://github.com/example/pg-crash-app'
    });

    const request = {
      operationKey: 'stripe:evt_pg_crash_001',
      metadata: {
        billingProvider: 'stripe',
        billingEventId: 'evt_pg_crash_001',
        billingEventHash: 'e'.repeat(64),
        idempotencyKey: 'evt_pg_crash_001'
      }
    };

    // The authoritative transaction commits. The caller can then crash before acknowledging
    // the result to its outer delivery layer. The next delivery must discover the durable
    // operation and return the exact original lease rather than issuing another one.
    const committed = await authority.applyEventAndIssueLease(
      'lic_pg_crash_001',
      'activate',
      request
    );

    assert.equal(committed.status, 'processed');
    assert.equal(committed.lease.payload.generation, 1);

    const recovered = await Promise.all(
      Array.from({length: 12}, () =>
        authority.applyEventAndIssueLease('lic_pg_crash_001', 'activate', request)
      )
    );

    assert.equal(recovered.every((result) => result.status === 'duplicate'), true);
    assert.equal(
      new Set(recovered.map((result) => result.lease.payload.leaseId)).size,
      1
    );

    const current = await authority.getLicense('lic_pg_crash_001');
    assert.equal(current.state, 'active');
    assert.equal(current.leaseGeneration, 1);

    const auditCount = await pool.query(
      'SELECT count(*)::int AS count FROM witness_license_authority_audit WHERE license_id = $1',
      ['lic_pg_crash_001']
    );
    assert.equal(auditCount.rows[0].count, 3);
  } finally {
    await pool.query('TRUNCATE witness_license_lease_orchestration').catch(() => {});
    await pool.query('TRUNCATE witness_license_authority_audit, witness_license_authority_records RESTART IDENTITY CASCADE').catch(() => {});
    await pool.end();
  }
});
