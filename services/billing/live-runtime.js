import { LicenseAuthorityError } from '../../src/license-authority.js';
import { createConfiguredAuthority } from '../license-authority/runtime.js';
import { createLeaseOrchestrator } from '../license-authority/lease-orchestrator.js';
import { createPostgresBillingIdempotencyStore } from './postgres-idempotency-store.js';
import { createLemonSqueezyBillingAdapter, createLemonSqueezySubscriptionResolver } from './lemon-squeezy-adapter.js';
import { createPostgresLicenseFulfillmentStore } from './postgres-fulfillment-store.js';
import { createLicenseFulfillmentService } from './fulfillment.js';
import { createResendLicenseDeliveryProvider } from './resend-delivery.js';
import { createSafeLiveActivationSummary, loadLiveBillingConfig } from './live-activation-gate.js';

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

export async function createLiveBillingRuntime({env = process.env} = {}) {
  const config = loadLiveBillingConfig({env});
  const {authority, pool} = await createConfiguredAuthority({
    databaseUrl: config.secretValues.authorityDatabaseUrl,
    keyPath: config.secretValues.authorityKeyFile,
    kid: config.secretValues.authorityKeyId
  });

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
