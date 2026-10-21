import { createConfiguredAuthority } from '../license-authority/runtime.js';
import { createLeaseOrchestrator } from '../license-authority/lease-orchestrator.js';
import { createPostgresBillingIdempotencyStore } from './postgres-idempotency-store.js';
import { createLemonSqueezyBillingAdapter, createLemonSqueezySubscriptionResolver } from './lemon-squeezy-adapter.js';
import { createPostgresLicenseFulfillmentStore } from './postgres-fulfillment-store.js';
import { createLicenseFulfillmentService } from './fulfillment.js';
import { createResendLicenseDeliveryProvider } from './resend-delivery.js';
import { createSafeLiveActivationSummary, loadLiveBillingConfig } from './live-activation-gate.js';
import { assertLivePersistenceSchema, assertPrivatePersistenceAccess } from '../license-authority/schema-contract.js';

export function resolveLiveLemonVariant({env, plan, addOnIds = []} = {}) {
  if (plan === 'pro') return String(env.WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID);
  if (plan === 'enterprise-shield') {
    if (addOnIds.includes('protection-engine')) {
      return String(env.WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID);
    }
    return String(env.WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID);
  }
  throw new Error('Unsupported paid WITNESS plan: ' + String(plan));
}

export async function createLiveBillingRuntime({env = process.env} = {}) {
  const config = loadLiveBillingConfig({env});
  const {authority, pool} = await createConfiguredAuthority({
    databaseUrl: config.secretValues.authorityDatabaseUrl,
    keyPath: config.secretValues.authorityKeyFile,
    kid: config.secretValues.authorityKeyId
  });

  // Live billing shares the private Authority PostgreSQL database. Fail closed
  // before constructing billing stores if the schema or Data API lockdown is incomplete.
  try {
    await assertLivePersistenceSchema(pool);
    await assertPrivatePersistenceAccess(pool);
  } catch (error) {
    await pool.end().catch(() => {});
    throw error;
  }

  const idempotencyStore = createPostgresBillingIdempotencyStore({pool});
  const fulfillmentStore = createPostgresLicenseFulfillmentStore({pool});
  const deliveryProvider = config.secretValues.emailProvider === 'resend'
    ? createResendLicenseDeliveryProvider({
        apiKey: config.secretValues.resendApiKey,
        from: config.secretValues.licenseEmailFrom
      })
    : null;
  const fulfillmentService = createLicenseFulfillmentService({

    authority,
    store: fulfillmentStore,
    deliveryProvider,
    variantResolver: async ({provider, plan, addOnIds = []}) => {
      if (provider !== 'lemon-squeezy') {
        throw new Error('Unsupported fulfillment provider: ' + String(provider));
      }
      return resolveLiveLemonVariant({env, plan, addOnIds});
    }
  });
  const leaseOrchestrator = createLeaseOrchestrator({authority});
  const subscriptionResolver = createLemonSqueezySubscriptionResolver({
    apiKey: config.secretValues.lemonSqueezyApiKey
  });

  const lemonSqueezy = createLemonSqueezyBillingAdapter({
    idempotencyStore,
    authority,
    signingSecrets: [config.secretValues.lemonSqueezyWebhookSecret],
    leaseOrchestrator,
    fulfillmentService,
    subscriptionResolver,
    env
  });

  return Object.freeze({
    config: createSafeLiveActivationSummary(config),
    providers: Object.freeze({lemonSqueezy}),
    authority,
    idempotencyStore,
    fulfillmentStore,
    fulfillmentService,
    deliveryProvider,
    leaseOrchestrator,
    subscriptionResolver,
    pool
  });
}
