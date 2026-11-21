import { NextRequest, NextResponse } from "next/server";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";
import { assertOwnerViewSafe, auditView, safeCode } from "@/owner-console";

/**
 * GET /api/owner/audit
 *
 * Returns audit trail from the Authority store.
 * Fetches the most recent N entries globally, then optionally filters by licenseId.
 * In-memory filtering means earlier history for a specific license may not appear
 * if those entries fall outside the fetched window.
 *
 * Requires owner:read scope.
 */
export async function GET(req: NextRequest) {
  try {
    const session = await requireOwnerSession(["owner:read"]);
    if (session instanceof NextResponse) return session;

    const { authority } = await getServerRuntime();
    const { searchParams } = new URL(req.url);
    const licenseIdParam = searchParams.get("licenseId");
    const licenseId = licenseIdParam === null ? undefined : licenseIdParam;

    // Validate licenseId if supplied
    if (licenseId !== undefined) {
      if (licenseId.trim().length === 0) {
        return NextResponse.json({ error: "INVALID_LICENSE_ID" }, { status: 400 });
      }
      if (licenseId.length > 256) {
        return NextResponse.json({ error: "INVALID_LICENSE_ID" }, { status: 400 });
      }
    }

    const limitParam = searchParams.get("limit");
    const limit = limitParam
      ? Math.min(Math.max(1, parseInt(limitParam, 10)), 500)
      : 100;

    const entries = await authority.listAudit({ limit });

    // Filter by licenseId if requested (in-memory, after fetch)
    const filtered = licenseId
      ? (entries as unknown[]).filter((entry: unknown) => {
          const e = entry as { licenseId?: unknown };
          return e.licenseId === licenseId;
        })
      : entries;

    const auditEntries = (filtered as unknown[]).map(auditView);

    const responseBody = {
      audit: auditEntries,
      _meta: {
        limit,
        filteredByLicenseId: licenseId ?? null,
        note: licenseId
          ? `In-memory filter applied after fetching the most recent ${limit} entries. Earlier history for this license may not appear.`
          : null,
      },
    };

    assertOwnerViewSafe(responseBody);

    return NextResponse.json(responseBody);
  } catch (error) {
    console.error("Audit listing error:", safeCode(error));
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
