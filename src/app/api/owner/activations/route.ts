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

    // List fulfillment records with limit
    const allActivations = await fulfillmentStore.list({ limit: 200 });

    // Type assertion: fulfillment store returns unknown shape, map to API response
    const activations = (allActivations as unknown[]).map((record: unknown) => {
      // Safe unknown handling with type guard
      if (typeof record !== "object" || record === null) {
        throw new Error("Invalid fulfillment record shape");
      }

      const r = record as {
        activationId?: unknown;
        licenseId?: unknown;
        customerId?: unknown;
        plan?: unknown;
        repoUrl?: unknown;
        addOnIds?: unknown;
        status?: unknown;
        paymentHistory?: unknown[];
        latestPayment?: {
          provider?: unknown;
          eventId?: unknown;
          billingReason?: unknown;
          status?: unknown;
          currency?: unknown;
          amountMinor?: unknown;
          subscriptionId?: unknown;
          entitlementExpiresAt?: unknown;
        };
        license?: unknown;
        cancellation?: { reason?: unknown };
        refunds?: unknown;
        renewal?: { blocked?: unknown };
        providerAccount?: unknown;
        delivery?: {
          status?: unknown;
          attempts?: unknown;
          deliveredAt?: unknown;
          lastError?: unknown;
        };
        createdAt?: unknown;
        updatedAt?: unknown;
      };

      return {
        activationId: r.activationId,
        licenseId: r.licenseId,
        customerId: r.customerId,
        plan: r.plan,
        repoUrl: r.repoUrl,
        addOnIds: r.addOnIds || [],
        status: r.status,
        payments: Array.isArray(r.paymentHistory) ? r.paymentHistory.length : 0,
        latestPayment: r.latestPayment
          ? {
              provider: r.latestPayment.provider,
              eventId: r.latestPayment.eventId,
              billingReason: r.latestPayment.billingReason,
              status: r.latestPayment.status,
              currency: r.latestPayment.currency,
              amountMinor: r.latestPayment.amountMinor,
              subscriptionId: r.latestPayment.subscriptionId,
              entitlementExpiresAt: r.latestPayment.entitlementExpiresAt,
            }
          : null,
        licenseIssued: Boolean(r.license),
        cancellationReason: r.cancellation?.reason || null,
        refunds: r.refunds || null,
        renewalBlocked: r.renewal?.blocked === true,
        providerAccount: r.providerAccount || null,
        delivery: r.delivery
          ? {
              status: r.delivery.status,
              attempts: r.delivery.attempts || 0,
              deliveredAt: r.delivery.deliveredAt || null,
              lastError: r.delivery.lastError || null,
            }
          : null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      };
    });

    return NextResponse.json({ activations });
  } catch (error) {
    console.error("Activations listing error:", error);
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
