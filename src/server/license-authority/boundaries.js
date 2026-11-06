import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';

export const AUTHORITY_PERSISTENCE_CONTRACT = 'witness-license-authority-persistence.v1';
export const AUTHORITY_KEY_MANAGEMENT_CONTRACT = 'witness-license-authority-key-management.v1';

function isFunction(value, name) {
  if (typeof value !== 'function') {
    throw new LicenseAuthorityError(
      'AUTHORITY_DEPENDENCY_INVALID',
      'Authority dependency method "' + name + '" must be a function.'
    );
  }
}

export function assertPersistenceBoundary(store) {
  if (!store || typeof store !== 'object') {
    throw new LicenseAuthorityError(
      'AUTHORITY_STORE_INVALID',
      'Authority persistence must be an object implementing the persistence contract.'
    );
  }

  for (const method of ['getLicense', 'putLicense', 'appendAudit', 'transaction']) {
    isFunction(store[method], method);
  }

  return store;
}

export function assertLeaseSigner(signer) {
  if (!signer || typeof signer !== 'object') {
    throw new LicenseAuthorityError(
      'AUTHORITY_SIGNER_INVALID',
      'Lease signer must be an object implementing the key-management signing contract.'
    );
  }
  if (typeof signer.kid !== 'string' || !signer.kid.trim() || signer.kid.length > 128) {
    throw new LicenseAuthorityError(
      'AUTHORITY_SIGNER_INVALID',
      'Lease signer kid must be a non-empty string.'
    );
  }
  isFunction(signer.sign, 'sign');

  for (const forbidden of ['privateKey', 'secretKey', 'keyObject']) {
    if (Object.prototype.hasOwnProperty.call(signer, forbidden)) {
      throw new LicenseAuthorityError(
        'AUTHORITY_KEY_MATERIAL_EXPOSED',
        'Lease signer must not expose private key material across the key-management boundary.'
      );
    }
  }

  return signer;
}

export function assertKeyManagementBoundary(provider) {
  if (!provider || typeof provider !== 'object') {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_PROVIDER_INVALID',
      'Authority key management provider must be an object implementing getSigner().'
    );
  }
  isFunction(provider.getSigner, 'getSigner');

  for (const forbidden of ['privateKey', 'secretKey', 'keyObject']) {
    if (Object.prototype.hasOwnProperty.call(provider, forbidden)) {
      throw new LicenseAuthorityError(
        'AUTHORITY_KEY_MATERIAL_EXPOSED',
        'Authority key provider must not expose private key material to the authority core.'
      );
    }
  }

  return provider;
}

export async function resolveLeaseSigner(provider, { purpose = 'license-lease' } = {}) {
  assertKeyManagementBoundary(provider);
  const signer = await provider.getSigner({ purpose });
  return assertLeaseSigner(signer);
}

export function assertSignatureText(signature) {
  if (typeof signature !== 'string' || !/^[A-Za-z0-9_-]+$/.test(signature)) {
    throw new LicenseAuthorityError(
      'AUTHORITY_SIGNATURE_INVALID',
      'Key provider returned an invalid base64url signature.'
    );
  }
  const bytes = Buffer.from(signature, 'base64url');
  if (bytes.length !== 64) {
    throw new LicenseAuthorityError(
      'AUTHORITY_SIGNATURE_INVALID',
      'Ed25519 signatures must be exactly 64 bytes.'
    );
  }
  return signature;
}
