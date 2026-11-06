import { createConfiguredAuthority } from "@/server/license-authority/runtime";
import { createOwnerSessionStore } from "@/server/license-authority/owner-session-store";
import { createLiveBillingRuntime } from "@/server/billing/live-runtime";

let cachedRuntime: any = null;

export async function getServerRuntime() {
  if (cachedRuntime) {
    return cachedRuntime;
  }

  const authority = await createConfiguredAuthority();
  const ownerSessionStore = createOwnerSessionStore({ pool: authority.pool });

  // Create fulfillment runtime (may be null if not configured)
  let fulfillmentRuntime = null;
  try {
    fulfillmentRuntime = await createLiveBillingRuntime({
      authority: authority.authority,
      pool: authority.pool,
    });
  } catch (error) {
    console.warn("Fulfillment runtime not available:", error);
  }

  cachedRuntime = {
    authority: authority.authority,
    pool: authority.pool,
    ownerSessionStore,
    fulfillmentRuntime,
  };

  return cachedRuntime;
}
