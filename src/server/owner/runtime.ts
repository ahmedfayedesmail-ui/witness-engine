import { createConfiguredAuthority } from "../../../services/license-authority/runtime.js";
import { createOwnerSessionStore } from "../../../services/license-authority/owner-session-store.js";
import { createPostgresLicenseFulfillmentStore } from "../../../services/billing/postgres-fulfillment-store.js";
import { createResendLicenseDeliveryProviderFromEnv } from "../../../services/billing/resend-delivery.js";
import { createLicenseFulfillmentService } from "../../../services/billing/fulfillment.js";

import type { LicenseFulfillmentService } from "../billing/fulfillment";
import type { PostgresFulfillmentStore } from "../billing/postgres-fulfillment-store";
import type { LicenseAuthority } from "../license-authority/core";
import type { OwnerSessionStore } from "../license-authority/owner-session-store";
import type { Pool } from "pg";

/**
 * Typed server runtime — all services initialized from PostgreSQL + env.
 * Route handlers destructure from this object.
 */
type ConfiguredAuthorityRuntime = Awaited<ReturnType<typeof createConfiguredAuthority>>;

export interface ServerRuntime {
  /** LicenseAuthority instance backed by PostgreSQL */
  authority: ConfiguredAuthorityRuntime["authority"];
  /** pg connection pool – used for direct queries */
  pool: ConfiguredAuthorityRuntime["pool"];
  /** Owner session storage backed by PostgreSQL */
  ownerSessionStore: OwnerSessionStore;
  /** Fulfillment record storage backed by PostgreSQL (witness_license_fulfillment) */
  fulfillmentStore: PostgresFulfillmentStore;
  /**
   * Fulfillment service: deliverLicense(), prepareActivation(), etc.
   * deliveryConfigured is false when WITNESS_EMAIL_PROVIDER/WITNESS_RESEND_API_KEY are absent.
   */
  fulfillmentService: LicenseFulfillmentService;
}

let cachedRuntime: ServerRuntime | null = null;

export async function getServerRuntime(): Promise<ServerRuntime> {
  if (cachedRuntime) {
    return cachedRuntime;
  }

  const authority = await createConfiguredAuthority();
  const ownerSessionStore = createOwnerSessionStore({ pool: authority.pool });

  // Initialize fulfillment service with PostgreSQL storage + Resend delivery provider.
  // The postgres fulfillment store satisfies FulfillmentStoreContract (get/put/transaction).
  // The Resend provider satisfies LicenseDeliveryProvider (send), or null when unconfigured.
  // authority.authority is a LicenseAuthority with createLicense/getLicense/applyEvent/etc.
  const fulfillmentStore = createPostgresLicenseFulfillmentStore({ pool: authority.pool });

  // Gracefully handle unsupported email provider configuration:
  // createResendLicenseDeliveryProviderFromEnv() returns null when WITNESS_EMAIL_PROVIDER is unset,
  // but throws RESEND_PROVIDER_UNSUPPORTED when set to an unsupported value (e.g., "sendgrid").
  // Catch only the expected configuration error - other errors (invalid API key, malformed config) propagate.
  let deliveryProvider: ReturnType<typeof createResendLicenseDeliveryProviderFromEnv> = null;
  try {
    deliveryProvider = createResendLicenseDeliveryProviderFromEnv();
  } catch (error) {
    // Only catch unsupported provider configuration - let validation failures propagate
    if (error && typeof error === 'object' && 'code' in error && error.code === 'RESEND_PROVIDER_UNSUPPORTED') {
      console.warn('Email delivery provider not supported - delivery operations disabled');
    } else {
      // Re-throw unexpected errors (invalid API key, bad email format, etc.)
      throw error;
    }
  }

  const fulfillmentService = createLicenseFulfillmentService({
    authority: authority.authority,
    store: fulfillmentStore,
    deliveryProvider: deliveryProvider,
  });

  cachedRuntime = {
    authority: authority.authority,
    pool: authority.pool,
    ownerSessionStore,
    fulfillmentStore,
    fulfillmentService,
  };

  return cachedRuntime;
}
