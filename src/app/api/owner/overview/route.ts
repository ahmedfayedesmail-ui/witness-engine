import { NextResponse } from "next/server";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";
import { buildOwnerOverview, assertOwnerViewSafe, safeCode } from "@/owner-console";

/**
 * GET /api/owner/overview
 *
 * Owner dashboard overview backed by Authority and Fulfillment data.
 * Returns the complete owner console view (licenses, activations, audit,
 * health checks, and offers) as a single response.
 *
 * Data is fetched with bounded limits:
 * - licenses: 100
 * - audit: 100
 * - activations: 100
 * - consoleLog: 50
 *
 * This is NOT a complete system-wide total. Individual endpoints
 * (/api/owner/licenses, /api/owner/audit, /api/owner/activations) provide
 * larger bounded lists but are also limited (licenses: 100, activations: 200,
 * audit: 1-500). None provide exhaustive cursor-based pagination.
 *
 * Requires owner:read scope.
 */
export async function GET() {
  try {
    const session = await requireOwnerSession(["owner:read"]);
    if (session instanceof NextResponse) return session;

    const { authority, fulfillmentStore } = await getServerRuntime();

    const view = await buildOwnerOverview({
      authority,
      fulfillmentStore,
      consoleLog: null, // Console log requires dedicated log file; not in Next.js deployment
      owner: {
        subject: session.subject,
        grantId: session.grantId,
        kid: session.kid,
        expiresAt: session.expiresAt,
      },
      env: process.env,
      now: new Date(),
      checkout: null, // Checkout status requires Lemon Squeezy API check; not implemented yet
      delivery: null, // Delivery status requires email provider check; not implemented yet
    });

    // Final safety check before sending (ensures no keys/secrets leak)
    assertOwnerViewSafe(view);

    return NextResponse.json(view);
  } catch (error) {
    console.error("Overview error:", safeCode(error));
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
