
import crypto from 'node:crypto';
import { PLAN_FEATURES, assertCommercialPlanEntitlements } from '../../src/entitlements.js';
import {
  LICENSE_AUTHORITY_SCHEMA,
  LicenseAuthorityError,
  createLicenseLeaseSigningBytes,
  transitionLicenseState,
  validateLicenseLeaseEnvelope
} from '../../src/license-authority.js';
import {
  createLicenseSigningBytes,
  normalizeRepositoryUrl,
  validateLicenseEnvelope
} from '../../src/license.js';
import {
  assertKeyManagementBoundary,
  assertPersistenceBoundary,
  assertSignatureText,
  resolveLeaseSigner
} from './boundaries.js';

export const LICENSE_RECORD_SCHEMA = 'witness-license-authority-record.v1';
export const AUTHORITY_AUDIT_SCHEMA = 'witness-license-authority-audit.v1';
export const DEFAULT_LEASE_TTL_SECONDS = 3600;
export const MAX_LEASE_TTL_SECONDS = 86400;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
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
  let transactionTail = Promise.resolve();

  const snapshot = () => ({
    licenses: new Map([...licenses.entries()].map(([id, record]) => [id, clone(record)])),
    audits: audits.map(clone)
  });

  const restore = (state) => {
    licenses.clear();
    for (const [id, record] of state.licenses.entries()) licenses.set(id, clone(record));
    audits.length = 0;
    audits.push(...state.audits.map(clone));
  };

  const api = {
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
    },

    async transaction(work) {
      if (typeof work !== 'function') {
        throw new LicenseAuthorityError('AUTHORITY_TRANSACTION_INVALID', 'Persistence transaction callback must be a function.');
      }

      const execute = transactionTail.then(async () => {
        const before = snapshot();
        const tx = Object.freeze({
          getLicense: api.getLicense,
          putLicense: api.putLicense,
          appendAudit: api.appendAudit
        });

        try {
          return await work(tx);
        } catch (error) {
          restore(before);
          throw error;
        }
      });

      transactionTail = execute.catch(() => {});
      return execute;
    }
  };

  return Object.freeze(api);
}

async function issueSignedAuthorityArtifact(authority, licenseId, {
  schema,
  expiresAt = null,
  buildPayload,
  validateEnvelope,
  auditEvent,
  auditMetadata = {}
}) {
  return authority.store.transaction(async (tx) => {
    const record = await tx.getLicense(licenseId);
    if (!record) {
      throw new LicenseAuthorityError('LICENSE_NOT_FOUND', 'License "' + licenseId + '" was not found.');
    }
    if (record.state !== 'active') {
      throw new LicenseAuthorityError(
        'LICENSE_NOT_ACTIVE',
        'Only active authority records can issue signed artifacts.',
        { licenseId, state: record.state }
      );
    }

    const issuedAt = authority.clock();
    assertClock(issuedAt);
    const requestedExpiry = expiresAt === null
      ? new Date(issuedAt.getTime() + authority.leaseTtlSeconds * 1000)
      : new Date(expiresAt);

    if (Number.isNaN(requestedExpiry.getTime()) || requestedExpiry.getTime() < issuedAt.getTime()) {
      throw new LicenseAuthorityError(
        'LICENSE_EXPIRY_INVALID',
        'Signed authority artifact expiry must be a valid time after issuance.'
      );
    }

    const generation = record.leaseGeneration + 1;
    const signer = await resolveLeaseSigner(authority.keyProvider);
    const payload = await buildPayload({
      record,
      signer,
      issuedAt,
      expiresAt: requestedExpiry,
      generation
    });

    const envelope = {
      schema,
      kid: signer.kid,
      payload,
      signature: ''
    };

    const signingBytes = schema === 'witness-license-lease.v1'
      ? createLicenseLeaseSigningBytes(envelope)
      : createLicenseSigningBytes(envelope);

    const rawSignature = await signer.sign(signingBytes);
    const signed = {
      ...envelope,
      signature: assertSignatureText(rawSignature)
    };

    validateEnvelope(signed);

    const updated = {
      ...record,
      leaseGeneration: generation,
      updatedAt: issuedAt.toISOString()
    };

    await tx.putLicense(updated);
    await tx.appendAudit({
      schema: AUTHORITY_AUDIT_SCHEMA,
      licenseId,
      event: auditEvent,
      previousState: record.state,
      state: record.state,
      changedAt: issuedAt.toISOString(),
      metadata: {
        ...auditMetadata,
        generation,
        artifactSchema: schema,
        kid: signed.kid
      }
    });

    return clone(signed);
  });
}

export class LicenseAuthority {
  constructor({
    store = createMemoryAuthorityStore(),
    keyProvider,
    clock = () => new Date(),
    leaseTtlSeconds = DEFAULT_LEASE_TTL_SECONDS
  } = {}) {
    assertPersistenceBoundary(store);
    assertKeyManagementBoundary(keyProvider);

    if (!Number.isSafeInteger(leaseTtlSeconds) || leaseTtlSeconds < 60 || leaseTtlSeconds > MAX_LEASE_TTL_SECONDS) {
      throw new LicenseAuthorityError(
        'AUTHORITY_LEASE_TTL_INVALID',
        'leaseTtlSeconds must be an integer between 60 and ' + MAX_LEASE_TTL_SECONDS + '.'
      );
    }

    this.store = store;
    this.keyProvider = keyProvider;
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

    return this.store.transaction(async (tx) => {
      if (await tx.getLicense(licenseId)) {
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

      await tx.putLicense(record);
      await tx.appendAudit({
        schema: AUTHORITY_AUDIT_SCHEMA,
        licenseId,
        event: 'created',
        previousState: null,
        state: 'pending',
        changedAt: now.toISOString(),
        metadata: {}
      });

      return clone(record);
    });
  }

  async getLicense(licenseId) {
    assertString(licenseId, 'licenseId');
    return this.store.getLicense(licenseId);
  }

  async applyEvent(licenseId, event, { metadata = {} } = {}) {
    assertString(licenseId, 'licenseId');

    return this.store.transaction(async (tx) => {
      const record = await tx.getLicense(licenseId);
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

      await tx.putLicense(updated);
      await tx.appendAudit({
        schema: AUTHORITY_AUDIT_SCHEMA,
        licenseId,
        event: transition.event,
        previousState: transition.previousState,
        state: transition.state,
        changedAt: transition.changedAt,
        metadata: transition.metadata
      });

      return clone(updated);
    });
  }

  async issueLease(licenseId) {
    assertString(licenseId, 'licenseId');

    return issueSignedAuthorityArtifact(this, licenseId, {
      schema: 'witness-license-lease.v1',
      auditEvent: 'lease.issued',
      buildPayload: async ({record, issuedAt, expiresAt, generation}) => ({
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
      }),
      validateEnvelope: validateLicenseLeaseEnvelope
    });
  }

  async issueLicense(licenseId, {expiresAt = null, extensions = {}} = {}) {
    assertString(licenseId, 'licenseId');

    if (extensions === null || typeof extensions !== 'object' || Array.isArray(extensions)) {
      throw new LicenseAuthorityError(
        'LICENSE_EXTENSIONS_INVALID',
        'License extensions must be an object.'
      );
    }

    return issueSignedAuthorityArtifact(this, licenseId, {
      schema: 'witness-license.v1',
      expiresAt,
      auditEvent: 'license.issued',
      auditMetadata: {
        extensionsKeys: Object.keys(extensions).sort()
      },
      buildPayload: async ({record, signer, issuedAt, expiresAt: resolvedExpiry, generation}) => ({
        licenseId: record.licenseId,
        customerId: record.customerId,
        plan: record.plan,
        repoUrl: record.repoUrl,
        issuedAt: issuedAt.toISOString(),
        notBefore: issuedAt.toISOString(),
        expiresAt: resolvedExpiry.toISOString(),
        features: [...record.features],
        status: 'active',
        extensions: {
          ...extensions,
          authority: {
            ...(extensions.authority || {}),
            generation,
            kid: signer.kid
          }
        }
      }),
      validateEnvelope: validateLicenseEnvelope
    });
  }
}
