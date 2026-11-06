import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getOwnerSession } from "@/server/owner/session";
import { getServerRuntime } from "@/server/owner/runtime";

const retrySchema = z.object({
  activationId: z.string(),
});

/**
 * POST /api/owner/retry-delivery
 * Retry failed license email delivery
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getOwnerSession(req);
    if (!session || !session.scopes.includes("owner:issue")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = retrySchema.parse(await req.json());
    const runtime = await getServerRuntime();

    if (!runtime.fulfillmentRuntime) {
      return NextResponse.json(
        { error: "Fulfillment runtime not configured" },
        { status: 503 }
      );
    }

    // Attempt delivery
    const result = await runtime.fulfillmentRuntime.deliverLicense({
      activationId: body.activationId,
    });

    return NextResponse.json({
      status: result.delivery.status,
      deliveryId: result.delivery.deliveryId,
      attempts: result.delivery.attempts,
      deliveredAt: result.delivery.deliveredAt || null,
      lastError: result.delivery.lastError || null,
    });
  } catch (error: any) {
    console.error("License delivery retry failed:", error);

    // Return specific error details
    if (error.code === "FULFILLMENT_DELIVERY_IN_FLIGHT") {
      return NextResponse.json(
        {
          error: "Delivery attempt already in progress",
          retryAfterMs: error.details?.retryAfterMs,
        },
        { status: 409 }
      );
    }

    if (error.code === "FULFILLMENT_DELIVERY_CANCELLED") {
      return NextResponse.json(
        { error: "Cannot deliver to cancelled activation" },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "Delivery retry failed" },
      { status: 500 }
    );
  }
}
