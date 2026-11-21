/**
 * TypeScript declarations for the LicenseAuthority class (core.js)
 */

import type { LicenseAuthorityError } from '@/lib/witness/license-authority';

export interface LicenseRecord {
  schema: string;
  licenseId: string;
  customerId: string;
  plan: string;
  repoUrl: string;
  features: string[];
  addOnIds?: string[];
  state: 'pending' | 'active' | 'cancelled';
  leaseGeneration: number;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface LeaseRecord {
  schema: string;
  licenseId: string;
  leaseId: string;
  nonce: string;
  leaseGeneration: number;
  expiresAt: string;
  encodedAndSignedLeaseEnvelope: string;
  createdAt: string;
  [key: string]: unknown;
}

export declare class LicenseAuthority {
  store: unknown;
  keyProvider: unknown;
  clock: () => Date;
  leaseTtlSeconds: number;

  constructor(options?: {
    store?: unknown;
    keyProvider?: unknown;
    clock?: () => Date;
    leaseTtlSeconds?: number;
  });

  createLicense(options: {
    licenseId: string;
    customerId: string;
    plan: string;
    repoUrl: string;
    features?: string[];
    addOnIds?: string[];
  }): Promise<LicenseRecord>;

  getLicense(licenseId: string): Promise<LicenseRecord | null>;

  listLicenses(options?: { limit?: number }): Promise<LicenseRecord[]>;

  listAudit(options?: { limit?: number }): Promise<unknown[]>;

  applyEvent(
    licenseId: string,
    event: string,
    options?: { metadata?: Record<string, unknown> }
  ): Promise<LicenseRecord>;

  issueLease(licenseId: string): Promise<LeaseRecord>;

  applyEventAndIssueLease(
    licenseId: string,
    event: string,
    options?: { operationKey?: string; metadata?: Record<string, unknown> }
  ): Promise<{ state: string; lease: LeaseRecord }>;

  issueLicenseForLease(
    licenseId: string,
    lease: LeaseRecord,
    options?: { expiresAt?: string | null; extensions?: Record<string, unknown> }
  ): Promise<{ payload: unknown; encodedAndSignedEnvelope: string }>;

  /**
   * Atomically create a license record, activate it, and issue a signed license artifact.
   * This is the preferred single-step operation for manual overrides and fulfillment.
   * Returns the signed license envelope: { schema, kid, payload, signature }.
   */
  createAndIssueLicense(options: {
    licenseId: string;
    customerId: string;
    plan: string;
    repoUrl: string;
    features?: string[];
    addOnIds?: string[];
    expiresAt?: string | null;
    extensions?: Record<string, unknown>;
    activationMetadata?: Record<string, unknown>;
    ownerAuthorizationUse?: {
      grantId: string;
      nonce: string;
      subject: string;
      kid: string;
    } | null;
  }): Promise<{
    schema: string;
    kid: string;
    payload: {
      licenseId: string;
      customerId: string;
      plan: string;
      repoUrl: string;
      issuedAt: string;
      notBefore: string;
      expiresAt: string;
      features: string[];
      status: string;
      extensions: Record<string, unknown>;
    };
    signature: string;
  }>;

  issueLicense(
    licenseId: string,
    options?: { expiresAt?: string | null; extensions?: Record<string, unknown> }
  ): Promise<{ payload: unknown; encodedAndSignedEnvelope: string }>;
}

export class LicenseAuthorityError extends Error {
  code: string;
  details?: Record<string, unknown>;
  constructor(code: string, message: string, details?: Record<string, unknown>);
}
