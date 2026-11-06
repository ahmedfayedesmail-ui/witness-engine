
import crypto from 'node:crypto';
import { PLAN_FEATURES, assertCommercialPlanEntitlements } from '@/lib/witness/entitlements.js';
import { COMMERCIAL_ADDONS } from '@/lib/witness/commercial-config.js';
import {
  LICENSE_AUTHORITY_SCHEMA,
  LicenseAuthorityError,
  createLicenseLeaseSigningBytes,
  transitionLicenseState,
  validateLicenseLeaseEnvelope
} from '@/lib/witness/license-authority.js';
import {
  createLicenseSigningBytes,
  normalizeRepositoryUrl,
  validateLicenseEnvelope
} from '@/lib/witness/license.js';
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
export const LEASE_ORCHESTRATION_SCHEMA = 'witness-license-lease-orchestration.v1';
export const LEASE_ELIGIBLE_AUTHORITY_EVENTS = Object.freeze(['activate', 'renew', 'payment-succeeded']);

function normalizeRecordAddOnIds(addOnIds, plan) {
  if (addOnIds === undefined || addOnIds === null) return [];
  if (!Array.isArray(addOnIds) || addOnIds.some((id) => typeof id !== 'string' || !Object.hasOwn(COMMERCIAL_ADDONS, id))) {
    throw new LicenseAuthorityError('LICENSE_ADDON_INVALID', 'License add-on ids must contain only supported WITNESS commercial add-ons.');
  }
  const ids = [...new Set(addOnIds)].sort();
  for (const id of ids) {
    if (!COMMERCIAL_ADDONS[id].requiresPlans.includes(plan)) {
      throw new LicenseAuthorityError('LICENSE_ADDON_PLAN_INVALID', 'Add-on "' + id + '" is not eligible for plan "' + plan + '".');
    }
  }
  return ids;
}

// Signed add-on entitlements may only name add-ons bound to the Authority record when it
// was created (from a paid activation or an owner-authorized override), with the exact
// catalog features and billing type. Caller-supplied extensions cannot add entitlements.
function assertCommercialAddOnExtensions(extensions, record) {
  const declared = extensions?.commercial?.addOns;
  if (declared === undefined) return;
  if (!Array.isArray(declared)) {
    throw new LicenseAuthorityError('LICENSE_ADDON_EXTENSION_INVALID', 'extensions.commercial.addOns must be an array.');
  }
  const bound = new Set(Array.isArray(record.addOnIds) ? record.addOnIds : []);
  const seen = new Set();
  for (const entry of declared) {
    const id = entry?.id;
    if (typeof id !== 'string' || !Object.hasOwn(COMMERCIAL_ADDONS, id) || seen.has(id)) {
      throw new LicenseAuthorityError('LICENSE_ADDON_EXTENSION_INVALID', 'extensions.commercial.addOns contains an unsupported or duplicate add-on.');
    }
    seen.add(id);
    if (!bound.has(id)) {
      throw new LicenseAuthorityError('LICENSE_ADDON_NOT_BOUND', 'Add-on "' + id + '" is not bound to this Authority license record.', {
        licenseId: record.licenseId || null,
        addOnId: id
      });
    }
    const contract = COMMERCIAL_ADDONS[id];
    if (!contract.requiresPlans.includes(record.plan)) {
      throw new LicenseAuthorityError('LICENSE_ADDON_PLAN_INVALID', 'Add-on "' + id + '" is not eligible for plan "' + record.plan + '".');
    }
    const actual = Array.isArray(entry.features) ? [...new Set(entry.features)].sort() : null;
    const expected = [...contract.features].sort();
    if (!actual || actual.length !== expected.length || actual.some((feature, index) => feature !== expected[index]) ||
        entry.billingType !== contract.billingType) {
      throw new LicenseAuthorityError('LICENSE_ADDON_CONTRACT_MISMATCH', 'Add-on "' + id + '" does not match the commercial add-on contract.');
    }
  }
}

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
  const leaseOperations = new Map();
  let transactionTail = Promise.resolve();

  const snapshot = () => ({
    licenses: new Map([...licenses.entries()].map(([id, record]) => [id, clone(record)])),
    audits: audits.map(clone),
    leaseOperations: new Map([...leaseOperations.entries()].map(([key, record]) => [key, clone(record)]))
  });

  const restore = (state) => {
    licenses.clear();
    for (const [id, record] of state.licenses.entries()) licenses.set(id, clone(record));
    audits.length = 0;
    audits.push(...state.audits.map(clone));
    leaseOperations.clear();
    for (const [key, record] of state.leaseOperations.entries()) leaseOperations.set(key, clone(record));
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

    async getLeaseOperation(operationKey) {
      return leaseOperations.has(operationKey) ? clone(leaseOperations.get(operationKey)) : null;
    },

    async putLeaseOperation(record) {
      leaseOperations.set(record.operationKey, clone(record));
      return clone(record);
    },

    async lockOwnerAuthorization() {},

    async getOwnerAuthorizationUse(grantId) {
      const entry = audits.find((candidate) =>
        candidate.event === 'owner.authorization.used' &&
        candidate.metadata?.grantId === grantId
      );
      return entry ? clone(entry) : null;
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
          appendAudit: api.appendAudit,
          lockLeaseOperation: async () => {},
          getLeaseOperation: api.getLeaseOperation,
          lockOwnerAuthorization: api.lockOwnerAuthorization,
          getOwnerAuthorizationUse: api.getOwnerAuthorizationUse,
          putLeaseOperation: api.putLeaseOperation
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

async function issueLeaseInTransaction(authority, tx, record, issuedAt) {
  if (record.state !== 'active') {
    throw new LicenseAuthorityError(
      'LICENSE_NOT_ACTIVE',
      'Only active authority records can issue signed leases.',
      { licenseId: record.licenseId, state: record.state }
    );
  }

  assertClock(issuedAt);
  const expiresAt = new Date(issuedAt.getTime() + authority.leaseTtlSeconds * 1000);
  const generation = record.leaseGeneration + 1;
  const signer = await resolveLeaseSigner(authority.keyProvider);

  const payload = {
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
  };

  const envelope = {
    schema: 'witness-license-lease.v1',
    kid: signer.kid,
    payload,
    signature: ''
  };

  const signingBytes = createLicenseLeaseSigningBytes(envelope);
  const rawSignature = await signer.sign(signingBytes);
  const signed = {
    ...envelope,
    signature: assertSignatureText(rawSignature)
  };

  validateLicenseLeaseEnvelope(signed);

  const updated = {
    ...record,
    leaseGeneration: generation,
    updatedAt: issuedAt.toISOString()
  };

  await tx.putLicense(updated);
  await tx.appendAudit({
    schema: AUTHORITY_AUDIT_SCHEMA,
    licenseId: record.licenseId,
    event: 'lease.issued',
    previousState: record.state,
    state: record.state,
    changedAt: issuedAt.toISOString(),
    metadata: {
      generation,
      artifactSchema: 'witness-license-lease.v1',
      kid: signed.kid
    }
  });

  return Object.freeze({updated: clone(updated), lease: clone(signed)});
}

async function issueSignedAuthorityArtifactInTransaction(authority, tx, record, licenseId, {
  schema,
  expiresAt = null,
  buildPayload,
  validateEnvelope,
  auditEvent,
  auditMetadata = {}
}) {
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
}

async function issueSignedAuthorityArtifact(authority, licenseId, options) {
  return authority.store.transaction(async (tx) => {
    const record = await tx.getLicense(licenseId);
    return issueSignedAuthorityArtifactInTransaction(authority, tx, record, licenseId, options);
  });
}

const MAX_LIST_ROWS = 500;

function boundedListLimit(limit) {
  return Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, MAX_LIST_ROWS) : 100;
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
    features = PLAN_FEATURES[plan] || [],
    addOnIds = []
  } = {}) {
    assertString(licenseId, 'licenseId');
    assertString(customerId, 'customerId');
    assertString(plan, 'plan', 128);
    const normalizedRepo = normalizeRepositoryUrl(repoUrl);
    const exactFeatures = exactPlanFeatures(plan, features);
    const boundAddOnIds = normalizeRecordAddOnIds(addOnIds, plan);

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
        ...(boundAddOnIds.length ? {addOnIds: boundAddOnIds} : {}),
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

  async createAndIssueLicense({
    licenseId,
    customerId,
    plan,
    repoUrl,
    features = PLAN_FEATURES[plan] || [],
    addOnIds = [],
    expiresAt = null,
    extensions = {},
    activationMetadata = {},
    ownerAuthorizationUse = null
  } = {}) {
    assertString(licenseId, 'licenseId');
    assertString(customerId, 'customerId');
    assertString(plan, 'plan', 128);
    const normalizedRepo = normalizeRepositoryUrl(repoUrl);
    const exactFeatures = exactPlanFeatures(plan, features);
    const boundAddOnIds = normalizeRecordAddOnIds(addOnIds, plan);

    if (!extensions || typeof extensions !== 'object' || Array.isArray(extensions)) {
      throw new LicenseAuthorityError(
        'LICENSE_EXTENSIONS_INVALID',
        'License extensions must be an object.'
      );
    }
    assertCommercialAddOnExtensions(extensions, {licenseId, plan, addOnIds: boundAddOnIds});
    if (!activationMetadata || typeof activationMetadata !== 'object' || Array.isArray(activationMetadata)) {
      throw new LicenseAuthorityError(
        'AUTHORITY_METADATA_INVALID',
        'Activation metadata must be an object.'
      );
    }
    if (ownerAuthorizationUse !== null) {
      if (typeof ownerAuthorizationUse !== 'object' || Array.isArray(ownerAuthorizationUse)) {
        throw new LicenseAuthorityError('OWNER_AUTH_USE_INVALID', 'Owner authorization use must be an object.');
      }
      for (const field of ['grantId', 'nonce', 'subject', 'kid']) {
        assertString(ownerAuthorizationUse[field], 'ownerAuthorizationUse.' + field, 256);
      }
    }

    return this.store.transaction(async (tx) => {
      if (ownerAuthorizationUse !== null) {
        if (typeof tx.lockOwnerAuthorization !== 'function' || typeof tx.getOwnerAuthorizationUse !== 'function') {
          throw new LicenseAuthorityError(
            'OWNER_AUTH_REPLAY_PERSISTENCE_UNSUPPORTED',
            'Owner authorization replay protection requires transactional persistence support.'
          );
        }
        await tx.lockOwnerAuthorization(ownerAuthorizationUse.grantId);
        const previousUse = await tx.getOwnerAuthorizationUse(ownerAuthorizationUse.grantId);
        if (previousUse) {
          throw new LicenseAuthorityError(
            'OWNER_AUTH_REPLAYED',
            'Owner authorization grant has already been used.',
            {grantId: ownerAuthorizationUse.grantId, firstLicenseId: previousUse.licenseId}
          );
        }
      }

      if (await tx.getLicense(licenseId)) {
        throw new LicenseAuthorityError('LICENSE_ALREADY_EXISTS', 'License "' + licenseId + '" already exists.');
      }

      const now = this.clock();
      assertClock(now);

      const pending = {
        schema: LICENSE_RECORD_SCHEMA,
        authoritySchema: LICENSE_AUTHORITY_SCHEMA,
        licenseId,
        customerId,
        plan,
        repoUrl: normalizedRepo,
        features: exactFeatures,
        ...(boundAddOnIds.length ? {addOnIds: boundAddOnIds} : {}),
        state: 'pending',
        leaseGeneration: 0,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      };

      await tx.putLicense(pending);
      await tx.appendAudit({
        schema: AUTHORITY_AUDIT_SCHEMA,
        licenseId,
        event: 'created',
        previousState: null,
        state: 'pending',
        changedAt: now.toISOString(),
        metadata: {}
      });

      const transition = transitionLicenseState('pending', 'activate', {
        now,
        metadata: activationMetadata
      });

      const active = {
        ...pending,
        state: transition.state,
        updatedAt: transition.changedAt
      };

      await tx.putLicense(active);
      await tx.appendAudit({
        schema: AUTHORITY_AUDIT_SCHEMA,
        licenseId,
        event: transition.event,
        previousState: transition.previousState,
        state: transition.state,
        changedAt: transition.changedAt,
        metadata: transition.metadata
      });

      const signedLicense = await issueSignedAuthorityArtifactInTransaction(this, tx, active, licenseId, {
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

      if (ownerAuthorizationUse !== null) {
        await tx.appendAudit({
          schema: AUTHORITY_AUDIT_SCHEMA,
          licenseId,
          event: 'owner.authorization.used',
          previousState: active.state,
          state: active.state,
          changedAt: signedLicense.payload.issuedAt,
          metadata: {
            grantId: ownerAuthorizationUse.grantId,
            nonce: ownerAuthorizationUse.nonce,
            subject: ownerAuthorizationUse.subject,
            kid: ownerAuthorizationUse.kid
          }
        });
      }

      return signedLicense;
    });
  }

  async getLicense(licenseId) {
    assertString(licenseId, 'licenseId');
    return this.store.getLicense(licenseId);
  }

  // Read-only views for the owner console (src/owner-console.js). A store that cannot list says so.
  async listLicenses({limit = 100} = {}) {
    if (typeof this.store.listLicenses !== 'function') {
      throw new LicenseAuthorityError('AUTHORITY_STORE_LIST_UNSUPPORTED', 'This Authority store cannot list licenses.');
    }
    const records = await this.store.listLicenses({limit});
    return [...records]
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
      .slice(0, boundedListLimit(limit));
  }

  async listAudit({limit = 50} = {}) {
    if (typeof this.store.listAudit !== 'function') {
      throw new LicenseAuthorityError('AUTHORITY_STORE_LIST_UNSUPPORTED', 'This Authority store cannot list audit entries.');
    }
    const entries = await this.store.listAudit({limit});
    return entries.slice(-boundedListLimit(limit));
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
    return this.store.transaction(async (tx) => {
      const record = await tx.getLicense(licenseId);
      if (!record) {
        throw new LicenseAuthorityError('LICENSE_NOT_FOUND', 'License "' + licenseId + '" was not found.');
      }
      const now = this.clock();
      assertClock(now);
      const result = await issueLeaseInTransaction(this, tx, record, now);
      return clone(result.lease);
    });
  }

  async applyEventAndIssueLease(licenseId, event, {operationKey, metadata = {}} = {}) {
    assertString(licenseId, 'licenseId');
    assertString(operationKey, 'operationKey', 512);

    if (!LEASE_ELIGIBLE_AUTHORITY_EVENTS.includes(event)) {
      throw new LicenseAuthorityError(
        'LEASE_ORCHESTRATION_EVENT_UNSUPPORTED',
        'Authority event "' + String(event) + '" is not eligible for automatic lease orchestration.',
        {event}
      );
    }

    if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw new LicenseAuthorityError(
        'LEASE_ORCHESTRATION_METADATA_INVALID',
        'Lease orchestration metadata must be an object.'
      );
    }

    return this.store.transaction(async (tx) => {
      if (typeof tx.getLeaseOperation !== 'function' || typeof tx.putLeaseOperation !== 'function') {
        throw new LicenseAuthorityError(
          'LEASE_ORCHESTRATION_PERSISTENCE_UNSUPPORTED',
          'Authority persistence must support durable lease orchestration operations.'
        );
      }

      if (typeof tx.lockLeaseOperation === 'function') {
        await tx.lockLeaseOperation(operationKey);
      }
      const existing = await tx.getLeaseOperation(operationKey);
      if (existing) {
        const sameRequest =
          existing.licenseId === licenseId &&
          existing.event === event &&
          existing.metadata?.billingEventId === metadata?.billingEventId &&
          existing.metadata?.billingEventHash === metadata?.billingEventHash;

        if (!sameRequest) {
          throw new LicenseAuthorityError(
            'LEASE_ORCHESTRATION_IDEMPOTENCY_CONFLICT',
            'Lease orchestration operation key was reused for different authority work.',
            {operationKey, licenseId, event}
          );
        }

        return Object.freeze({
          status: 'duplicate',
          operationKey,
          licenseId,
          authorityState: existing.authorityState,
          lease: clone(existing.lease)
        });
      }

      const record = await tx.getLicense(licenseId);
      if (!record) {
        throw new LicenseAuthorityError('LICENSE_NOT_FOUND', 'License "' + licenseId + '" was not found.');
      }

      const now = this.clock();
      assertClock(now);
      const transition = transitionLicenseState(record.state, event, {now, metadata});

      if (transition.state !== 'active') {
        throw new LicenseAuthorityError(
          'LEASE_ORCHESTRATION_STATE_INVALID',
          'Lease orchestration requires the resulting Authority state to be active.',
          {licenseId, event, state: transition.state}
        );
      }

      const transitioned = {
        ...record,
        state: transition.state,
        updatedAt: transition.changedAt
      };

      await tx.putLicense(transitioned);
      await tx.appendAudit({
        schema: AUTHORITY_AUDIT_SCHEMA,
        licenseId,
        event: transition.event,
        previousState: transition.previousState,
        state: transition.state,
        changedAt: transition.changedAt,
        metadata: transition.metadata
      });

      const issued = await issueLeaseInTransaction(this, tx, transitioned, now);
      const operation = {
        schema: LEASE_ORCHESTRATION_SCHEMA,
        operationKey,
        licenseId,
        event,
        status: 'issued',
        authorityState: issued.updated.state,
        lease: issued.lease,
        metadata: {...metadata},
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      };

      await tx.putLeaseOperation(operation);

      return Object.freeze({
        status: 'processed',
        operationKey,
        licenseId,
        authorityState: issued.updated.state,
        lease: clone(issued.lease)
      });
    });
  }

  async issueLicenseForLease(licenseId, lease, {expiresAt, extensions = {}} = {}) {
    assertString(licenseId, 'licenseId');

    if (!lease || typeof lease !== 'object') {
      throw new LicenseAuthorityError('LICENSE_LEASE_REQUIRED', 'A signed active lease is required for deterministic license issuance.');
    }

    const checkedLease = validateLicenseLeaseEnvelope(lease);
    if (checkedLease.payload.licenseId !== licenseId) {
      throw new LicenseAuthorityError('LICENSE_LEASE_LICENSE_MISMATCH', 'Lease licenseId does not match the requested Authority license.', {
        leaseLicenseId: checkedLease.payload.licenseId,
        licenseId
      });
    }

    if (checkedLease.payload.status !== 'active') {
      throw new LicenseAuthorityError('LICENSE_LEASE_NOT_ACTIVE', 'Only an active lease can anchor deterministic license issuance.');
    }

    if (!Number.isFinite(Date.parse(checkedLease.payload.expiresAt))) {
      throw new LicenseAuthorityError('LICENSE_LEASE_WINDOW_INVALID', 'Lease expiry must be a valid timestamp.');
    }

    if (expiresAt === undefined || expiresAt === null) {
      throw new LicenseAuthorityError('LICENSE_EXPIRY_REQUIRED', 'Deterministic license issuance requires an explicit entitlement expiry.');
    }

    const requestedExpiry = new Date(expiresAt);
    const issuedAt = new Date(checkedLease.payload.issuedAt);
    if (Number.isNaN(requestedExpiry.getTime()) || requestedExpiry.getTime() < issuedAt.getTime()) {
      throw new LicenseAuthorityError('LICENSE_EXPIRY_INVALID', 'Signed license expiry must be at or after the lease issuance time.');
    }

    return this.store.transaction(async (tx) => {
      const record = await tx.getLicense(licenseId);
      if (!record) {
        throw new LicenseAuthorityError('LICENSE_NOT_FOUND', 'License "' + licenseId + '" was not found.');
      }
      if (record.state !== 'active') {
        throw new LicenseAuthorityError('LICENSE_NOT_ACTIVE', 'Only active Authority records can issue signed licenses.', {
          licenseId,
          state: record.state
        });
      }
      if (record.leaseGeneration !== checkedLease.payload.generation) {
        throw new LicenseAuthorityError(
          'LICENSE_LEASE_GENERATION_MISMATCH',
          'Deterministic license issuance must use the current Authority lease generation.',
          {
            licenseId,
            authorityGeneration: record.leaseGeneration,
            leaseGeneration: checkedLease.payload.generation
          }
        );
      }
      if (record.customerId !== checkedLease.payload.customerId ||
          record.plan !== checkedLease.payload.plan ||
          record.repoUrl !== checkedLease.payload.repoUrl) {
        throw new LicenseAuthorityError(
          'LICENSE_LEASE_BINDING_MISMATCH',
          'Lease binding does not match the current Authority license record.',
          {licenseId}
        );
      }
      assertCommercialAddOnExtensions(extensions, record);

      const signer = await resolveLeaseSigner(this.keyProvider);
      if (signer.kid !== checkedLease.kid) {
        throw new LicenseAuthorityError(
          'LICENSE_LEASE_SIGNER_ROTATED',
          'The configured Authority signing key does not match the lease key id; deterministic recovery cannot continue safely.',
          {
            leaseKid: checkedLease.kid,
            configuredKid: signer.kid
          }
        );
      }

      const payload = {
        licenseId: record.licenseId,
        customerId: record.customerId,
        plan: record.plan,
        repoUrl: record.repoUrl,
        issuedAt: checkedLease.payload.issuedAt,
        notBefore: checkedLease.payload.notBefore,
        expiresAt: requestedExpiry.toISOString(),
        features: [...record.features],
        status: 'active',
        extensions: {
          ...extensions,
          authority: {
            ...(extensions.authority || {}),
            generation: checkedLease.payload.generation,
            kid: signer.kid
          }
        }
      };

      const envelope = {
        schema: 'witness-license.v1',
        kid: signer.kid,
        payload,
        signature: ''
      };

      const rawSignature = await signer.sign(createLicenseSigningBytes(envelope));
      const signed = {
        ...envelope,
        signature: assertSignatureText(rawSignature)
      };

      validateLicenseEnvelope(signed);

      await tx.appendAudit({
        schema: AUTHORITY_AUDIT_SCHEMA,
        licenseId,
        event: 'license.issued.deterministic',
        previousState: record.state,
        state: record.state,
        changedAt: issuedAt.toISOString(),
        metadata: {
          generation: checkedLease.payload.generation,
          artifactSchema: 'witness-license.v1',
          kid: signed.kid,
          leaseId: checkedLease.payload.leaseId
        }
      });

      return clone(signed);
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
      buildPayload: async ({record, signer, issuedAt, expiresAt: resolvedExpiry, generation}) => (assertCommercialAddOnExtensions(extensions, record), {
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
