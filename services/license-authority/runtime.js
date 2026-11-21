import { LicenseAuthority } from './core.js';
import { createPostgresAuthorityStore } from './postgres-store.js';
import { createPemEd25519KeyProvider } from './pem-key-provider.js';

function configured(value) {
  return typeof value === 'string' && value.trim() !== '';
}

// The signing key comes from exactly one place: WITNESS_AUTHORITY_KEY_PEM (preferred name), a secret environment variable
// holding the PEM text (Vercel, which has no private filesystem), or WITNESS_AUTHORITY_KEY_FILE, a file only the runtime
// can read. WITNESS_AUTHORITY_PRIVATE_KEY is accepted as a backward-compatible alias for WITNESS_AUTHORITY_KEY_PEM.
export async function createConfiguredAuthority({
  databaseUrl = process.env.WITNESS_AUTHORITY_DATABASE_URL,
  keyPath = process.env.WITNESS_AUTHORITY_KEY_FILE,
  keyPem = process.env.WITNESS_AUTHORITY_KEY_PEM || process.env.WITNESS_AUTHORITY_PRIVATE_KEY,
  kid = process.env.WITNESS_AUTHORITY_KEY_ID
} = {}) {
  if (process.env.WITNESS_UNLICENSED_DEV === '1') throw new Error('The production Authority runtime cannot start while WITNESS_UNLICENSED_DEV=1 is set.');
  if (!databaseUrl) throw new Error('WITNESS_AUTHORITY_DATABASE_URL is required for the production Authority runtime.');
  if (configured(keyPem) && configured(keyPath)) throw new Error('Set WITNESS_AUTHORITY_KEY_PEM or WITNESS_AUTHORITY_KEY_FILE for the production Authority runtime, not both.');
  if (!configured(keyPem) && !configured(keyPath)) throw new Error('WITNESS_AUTHORITY_KEY_PEM or WITNESS_AUTHORITY_KEY_FILE is required for the production Authority runtime.');
  if (!kid) throw new Error('WITNESS_AUTHORITY_KEY_ID is required for the production Authority runtime.');

  // Built before the database driver loads: a malformed key stops the runtime here, with no database connection.
  const keyProvider = createPemEd25519KeyProvider(configured(keyPem) ? {keyPem, kid} : {keyPath, kid});

  let pg;
  try {
    pg = await import('pg');
  } catch {
    throw new Error('The Authority runtime could not load the pg package, which package.json declares. Install the dependencies where the runtime is deployed.');
  }

  const pool = new pg.Pool({connectionString: databaseUrl, max: 10});
  const store = createPostgresAuthorityStore({pool});
  return Object.freeze({
    authority: new LicenseAuthority({store, keyProvider}),
    pool
  });
}
