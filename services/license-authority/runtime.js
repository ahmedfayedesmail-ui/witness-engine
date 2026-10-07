import { LicenseAuthority } from './core.js';
import { createPostgresAuthorityStore } from './postgres-store.js';
import { createPemEd25519KeyProvider } from './pem-key-provider.js';

export async function createConfiguredAuthority({
  databaseUrl = process.env.WITNESS_AUTHORITY_DATABASE_URL,
  keyPath = process.env.WITNESS_AUTHORITY_KEY_FILE,
  keyPem = process.env.WITNESS_AUTHORITY_PRIVATE_KEY,
  kid = process.env.WITNESS_AUTHORITY_KEY_ID
} = {}) {
  if (!databaseUrl) throw new Error('WITNESS_AUTHORITY_DATABASE_URL is required for the production Authority runtime.');
  if (!keyPath && !keyPem) throw new Error('WITNESS_AUTHORITY_KEY_FILE or WITNESS_AUTHORITY_PRIVATE_KEY is required for the production Authority runtime.');
  if (!kid) throw new Error('WITNESS_AUTHORITY_KEY_ID is required for the production Authority runtime.');

  let pg;
  try {
    pg = await import('pg');
  } catch {
    throw new Error('The Authority runtime requires the pg package in the deployment environment. WITNESS does not bundle a database driver.');
  }

  const pool = new pg.Pool({connectionString: databaseUrl, max: 10});
  const store = createPostgresAuthorityStore({pool});
  const keyProvider = createPemEd25519KeyProvider({keyPath, keyPem, kid});
  return Object.freeze({
    authority: new LicenseAuthority({store, keyProvider}),
    pool
  });
}
