import { NextResponse } from "next/server";

import { getServerRuntime } from "../../../../server/owner/runtime";
import { requireOwnerSession } from "../../../../server/owner/session";
import { activationView, assertOwnerViewSafe, safeCode } from "@/owner-console";

/**
 * GET /api/owner/activations
 *
 * Returns the most recent 200 activations from the fulfillment store.
 * Requires owner:read scope.
 */
export async function GET() {
  try {
    const session = await requireOwnerSession(["owner:read"]);
    if (session instanceof NextResponse) return session;

    const { fulfillmentStore } = await getServerRuntime();

    // List fulfillment records with limit
    const allActivations = await fulfillmentStore.list({ limit: 200 });

    // Map through the tested activationView from owner-console
    const activations = (allActivations as unknown[]).map(activationView);

    // Reject any secret-shaped field before it leaves the server
    assertOwnerViewSafe({ activations });

    return NextResponse.json({ activations });
  } catch (error) {
    console.error("Activations listing error:", safeCode(error));
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
