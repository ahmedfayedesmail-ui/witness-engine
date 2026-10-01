import crypto from 'node:crypto';
import { PLAN_FEATURES, assertCommercialPlanEntitlements } from '../../src/entitlements.js';
import {
  LICENSE_AUTHORITY_SCHEMA,
  LicenseAuthorityError,
  createLicenseLeaseSigningBytes,
  transitionLicenseState,
  validateLicenseLeaseEnvelope
} from '../../src/license-authority.js';
import { normalizeRepositoryUrl } from '../../src/license.js';

export const LICENSE_RECORD_SCHEMA = 'witness-license-authority-record.v1';
export const AUTHORITY_AUDIT_SCHEMA = 'witness-license-authority-audit.v1';
export const DEFAULT_LEASE_TTL_SECONDS = 3600;
export const MAX_LEASE_TTL_SECONDS = 86400;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertPlainObject(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new LicenseAuthorityError('AUTHORITY_INPUT_INVALID', name + ' must be an object.');
  }
}

function assertString(value, name, max = 256) {
  if (typeof value !== 'string' || value.length < 1 || value.length > max) {
    throw new LicenseAuthorityError('AUTHORITY_INPUT_INVALID', name + ' must be a non-empty string.');
  }
}

function assertClock(now) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new LicenseAuthorityError('LICENSE_CLOCK_INVALID', 'Authority clock must be a valid Date.');
  }
}

function exactPlanFeatures(plan, features) {
  try {
    assertCommercialPlanEntitlements({ plan, features });
    return [...PLAN_FEATURES[plan]];
  } catch (error) {
    throw new LicenseAuthorityError(
      error?.code || 'LICENSE_PLAN_ENTITLEMENTS_INVALID',
      error?.message || 'Plan features do not match the commercial entitlement contract.'
    );
  }
}

export function createMemoryAuthorityStore() {
  const licenses = new Map();
  const audits = [];

  return Object.freeze({
    async getLicense(licenseId) {
      return licenses.has(licenseId) ? clone(licenses.get(licenseId)) : null;
    },
    async putLicense(record) {
      licenses.set(record.licenseId, clone(record));
      return clone(record);
    },
    async listLicenses() {
      return [...licenses.values()].map(clone);
    },
    async appendAudit(entry) {
      audits.push(clone(entry));
      return clone(entry);
    },
    async listAudit() {
      return audits.map(clone);
    }
  });
}

export function createEd25519Signer({ kid, privateKey }) {
  assertString(kid, 'kid', 128);

  let keyObject;
  try {
    keyObject = privateKey instanceof crypto.KeyObject
      ? privateKey
      : crypto.createPrivateKey(privateKey);
    if (keyObject.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
  } catch (error) {
    throw new LicenseAuthorityError(
      'AUTHORITY_SIGNING_KEY_INVALID',
      'Authority signing key must be a valid Ed25519 private key.',
      { cause: String(error?.message || error).slice(0, 300) }
    );
  }

  return Object.freeze({
    kid,
    async signLease(envelope) {
      const signature = crypto.sign(null, createLicenseLeaseSigningBytes(envelope), keyObject).toString('base64url');
      return { ...envelope, signature };
    }
  });
}

export class LicenseAuthority {
  constructor({
    store = createMemoryAuthorityStore(),
    signer,
    clock = () => new Date(),
    leaseTtlSeconds = DEFAULT_LEASE_TTL_SECONDS
  } = {}) {
    if (!store || typeof store.getLicense !== 'function' || typeof store.putLicense !== 'function' ||
        typeof store.appendAudit !== 'function') {
      throw new LicenseAuthorityError('AUTHORITY_STORE_INVALID', 'Authority store must implement getLicense, putLicense and appendAudit.');
    }
    if (!signer || typeof signer.signLease !== 'function' || typeof signer.kid !== 'string') {
      throw new LicenseAuthorityError('AUTHORITY_SIGNER_INVALID', 'Authority signer must expose kid and signLease().');
    }
    if (!Number.isSafeInteger(leaseTtlSeconds) || leaseTtlSeconds < 60 || leaseTtlSeconds > MAX_LEASE_TTL_SECONDS) {
      throw new LicenseAuthorityError(
        'AUTHORITY_LEASE_TTL_INVALID',
        'leaseTtlSeconds must be an integer between 60 and ' + MAX_LEASE_TTL_SECONDS + '.'
      );
    }

    this.store = store;
    this.signer = signer;
    this.clock = clock;
    this.leaseTtlSeconds = leaseTtlSeconds;
  }

  async createLicense({
    licenseId,
    customerId,
    plan,
    repoUrl,
    features = PLAN_FEATURES[plan] || []
  } = {}) {
    assertString(licenseId, 'licenseId');
    assertString(customerId, 'customerId');
    assertString(plan, 'plan', 128);
    const normalizedRepo = normalizeRepositoryUrl(repoUrl);
    const exactFeatures = exactPlanFeatures(plan, features);

    if (await this.store.getLicense(licenseId)) {
      throw new LicenseAuthorityError('LICENSE_ALREADY_EXISTS', 'License "' + licenseId + '" already exists.');
    }

    const now = this.clock();
    assertClock(now);

    const record = {
      schema: LICENSE_RECORD_SCHEMA,
      authoritySchema: LICENSE_AUTHORITY_SCHEMA,
      licenseId,
      customerId,
      plan,
      repoUrl: normalizedRepo,
      features: exactFeatures,
      state: 'pending',
      leaseGeneration: 0,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    };

    await this.store.putLicense(record);
    await this.store.appendAudit({
      schema: AUTHORITY_AUDIT_SCHEMA,
      licenseId,
      event: 'created',
      previousState: null,
      state: 'pending',
      changedAt: now.toISOString(),
      metadata: {}
    });

    return clone(record);
  }

  async getLicense(licenseId) {
    assertString(licenseId, 'licenseId');
    return this.store.getLicense(licenseId);
  }

  async applyEvent(licenseId, event, { metadata = {} } = {}) {
    const record = await this.getLicense(licenseId);
    if (!record) {
      throw new LicenseAuthorityError('LICENSE_NOT_FOUND', 'License "' + licenseId + '" was not found.');
    }

    const now = this.clock();
    assertClock(now);
    const transition = transitionLicenseState(record.state, event, { now, metadata });
    const updated = {
      ...record,
      state: transition.state,
      updatedAt: transition.changedAt
    };

    await this.store.putLicense(updated);
    await this.store.appendAudit({
      schema: AUTHORITY_AUDIT_SCHEMA,
      licenseId,
      event: transition.event,
      previousState: transition.previousState,
      state: transition.state,
      changedAt: transition.changedAt,
      metadata: transition.metadata
    });

    return clone(updated);
  }

  async issueLease(licenseId) {
    const record = await this.getLicense(licenseId);
    if (!record) {
      throw new LicenseAuthorityError('LICENSE_NOT_FOUND', 'License "' + licenseId + '" was not found.');
    }
    if (record.state !== 'active') {
      throw new LicenseAuthorityError(
        'LICENSE_NOT_ACTIVE',
        'Only active authority records can issue a lease.',
        { licenseId, state: record.state }
      );
    }

    const issuedAt = this.clock();
    assertClock(issuedAt);
    const expiresAt = new Date(issuedAt.getTime() + this.leaseTtlSeconds * 1000);
    const generation = record.leaseGeneration + 1;

    const envelope = {
      schema: 'witness-license-lease.v1',
      kid: this.signer.kid,
      payload: {
        leaseId: 'lease_' + crypto.randomUUID(),
        licenseId: record.licenseId,
        customerId: record.customerId,
        plan: record.plan,
        repoUrl: record.repoUrl,
        issuedAt: issuedAt.toISOString(),
        notBefore: issuedAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
        features: [...record.features],
        status: 'active',
        generation
      },
      signature: ''
    };

    const signed = await this.signer.signLease(envelope);
    validateLicenseLeaseEnvelope(signed);

    const updated = {
      ...record,
      leaseGeneration: generation,
      updatedAt: issuedAt.toISOString()
    };
    await this.store.putLicense(updated);
    await this.store.appendAudit({
      schema: AUTHORITY_AUDIT_SCHEMA,
      licenseId,
      event: 'lease.issued',
      previousState: record.state,
      state: record.state,
      changedAt: issuedAt.toISOString(),
      metadata: {
        leaseId: signed.payload.leaseId,
        generation,
        expiresAt: signed.payload.expiresAt,
        kid: signed.kid
      }
    });

    return clone(signed);
  }
}
