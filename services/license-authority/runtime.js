import { LicenseAuthority } from './core.js';
import { createPostgresAuthorityStore } from './postgres-store.js';
import { createPemEd25519KeyProvider } from './pem-key-provider.js';

export async function createConfiguredAuthority({
  databaseUrl = process.env.WITNESS_AUTHORITY_DATABASE_URL,
  keyPath = process.env.WITNESS_AUTHORITY_KEY_FILE,
  kid = process.env.WITNESS_AUTHORITY_KEY_ID
} = {}) {
  if (process.env.WITNESS_UNLICENSED_DEV === '1') throw new Error('The production Authority runtime cannot start while WITNESS_UNLICENSED_DEV=1 is set.');
  if (!databaseUrl) throw new Error('WITNESS_AUTHORITY_DATABASE_URL is required for the production Authority runtime.');
  if (!keyPath) throw new Error('WITNESS_AUTHORITY_KEY_FILE is required for the production Authority runtime.');
  if (!kid) throw new Error('WITNESS_AUTHORITY_KEY_ID is required for the production Authority runtime.');

  let pg;
  try {
    pg = await import('pg');
  } catch {
    throw new Error('The Authority runtime requires the pg package in the deployment environment. WITNESS does not bundle a database driver.');
  }

  const pool = new pg.Pool({connectionString: databaseUrl, max: 10});
  const store = createPostgresAuthorityStore({pool});
  const keyProvider = createPemEd25519KeyProvider({keyPath, kid});
  return Object.freeze({
    authority: new LicenseAuthority({store, keyProvider}),
    pool
  });
}
