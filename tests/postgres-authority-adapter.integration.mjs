import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

import {LicenseAuthority} from '../services/license-authority/core.js';
import {createPostgresAuthorityStore} from '../services/license-authority/postgres-store.js';

const databaseUrl = process.env.WITNESS_AUTHORITY_DATABASE_URL;

function createTestKeyProvider() {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  return Object.freeze({
    async getSigner({purpose} = {}) {
      assert.equal(purpose, 'license-lease');
      return Object.freeze({
        kid: 'postgres-adapter-test-key',
        async sign(bytes) {
          return crypto.sign(null, bytes, privateKey).toString('base64url');
        }
      });
    }
  });
}

test('PostgreSQL authority adapter provides real rollback and serialized lease generations', {skip: !databaseUrl}, async () => {
  const pool = new pg.Pool({connectionString: databaseUrl, max: 8});
  const migration = await fs.readFile(
    path.resolve('services/license-authority/migrations/001_authority.sql'),
    'utf8'
  );

  try {
    await pool.query(migration);
    await pool.query('TRUNCATE witness_license_authority_audit, witness_license_authority_records RESTART IDENTITY CASCADE');

    const store = createPostgresAuthorityStore({pool});
    const failedRecord = {
      schema: 'witness-license-authority-record.v1',
      authoritySchema: 'witness-license-authority.v1',
      licenseId: 'lic_rollback',
      customerId: 'customer_rollback',
      plan: 'pro',
      repoUrl: 'https://github.com/example/acme-app',
      features: ['full-scan', 'auto-generation'],
      state: 'pending',
      leaseGeneration: 0,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z'
    };

    await assert.rejects(
      store.transaction(async (tx) => {
        await tx.putLicense(failedRecord);
        await tx.appendAudit({
          schema: 'witness-license-authority-audit.v1',
          licenseId: failedRecord.licenseId,
          event: 'created',
          previousState: null,
          state: 'pending',
          changedAt: failedRecord.createdAt,
          metadata: {}
        });
        throw new Error('forced-postgres-rollback');
      }),
      /forced-postgres-rollback/
    );

    const rolledBack = await store.getLicense(failedRecord.licenseId);
    assert.equal(rolledBack, null);
    const rollbackAudit = await pool.query(
      'SELECT count(*)::int AS count FROM witness_license_authority_audit WHERE license_id = $1',
      [failedRecord.licenseId]
    );
    assert.equal(rollbackAudit.rows[0].count, 0);

    const authority = new LicenseAuthority({
      store,
      keyProvider: createTestKeyProvider(),
      clock: () => new Date('2026-10-01T00:00:00.000Z'),
      leaseTtlSeconds: 600
    });

    await authority.createLicense({
      licenseId: 'lic_concurrency',
      customerId: 'customer_concurrency',
      plan: 'pro',
      repoUrl: 'https://github.com/example/acme-app'
    });
    await authority.applyEvent('lic_concurrency', 'activate');

    const leases = await Promise.all(
      Array.from({length: 8}, () => authority.issueLease('lic_concurrency'))
    );
    const generations = leases.map((lease) => lease.payload.generation).sort((a,b) => a-b);
    assert.deepEqual(generations, [1,2,3,4,5,6,7,8]);

    const stored = await authority.getLicense('lic_concurrency');
    assert.equal(stored.leaseGeneration, 8);

    await assert.rejects(
      store.putLicense({...stored, leaseGeneration: 7}),
      (error) => error.code === 'AUTHORITY_ADAPTER_STALE_GENERATION'
    );

    const auditRows = await pool.query(
      'SELECT event FROM witness_license_authority_audit WHERE license_id = $1 ORDER BY audit_id',
      ['lic_concurrency']
    );
    assert.deepEqual(
      auditRows.rows.map((row) => row.event),
      ['created', 'activate', 'lease.issued', 'lease.issued', 'lease.issued', 'lease.issued',
       'lease.issued', 'lease.issued', 'lease.issued', 'lease.issued']
    );
  } finally {
    await pool.query('TRUNCATE witness_license_authority_audit, witness_license_authority_records RESTART IDENTITY CASCADE').catch(() => {});
    await pool.end();
  }
});
