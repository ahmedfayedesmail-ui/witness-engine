import { NextResponse } from "next/server";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

/**
 * GET /api/owner/licenses
 *
 * List all licenses from the Authority.
 * Requires owner:read scope.
 */
export async function GET() {
  const session = await requireOwnerSession(["owner:read"]);
  if (session instanceof NextResponse) return session;

  try {
    const { authority } = await getServerRuntime();

    // List licenses from Authority store
    const licenses = await authority.listLicenses({ limit: 100 });

    return NextResponse.json({
      licenses: licenses.map((record: any) => ({
        licenseId: record.licenseId,
        customerId: record.customerId,
        plan: record.plan,
        repoUrl: record.repoUrl,
        addOnIds: record.addOnIds || [],
        state: record.state,
        generation: record.leaseGeneration,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      })),
    });
  } catch (error: any) {
    console.error("License listing error:", error);
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
