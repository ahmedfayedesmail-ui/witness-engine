import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';
import { createConfiguredAuthority } from '@/server/license-authority/runtime.js';
import { createLeaseOrchestrator } from '@/server/license-authority/lease-orchestrator.js';
import { createPostgresBillingIdempotencyStore } from '@/server/billing/postgres-idempotency-store.js';
import { createLemonSqueezyBillingAdapter, createLemonSqueezySubscriptionResolver } from '@/server/billing/lemon-squeezy-adapter.js';
import { createPostgresLicenseFulfillmentStore } from '@/server/billing/postgres-fulfillment-store.js';
import { createLicenseFulfillmentService } from '@/server/billing/fulfillment.js';
import { createResendLicenseDeliveryProvider } from '@/server/billing/resend-delivery.js';
import { createSafeLiveActivationSummary, loadLiveBillingConfig } from '@/server/billing/live-activation-gate.js';

// A variant that is not configured is refused here rather than compared as the text "undefined".
function configuredVariant(env, name) {
  const value = env?.[name];
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new LicenseAuthorityError('LIVE_VARIANT_NOT_CONFIGURED', name + ' is not configured, so this purchase cannot be fulfilled.', {name});
  }
  return value;
}

export function resolveLiveLemonVariant({env, plan, addOnIds = []} = {}) {
  if (plan === 'pro') return configuredVariant(env, 'WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID');
  if (plan === 'enterprise-shield') {
    if (addOnIds.includes('protection-engine')) {
      return configuredVariant(env, 'WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID');
    }
    return configuredVariant(env, 'WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID');
  }
  throw new Error('Unsupported paid WITNESS plan: ' + String(plan));
}

// createAuthority and fetchImpl are seams for tests; a deployment uses the configured Authority and the global fetch.
export async function createLiveBillingRuntime({env = process.env, createAuthority = createConfiguredAuthority, fetchImpl = globalThis.fetch} = {}) {
  // The webhook also serves a test-mode rehearsal (docs/live-billing-activation.md, Rehearsal).
  const config = loadLiveBillingConfig({env, allowRehearsal: true});
  const testMode = config.testMode === true;
  const {authority, pool} = await createAuthority({
    databaseUrl: config.secretValues.authorityDatabaseUrl,
    keyPath: config.secretValues.authorityKeyFile,
    keyPem: config.secretValues.authorityKeyPem,
    kid: config.secretValues.authorityKeyId
  });

  const idempotencyStore = createPostgresBillingIdempotencyStore({pool});
  const fulfillmentStore = createPostgresLicenseFulfillmentStore({pool});
  const deliveryProvider = config.secretValues.emailProvider === 'resend'
    ? createResendLicenseDeliveryProvider({
        apiKey: config.secretValues.resendApiKey,
        from: config.secretValues.licenseEmailFrom,
        fetchImpl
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
    apiKey: config.secretValues.lemonSqueezyApiKey,
    fetchImpl,
    testMode
  });

  const lemonSqueezy = createLemonSqueezyBillingAdapter({
    idempotencyStore,
    authority,
    signingSecrets: [config.secretValues.lemonSqueezyWebhookSecret],
    leaseOrchestrator,
    fulfillmentService,
    subscriptionResolver,
    env,
    testMode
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
