
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  createPostgresAuthorityStore,
  POSTGRES_AUTHORITY_PERSISTENCE_ADAPTER
} from '../services/license-authority/postgres-store.js';
import {
  createPemEd25519KeyProvider,
  PEM_AUTHORITY_KEY_PROVIDER
} from '../services/license-authority/pem-key-provider.js';
import { createLicenseSigningBytes } from '../src/license.js';
import { assertKeyManagementBoundary, assertPersistenceBoundary } from '../services/license-authority/boundaries.js';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

function createFakePool() {
  const calls = [];
  const records = new Map();
  const audits = [];
  let transactionOpen = false;

  const query = async (sql, params = []) => {
    calls.push({ sql, params });

    if (sql === 'BEGIN') {
      transactionOpen = true;
      return { rows: [] };
    }
    if (sql.startsWith('SET TRANSACTION')) return { rows: [] };
    if (sql === 'COMMIT') {
      transactionOpen = false;
      return { rows: [] };
    }
    if (sql === 'ROLLBACK') {
      transactionOpen = false;
      records.clear();
      audits.length = 0;
      return { rows: [] };
    }
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };

    if (sql.startsWith('SELECT entry\nFROM witness_license_authority_audit')) {
      const entry = audits.find((candidate) => candidate.event === 'owner.authorization.used' && candidate.metadata?.grantId === params[0]);
      return { rows: entry ? [{ entry: structuredClone(entry) }] : [] };
    }

    if (sql.startsWith('SELECT record FROM witness_license_authority_records')) {
      const record = records.get(params[0]);
      return { rows: record ? [{ record: structuredClone(record) }] : [] };
    }

    if (sql.startsWith('INSERT INTO witness_license_authority_records')) {
      const record = JSON.parse(params[1]);
      records.set(params[0], structuredClone(record));
      return { rows: [{ record: structuredClone(record) }] };
    }

    if (sql.startsWith('INSERT INTO witness_license_authority_audit')) {
      const entry = JSON.parse(params[6]);
      audits.push(structuredClone(entry));
      return { rows: [{ entry: structuredClone(entry) }] };
    }

    throw new Error('Unexpected fake PostgreSQL query: ' + sql);
  };

  const client = {
    query,
    release() {
      calls.push({ sql: 'RELEASE', params: [] });
    }
  };

  const pool = {
    query,
    async connect() {
      return client;
    }
  };

  return { pool, calls, records, audits, get transactionOpen() { return transactionOpen; } };
}

function sampleRecord(overrides = {}) {
  return {
    schema: 'witness-license-authority-record.v1',
    authoritySchema: 'witness-license-authority.v1',
    licenseId: 'lic_adapter',
    customerId: 'customer_adapter',
    plan: 'pro',
    repoUrl: 'https://github.com/example/acme-app',
    features: ['full-scan', 'auto-generation'],
    state: 'active',
    leaseGeneration: 2,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:10:00.000Z',
    ...overrides
  };
}

test('hardened adapters expose the existing boundary contracts', () => {
  const fake = createFakePool();
  const store = createPostgresAuthorityStore({ pool: fake.pool });
  assert.equal(POSTGRES_AUTHORITY_PERSISTENCE_ADAPTER, 'witness-license-authority-postgres-adapter.v1');
  assert.equal(assertPersistenceBoundary(store), store);

  const keyProvider = createPemEd25519KeyProvider({
    keyPath: '/tmp/external-authority-key.pem',
    kid: 'authority-key-2026-01'
  });
  assert.equal(PEM_AUTHORITY_KEY_PROVIDER, 'witness-license-authority-pem-key-provider.v1');
  assert.equal(assertKeyManagementBoundary(keyProvider), keyProvider);
});

test('PostgreSQL adapter commits authority record and audit atomically', async () => {
  const fake = createFakePool();
  const store = createPostgresAuthorityStore({ pool: fake.pool });
  const record = sampleRecord();
  const audit = {
    schema: 'witness-license-authority-audit.v1',
    licenseId: record.licenseId,
    event: 'activate',
    previousState: 'pending',
    state: 'active',
    changedAt: record.updatedAt,
    metadata: { source: 'admin' }
  };

  await store.transaction(async (tx) => {
    assert.deepEqual(await tx.getLicense(record.licenseId), null);
    await tx.putLicense(record);
    await tx.appendAudit(audit);
  });

  assert.equal(fake.transactionOpen, false);
  assert.equal((await store.getLicense(record.licenseId)).leaseGeneration, 2);

  const sqls = fake.calls.map((call) => call.sql);
  assert.equal(sqls[0], 'BEGIN');
  assert.equal(sqls[1].startsWith('SET TRANSACTION ISOLATION LEVEL READ COMMITTED'), true);
  assert.equal(sqls.some((sql) => sql.includes('pg_advisory_xact_lock')), true);
  assert.equal(sqls.includes('COMMIT'), true);
  assert.equal(sqls.includes('RELEASE'), true);
  assert.equal(sqls.indexOf('COMMIT') < sqls.indexOf('RELEASE'), true);
  assert.equal(fake.audits.length, 1);
  assert.deepEqual(fake.audits[0].metadata, { source: 'admin' });
});

test('PostgreSQL adapter rolls back and releases the client on failure', async () => {
  const fake = createFakePool();
  const store = createPostgresAuthorityStore({ pool: fake.pool });

  await assert.rejects(
    store.transaction(async (tx) => {
      await tx.putLicense(sampleRecord({ licenseId: 'lic_rollback' }));
      await tx.appendAudit({
        schema: 'witness-license-authority-audit.v1',
        licenseId: 'lic_rollback',
        event: 'activate',
        previousState: 'pending',
        state: 'active',
        changedAt: '2026-10-01T00:10:00.000Z',
        metadata: {}
      });
      throw new Error('forced transaction failure');
    }),
    /forced transaction failure/
  );

  const sqls = fake.calls.map((call) => call.sql);
  assert.equal(sqls.includes('ROLLBACK'), true);
  assert.equal(sqls.at(-1), 'RELEASE');
  assert.equal(fake.records.size, 0);
  assert.equal(fake.audits.length, 0);
});

test('PostgreSQL transaction exposes Owner authorization replay lock and lookup', async () => {
  const fake=createFakePool(); const store=createPostgresAuthorityStore({pool:fake.pool});
  const found=await store.transaction(async(tx)=>{await tx.lockOwnerAuthorization('grant_001'); await tx.putLicense(sampleRecord({licenseId:'lic_owner_replay'})); await tx.appendAudit({schema:'witness-license-authority-audit.v1',licenseId:'lic_owner_replay',event:'owner.authorization.used',previousState:'active',state:'active',changedAt:'2026-10-01T00:00:00.000Z',metadata:{grantId:'grant_001',nonce:'nonce_001',subject:'owner:ahmed',kid:'owner-test-key'}}); return tx.getOwnerAuthorizationUse('grant_001');});
  assert.equal(found?.metadata?.grantId,'grant_001');
  assert.ok(fake.calls.some(c=>c.sql.includes('pg_advisory_xact_lock')&&c.params[0]==='owner-authorization:grant_001'));
});

test('PostgreSQL adapter uses a per-license database advisory transaction lock', async () => {
  const fake = createFakePool();
  const store = createPostgresAuthorityStore({ pool: fake.pool });

  await Promise.all([
    store.transaction((tx) => tx.getLicense('lic_one')),
    store.transaction((tx) => tx.getLicense('lic_two'))
  ]);

  const lockCalls = fake.calls.filter((call) => call.sql.includes('pg_advisory_xact_lock'));
  assert.deepEqual(lockCalls.map((call) => call.params[0]).sort(), ['lic_one', 'lic_two']);
});

test('PEM key provider signs with Ed25519 but never exposes private key material', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-key-provider-'));
  const keyPath = path.join(dir, 'authority.key');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');

  try {
    await fs.writeFile(keyPath, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });

    const provider = createPemEd25519KeyProvider({
      keyPath,
      kid: 'authority-key-2026-01'
    });

    const signer = await provider.getSigner({ purpose: 'license-lease' });
    assert.equal(Object.prototype.hasOwnProperty.call(provider, 'privateKey'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(signer, 'privateKey'), false);
    assert.equal(signer.kid, 'authority-key-2026-01');

    const data = createLicenseSigningBytes({
      schema: 'witness-license.v1',
      kid: signer.kid,
      payload: { licenseId: 'lic_1', repoUrl: 'https://github.com/example/acme-app' }
    });

    const signature = await signer.sign(data);
    assert.equal(
      crypto.verify(null, data, publicKey, Buffer.from(signature, 'base64url')),
      true
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('PEM key provider fails closed for unsafe permissions and wrong signing purpose', async () => {
  if (process.platform !== 'win32') {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-key-provider-mode-'));
    const keyPath = path.join(dir, 'authority.key');
    const { privateKey } = crypto.generateKeyPairSync('ed25519');

    try {
      await fs.writeFile(keyPath, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o644 });
      const provider = createPemEd25519KeyProvider({
        keyPath,
        kid: 'authority-key-2026-01'
      });

      await assert.rejects(
        provider.getSigner({ purpose: 'license-lease' }),
        (error) => error.code === 'AUTHORITY_KEY_FILE_UNSAFE'
      );
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-key-provider-purpose-'));
  const keyPath = path.join(dir, 'authority.key');
  const { privateKey } = crypto.generateKeyPairSync('ed25519');

  try {
    await fs.writeFile(keyPath, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
    const provider = createPemEd25519KeyProvider({
      keyPath,
      kid: 'authority-key-2026-01'
    });

    await assert.rejects(
      provider.getSigner({ purpose: 'unexpected-purpose' }),
      (error) => error.code === 'AUTHORITY_KEY_PURPOSE_INVALID'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

function runLicenseVerify(args) {
  return spawnSync(process.execPath, ['bin/witness.js', 'license', 'verify', ...args], {
    encoding: 'utf8'
  });
}

function createSignedLicense(privateKey, payloadOverrides = {}) {
  const envelope = {
    schema: 'witness-license.v1',
    kid: 'authority-key-2026-01',
    payload: {
      licenseId: 'lic_support_001',
      customerId: 'customer_support_001',
      plan: 'pro',
      repoUrl: 'https://github.com/example/acme-app',
      issuedAt: '2026-10-01T00:00:00.000Z',
      notBefore: '2026-10-01T00:00:00.000Z',
      expiresAt: '2026-11-01T00:00:00.000Z',
      features: ['full-scan', 'auto-generation'],
      status: 'active',
      ...payloadOverrides
    },
    signature: ''
  };

  envelope.signature = crypto.sign(
    null,
    createLicenseSigningBytes(envelope),
    privateKey
  ).toString('base64url');

  return envelope;
}

function parseSupportAudit(stderr) {
  const prefix = 'WITNESS LICENSE AUDIT ';
  const line = stderr.split(/\r?\n/).find((value) => value.startsWith(prefix));
  assert.ok(line, 'license support audit tuple was not emitted');
  return JSON.parse(line.slice(prefix.length));
}

test('license verification emits a structured support audit tuple with exit code 13', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-license-support-'));
  const licensePath = path.join(dir, 'license.json');
  const publicKeyPath = path.join(dir, 'public.pem');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');

  try {
    const license = createSignedLicense(privateKey);
    const tampered = {
      ...license,
      payload: { ...license.payload, plan: 'enterprise-shield' }
    };

    await fs.writeFile(licensePath, JSON.stringify(tampered, null, 2), { mode: 0o600 });
    await fs.writeFile(publicKeyPath, publicKey.export({ format: 'pem', type: 'spki' }), { mode: 0o600 });

    const signatureFailure = runLicenseVerify([
      '--license', licensePath,
      '--repo-url', 'https://github.com/example/acme-app',
      '--public-key', publicKeyPath,
      '--quiet'
    ]);

    assert.equal(signatureFailure.status, 13);
    const signatureAudit = parseSupportAudit(signatureFailure.stderr);
    assert.deepEqual(signatureAudit, {
      schema: 'witness-license-support-audit.v1',
      exitCode: 13,
      code: 'LICENSE_SIGNATURE_INVALID',
      stage: 'signature',
      signal: 'signature-check-failed',
      details: {}
    });

    const valid = createSignedLicense(privateKey);
    await fs.writeFile(licensePath, JSON.stringify(valid, null, 2), { mode: 0o600 });

    const repoMismatch = runLicenseVerify([
      '--license', licensePath,
      '--repo-url', 'https://github.com/example/other-app',
      '--public-key', publicKeyPath,
      '--quiet'
    ]);

    assert.equal(repoMismatch.status, 13);
    const repoAudit = parseSupportAudit(repoMismatch.stderr);
    assert.equal(repoAudit.code, 'LICENSE_REPO_MISMATCH');
    assert.equal(repoAudit.stage, 'repository-binding');
    assert.equal(repoAudit.signal, 'repository-binding-mismatch');
    assert.deepEqual(repoAudit.details, {
      licensedRepo: 'https://github.com/example/acme-app',
      detectedRepo: 'https://github.com/example/other-app'
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
