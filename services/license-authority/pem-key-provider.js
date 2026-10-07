
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { LicenseAuthorityError } from '../../src/license-authority.js';

export const PEM_AUTHORITY_KEY_PROVIDER = 'witness-license-authority-pem-key-provider.v1';
export const LICENSE_LEASE_SIGNING_PURPOSE = 'license-lease';
export const MAX_AUTHORITY_KEY_FILE_BYTES = 16 * 1024;

function assertString(value, name, max = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_PROVIDER_INVALID',
      name + ' must be a non-empty string.'
    );
  }
}

function parseEd25519PrivateKey(pem) {
  try {
    const keyObject = crypto.createPrivateKey(pem);
    if (keyObject.asymmetricKeyType !== 'ed25519') {
      throw new Error('not ed25519');
    }
    return keyObject;
  } catch (error) {
    throw new LicenseAuthorityError(
      'AUTHORITY_SIGNING_KEY_INVALID',
      'Authority signing key must be a valid Ed25519 private key.',
      { cause: String(error?.message || error).slice(0, 200) }
    );
  }
}

function loadEd25519PrivateKeyFromPem(pem) {
  if (typeof pem !== 'string' || !pem.trim()) {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_PEM_UNAVAILABLE',
      'Authority signing key PEM is unavailable.'
    );
  }
  if (Buffer.byteLength(pem, 'utf8') > MAX_AUTHORITY_KEY_FILE_BYTES) {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_FILE_TOO_LARGE',
      'Authority signing key PEM exceeds the maximum supported size.'
    );
  }
  return parseEd25519PrivateKey(pem);
}

async function loadEd25519PrivateKey(keyPath) {
  const resolved = path.resolve(keyPath);

  let stat;
  try {
    stat = await fs.stat(resolved);
  } catch (error) {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_FILE_UNAVAILABLE',
      'Authority signing key file could not be read.',
      { cause: String(error?.message || error).slice(0, 200) }
    );
  }

  if (!stat.isFile()) {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_FILE_INVALID',
      'Authority signing key path must resolve to a regular file.'
    );
  }

  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_FILE_UNSAFE',
      'Authority signing key file must not be readable or writable by group or other users.'
    );
  }

  if (stat.size > MAX_AUTHORITY_KEY_FILE_BYTES) {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_FILE_TOO_LARGE',
      'Authority signing key file exceeds the maximum supported size.'
    );
  }

  if (process.platform !== 'win32' && (stat.mode & 0o400) === 0) {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_FILE_UNREADABLE_MODE',
      'Authority signing key file must be readable by its owner.'
    );
  }

  let pem;
  try {
    pem = await fs.readFile(resolved, 'utf8');
  } catch (error) {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_FILE_UNAVAILABLE',
      'Authority signing key file could not be read.',
      { cause: String(error?.message || error).slice(0, 200) }
    );
  }

  return parseEd25519PrivateKey(pem);
}

export function createPemEd25519KeyProvider({
  keyPath,
  keyPem,
  kid,
  purpose = LICENSE_LEASE_SIGNING_PURPOSE
} = {}) {
  if (!keyPath && !keyPem) {
    throw new LicenseAuthorityError('AUTHORITY_KEY_PROVIDER_INVALID', 'Either keyPath or keyPem must be provided.');
  }
  if (keyPath) assertString(keyPath, 'keyPath');
  if (keyPem) assertString(keyPem, 'keyPem', MAX_AUTHORITY_KEY_FILE_BYTES);

  assertString(kid, 'kid', 128);
  assertString(purpose, 'purpose', 128);

  let keyPromise = null;

  return Object.freeze({
    async getSigner({ purpose: requestedPurpose } = {}) {
      if (requestedPurpose !== purpose) {
        throw new LicenseAuthorityError(
          'AUTHORITY_KEY_PURPOSE_INVALID',
          'Authority key provider was asked for an unsupported signing purpose.'
        );
      }

      if (!keyPromise) {
        keyPromise = keyPem
          ? Promise.resolve(loadEd25519PrivateKeyFromPem(keyPem))
          : loadEd25519PrivateKey(keyPath);
      }

      const keyObject = await keyPromise;

      return Object.freeze({
        kid,
        async sign(bytes) {
          if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
            throw new LicenseAuthorityError(
              'AUTHORITY_SIGNING_INPUT_INVALID',
              'Authority signer accepts canonical signing bytes only.'
            );
          }
          return crypto.sign(null, bytes, keyObject).toString('base64url');
        }
      });
    }
  });
}
