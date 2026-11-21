import { NextRequest, NextResponse } from "next/server";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

/**
 * GET /api/owner/audit
 *
 * Get audit trail from the Authority store.
 * Returns the most recent N entries across ALL licenses.
 * The PostgreSQL backend has no per-licenseId filter in the SQL — it fetches
 * the most recent rows globally then returns them ascending. In-memory filtering
 * by licenseId is applied AFTER retrieval; incomplete history is possible when
 * the requested licenseId's events fall outside the fetched window.
 *
 * Requires owner:read scope.
 */
export async function GET(req: NextRequest) {
  const session = await requireOwnerSession(["owner:read"]);
  if (session instanceof NextResponse) return session;

  try {
    const { authority } = await getServerRuntime();
    const { searchParams } = new URL(req.url);
    const licenseId = searchParams.get("licenseId") || undefined;
    const limitParam = searchParams.get("limit");
    const limit = limitParam ? Math.min(Math.max(1, parseInt(limitParam, 10)), 500) : 100;

    // listAudit returns the last N entries globally (no per-licenseId SQL filter).
    const entries = await authority.listAudit({ limit });

    // If licenseId is requested, filter in memory — note this is not exhaustive
    // when the entry was not in the fetched window.
    const filtered = licenseId
      ? (entries as unknown[]).filter((entry: unknown) => {
          const e = entry as { licenseId?: unknown };
          return e.licenseId === licenseId;
        })
      : entries;

    const audit = (filtered as unknown[]).map((entry: unknown) => {
      const e = entry as {
        licenseId?: unknown;
        event?: unknown;
        previousState?: unknown;
        state?: unknown;
        changedAt?: unknown;
        metadata?: unknown;
      };
      return {
        licenseId: e.licenseId,
        event: e.event,
        previousState: e.previousState ?? null,
        state: e.state,
        changedAt: e.changedAt,
        metadata: e.metadata || {},
      };
    });

    return NextResponse.json({
      audit,
      _meta: {
        limit,
        filteredByLicenseId: licenseId ?? null,
        note: licenseId
          ? "In-memory filter applied after fetching the most recent " + limit + " entries. Earlier history for this license may not appear."
          : null,
      },
    });
  } catch (error) {
    console.error("Audit listing error:", error);
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
