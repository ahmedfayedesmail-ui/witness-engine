import { createConfiguredAuthority } from "@/server/license-authority/runtime";
import { createOwnerSessionStore } from "@/server/license-authority/owner-session-store";
import { createPostgresLicenseFulfillmentStore } from "@/server/billing/postgres-fulfillment-store";
import { createResendLicenseDeliveryProviderFromEnv } from "@/server/billing/resend-delivery";
import { createLicenseFulfillmentService } from "@/server/billing/fulfillment";
import type { LicenseFulfillmentService } from "@/server/billing/fulfillment";
import type { PostgresFulfillmentStore } from "@/server/billing/postgres-fulfillment-store";
import type { LicenseAuthority } from "@/server/license-authority/core";
import type { OwnerSessionStore } from "@/server/license-authority/owner-session-store";

import type { Pool } from "pg";

/**
 * Typed server runtime — all services initialized from PostgreSQL + env.
 * Route handlers destructure from this object.
 */
export interface ServerRuntime {
  /** LicenseAuthority instance backed by PostgreSQL */
  authority: LicenseAuthority;
  /** pg connection pool – used for direct queries */
  pool: Pool;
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
  const deliveryProvider = createResendLicenseDeliveryProviderFromEnv();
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
