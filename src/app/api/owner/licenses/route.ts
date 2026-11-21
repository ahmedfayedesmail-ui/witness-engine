import { NextResponse } from "next/server";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";
import { assertOwnerViewSafe, licenseView, safeCode } from "@/owner-console";

/**
 * GET /api/owner/licenses
 *
 * List licenses from Authority, ordered by most recent updates.
 * Requires owner:read scope.
 */
export async function GET() {
  try {
    const session = await requireOwnerSession(["owner:read"]);
    if (session instanceof NextResponse) return session;

    const { authority } = await getServerRuntime();
    const licenses = await authority.listLicenses({ limit: 100 });

    const licensesView = licenses.map(licenseView);
    const responseBody = { licenses: licensesView };

    assertOwnerViewSafe(responseBody);

    return NextResponse.json(responseBody);
  } catch (error) {
    console.error("Licenses listing error:", safeCode(error));
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
