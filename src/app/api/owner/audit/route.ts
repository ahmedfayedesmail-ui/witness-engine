import { NextRequest, NextResponse } from "next/server";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

/**
 * GET /api/owner/audit?licenseId=...
 *
 * Get audit trail for a license or all licenses.
 * Requires owner:read scope.
 */
export async function GET(req: NextRequest) {
  const session = await requireOwnerSession(["owner:read"]);
  if (session instanceof NextResponse) return session;

  try {
    const { authority } = await getServerRuntime();
    const { searchParams } = new URL(req.url);
    const licenseId = searchParams.get("licenseId") || undefined;

    // List audit entries from Authority
    const entries = await authority.listAudit({ licenseId, limit: 100 });

    const audit = entries.map((entry: any) => ({
      licenseId: entry.licenseId,
      event: entry.event,
      previousState: entry.previousState,
      state: entry.state,
      changedAt: entry.changedAt,
      metadata: entry.metadata || {},
    }));

    return NextResponse.json({ audit });
  } catch (error: any) {
    console.error("Audit listing error:", error);
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
