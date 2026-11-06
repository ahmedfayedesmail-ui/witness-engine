import { NextRequest, NextResponse } from "next/server";
import { getOwnerSession } from "@/server/owner/session";
import { getServerRuntime } from "@/server/owner/runtime";

/**
 * GET /api/owner/overview
 * Real owner overview backed by Authority and Fulfillment data
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getOwnerSession(req);
    if (!session || !session.scopes.includes("owner:read")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const runtime = await getServerRuntime();
    const { authority, fulfillmentRuntime } = runtime;

    // Get all license records from Authority
    const licenseRecords = await authority.getAllRecords();

    // Count by state
    const licensesByState = licenseRecords.reduce(
      (acc, record) => {
        const state = record.state || "unknown";
        acc[state] = (acc[state] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    // Get all activations from Fulfillment
    const activations = fulfillmentRuntime
      ? await fulfillmentRuntime.store.getMany({})
      : [];

    // Count activations by status
    const activationsByStatus = activations.reduce(
      (acc, activation) => {
        const status = activation.status || "unknown";
        acc[status] = (acc[status] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    // Count delivery statuses
    const deliveryStatuses = activations.reduce(
      (acc, activation) => {
        const deliveryStatus = activation.delivery?.status || "no_delivery";
        acc[deliveryStatus] = (acc[deliveryStatus] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    // Calculate revenue metrics (only from fulfilled activations with payments)
    const revenueMetrics = activations
      .filter((a) => a.status === "fulfilled" || a.status === "delivered")
      .reduce(
        (acc, activation) => {
          const payment = activation.latestPayment;
          if (payment && typeof payment.subtotalUsd === "number") {
            acc.totalRevenue += payment.subtotalUsd;
            acc.paidActivations += 1;
          }
          return acc;
        },
        { totalRevenue: 0, paidActivations: 0 }
      );

    // Group licenses by plan
    const licensesByPlan = licenseRecords.reduce(
      (acc, record) => {
        const plan = record.plan || "unknown";
        acc[plan] = (acc[plan] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    return NextResponse.json({
      licenses: {
        total: licenseRecords.length,
        byState: licensesByState,
        byPlan: licensesByPlan,
      },
      activations: {
        total: activations.length,
        byStatus: activationsByStatus,
        delivery: deliveryStatuses,
      },
      revenue: {
        totalUsd: revenueMetrics.totalRevenue,
        paidActivations: revenueMetrics.paidActivations,
        currency: "USD",
      },
      summary: {
        activeLicenses: licensesByState.active || 0,
        cancelledLicenses: licensesByState.cancelled || 0,
        deliveredActivations: activationsByStatus.delivered || 0,
        pendingDeliveries: deliveryStatuses.sending || 0,
        failedDeliveries: deliveryStatuses.failed || 0,
      },
    });
  } catch (error: any) {
    console.error("Overview failed:", error);
    return NextResponse.json(
      { error: error.message || "Failed to load overview" },
      { status: 500 }
    );
  }
}
