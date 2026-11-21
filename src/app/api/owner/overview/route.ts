import { NextResponse } from "next/server";
import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

/**
 * GET /api/owner/overview
 *
 * Owner dashboard overview backed by Authority and Fulfillment data.
 * Returns aggregated metrics from limited sample (limit: 100 per store).
 * This is NOT a complete system-wide total — use pagination for exhaustive reports.
 *
 * Requires owner:read scope.
 */
export async function GET() {
  const session = await requireOwnerSession(["owner:read"]);
  if (session instanceof NextResponse) return session;

  try {
    const { authority, fulfillmentStore } = await getServerRuntime();

    // Get license records (limited to 100, sorted descending by updatedAt)
    const licenseRecords = await authority.listLicenses({ limit: 100 });

    // Count licenses by state
    const licensesByState = (licenseRecords as unknown[]).reduce(
      (acc: Record<string, number>, record: unknown) => {
        const r = record as { state?: unknown };
        const state = typeof r.state === "string" ? r.state : "unknown";
        acc[state] = (acc[state] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>,
    );

    // Count licenses by plan
    const licensesByPlan = (licenseRecords as unknown[]).reduce(
      (acc: Record<string, number>, record: unknown) => {
        const r = record as { plan?: unknown };
        const plan = typeof r.plan === "string" ? r.plan : "unknown";
        acc[plan] = (acc[plan] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>,
    );

    // Get fulfillment records (limited to 100)
    const activations = await fulfillmentStore.list({ limit: 100 });

    // Count activations by status
    const activationsByStatus = (activations as unknown[]).reduce(
      (acc: Record<string, number>, record: unknown) => {
        const r = record as { status?: unknown };
        const status = typeof r.status === "string" ? r.status : "unknown";
        acc[status] = (acc[status] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>,
    );

    // Count delivery statuses
    const deliveryStatuses = (activations as unknown[]).reduce(
      (acc: Record<string, number>, record: unknown) => {
        const r = record as { delivery?: { status?: unknown } };
        const deliveryStatus =
          typeof r.delivery?.status === "string" ? r.delivery.status : "no_delivery";
        acc[deliveryStatus] = (acc[deliveryStatus] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>,
    );

    // Note: Revenue metrics cannot be reliably calculated without full fulfillment history
    // The latestPayment field structure is not guaranteed in the limited sample

    return NextResponse.json({
      _limited: {
        licensesSample: Array.isArray(licenseRecords) ? licenseRecords.length : 0,
        activationsSample: Array.isArray(activations) ? activations.length : 0,
        note: "Metrics derived from limited samples (limit: 100 each). Use pagination for exhaustive reports.",
      },
      licenses: {
        total: Array.isArray(licenseRecords) ? licenseRecords.length : 0,
        byState: licensesByState,
        byPlan: licensesByPlan,
      },
      activations: {
        total: Array.isArray(activations) ? activations.length : 0,
        byStatus: activationsByStatus,
        delivery: deliveryStatuses,
      },
      summary: {
        activeLicenses: licensesByState.active || 0,
        cancelledLicenses: licensesByState.cancelled || 0,
        deliveredActivations: activationsByStatus.delivered || 0,
        failedDeliveries: deliveryStatuses.failed || 0,
      },
    });
  } catch (error) {
    console.error("Overview failed:", error);
    const message = error instanceof Error ? error.message : "Failed to load overview";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
