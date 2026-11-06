import { NextResponse } from "next/server";
import { z } from "zod";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

const checkoutSchema = z.object({
  customerId: z.string().min(1),
  plan: z.string().min(1),
  repoUrl: z.string().url(),
});

/**
 * POST /api/owner/checkout
 *
 * Create Lemon Squeezy checkout for a repository.
 * Requires owner:write scope.
 */
export async function POST(req: Request) {
  const session = await requireOwnerSession(["owner:write"]);
  if (session instanceof NextResponse) return session;

  try {
    const body = checkoutSchema.parse(await req.json());
    const { fulfillmentRuntime } = await getServerRuntime();

    if (!fulfillmentRuntime) {
      return NextResponse.json(
        { error: "Fulfillment not configured" },
        { status: 503 }
      );
    }

    // Create checkout
    const checkout = await fulfillmentRuntime.createCheckout({
      customerId: body.customerId,
      plan: body.plan,
      repoUrl: body.repoUrl,
    });

    return NextResponse.json(checkout);
  } catch (error: any) {
    console.error("Checkout creation failed:", error);
    return NextResponse.json(
      { error: error.message || "Failed to create checkout" },
      { status: 500 }
    );
  }
}
