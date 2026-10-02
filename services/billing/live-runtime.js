import { createConfiguredAuthority } from '../license-authority/runtime.js';
import { createLeaseOrchestrator } from '../license-authority/lease-orchestrator.js';
import { createPostgresBillingIdempotencyStore } from './postgres-idempotency-store.js';
import { createPaymobBillingAdapter } from './paymob-adapter.js';
import { createSafeLiveActivationSummary, loadLiveBillingConfig } from './live-activation-gate.js';

export async function createLiveBillingRuntime({env = process.env} = {}) {
  const config = loadLiveBillingConfig({env});
  const {authority, pool} = await createConfiguredAuthority({
    databaseUrl: config.secretValues.authorityDatabaseUrl,
    keyPath: config.secretValues.authorityKeyFile,
    kid: config.secretValues.authorityKeyId
  });

  const idempotencyStore = createPostgresBillingIdempotencyStore({pool});
  const leaseOrchestrator = createLeaseOrchestrator({authority});

  const paymob = createPaymobBillingAdapter({
    idempotencyStore,
    authority,
    hmacSecrets: [config.secretValues.paymobHmacSecret],
    leaseOrchestrator
  });

  return Object.freeze({
    config: createSafeLiveActivationSummary(config),
    providers: Object.freeze({paymob}),
    authority,
    idempotencyStore,
    leaseOrchestrator,
    pool
  });
}
