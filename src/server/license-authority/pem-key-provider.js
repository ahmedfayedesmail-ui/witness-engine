
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';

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

// For a host with no private filesystem (Vercel): the PEM text arrives in a secret environment variable, with its line
// breaks as real newlines or as the two characters \n. The errors carry no cause, so no key text can reach a log.
function parseEd25519PrivateKeyPem(keyPem) {
  if (Buffer.byteLength(keyPem, 'utf8') > MAX_AUTHORITY_KEY_FILE_BYTES) {
    throw new LicenseAuthorityError(
      'AUTHORITY_SIGNING_KEY_INVALID',
      'Authority signing key exceeds the maximum supported size.'
    );
  }

  let keyObject = null;
  try {
    keyObject = crypto.createPrivateKey(keyPem.trim().replace(/\\n/g, '\n'));
  } catch {
    keyObject = null;
  }
  if (keyObject?.asymmetricKeyType !== 'ed25519') {
    throw new LicenseAuthorityError(
      'AUTHORITY_SIGNING_KEY_INVALID',
      'Authority signing key must be a valid Ed25519 private key.'
    );
  }
  return keyObject;
}

export function createPemEd25519KeyProvider({
  keyPath,
  keyPem,
  kid,
  purpose = LICENSE_LEASE_SIGNING_PURPOSE
} = {}) {
  // Exactly one source: a key file, or the PEM text itself.
  const pemGiven = keyPem !== undefined && keyPem !== null;
  const pathGiven = keyPath !== undefined && keyPath !== null;
  if (pemGiven && pathGiven) {
    throw new LicenseAuthorityError(
      'AUTHORITY_KEY_SOURCE_AMBIGUOUS',
      'Authority key provider takes keyPath or keyPem, not both.'
    );
  }
  if (pemGiven) {
    assertString(keyPem, 'keyPem', Infinity);
  } else {
    assertString(keyPath, 'keyPath');
  }
  assertString(kid, 'kid', 128);
  assertString(purpose, 'purpose', 128);

  // A key from the environment is parsed now, so a malformed secret stops the runtime before any request is served.
  let keyPromise = pemGiven ? Promise.resolve(parseEd25519PrivateKeyPem(keyPem)) : null;

  return Object.freeze({
    async getSigner({ purpose: requestedPurpose } = {}) {
      if (requestedPurpose !== purpose) {
        throw new LicenseAuthorityError(
          'AUTHORITY_KEY_PURPOSE_INVALID',
          'Authority key provider was asked for an unsupported signing purpose.'
        );
      }

      if (!keyPromise) {
        keyPromise = loadEd25519PrivateKey(keyPath);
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
