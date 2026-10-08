import { createConfiguredAuthority } from '../license-authority/runtime.js';
import { assertAuthorityDatabasePosture } from '../license-authority/db-posture.js';
import { loadPrivateCheckoutConfig } from './private-checkout-config.js';
import { createPostgresPrivateCheckoutStateStore, assertPrivateCheckoutPersistenceSchema } from './postgres-private-checkout-state-store.js';

export async function createPrivateCheckoutRuntime({env = process.env} = {}) {
  const config = await loadPrivateCheckoutConfig({env});
  const {authority, pool} = await createConfiguredAuthority({
    databaseUrl: config.authority.databaseUrl,
    keyPath: config.authority.keyFile,
    keyPem: config.authority.keyPem,
    kid: config.authority.keyId
  });

  try {
    await assertPrivateCheckoutPersistenceSchema(pool);
    await assertAuthorityDatabasePosture(pool, {
      expectedRole: config.authority.expectedDbRole
    });
  } catch (error) {
    await pool.end().catch(() => {});
    throw error;
  }

  const store = createPostgresPrivateCheckoutStateStore({pool});
  return Object.freeze({config, authority, store, pool});
}
