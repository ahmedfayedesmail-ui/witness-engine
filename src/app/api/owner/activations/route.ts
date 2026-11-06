import { NextResponse } from "next/server";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

/**
 * GET /api/owner/activations
 *
 * List all activation records from fulfillment store.
 * Requires owner:read scope.
 */
export async function GET() {
  const session = await requireOwnerSession(["owner:read"]);
  if (session instanceof NextResponse) return session;

  try {
    const { fulfillmentStore } = await getServerRuntime();

    // Get all activations (fulfillment store returns Map)
    const allActivations = await fulfillmentStore.getMany({
      activationIds: [], // Empty array = all activations
    });

    const activations = Array.from(allActivations.values()).map((record: any) => ({
      activationId: record.activationId,
      licenseId: record.licenseId,
      customerId: record.customerId,
      plan: record.plan,
      repoUrl: record.repoUrl,
      addOnIds: record.addOnIds || [],
      status: record.status,
      payments: record.paymentHistory?.length || 0,
      latestPayment: record.latestPayment
        ? {
            provider: record.latestPayment.provider,
            eventId: record.latestPayment.eventId,
            billingReason: record.latestPayment.billingReason,
            status: record.latestPayment.status,
            currency: record.latestPayment.currency,
            amountMinor: record.latestPayment.amountMinor,
            subscriptionId: record.latestPayment.subscriptionId,
            entitlementExpiresAt: record.latestPayment.entitlementExpiresAt,
          }
        : null,
      licenseIssued: Boolean(record.license),
      cancellationReason: record.cancellation?.reason || null,
      refunds: record.refunds || null,
      renewalBlocked: record.renewal?.blocked === true,
      providerAccount: record.providerAccount || null,
      delivery: record.delivery
        ? {
            status: record.delivery.status,
            attempts: record.delivery.attempts || 0,
            deliveredAt: record.delivery.deliveredAt || null,
            lastError: record.delivery.lastError || null,
          }
        : null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }));

    return NextResponse.json({ activations });
  } catch (error: any) {
    console.error("Activations listing error:", error);
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
