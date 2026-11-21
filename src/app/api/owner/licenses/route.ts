import { NextResponse } from "next/server";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

/**
 * GET /api/owner/licenses
 *
 * List all licenses from Authority.
 * Requires owner:read scope.
 */
export async function GET() {
  const session = await requireOwnerSession(["owner:read"]);
  if (session instanceof NextResponse) return session;

  try {
    const { authority } = await getServerRuntime();
    const licenses = await authority.listLicenses();

    return NextResponse.json({
      licenses: (licenses as unknown[]).map((record: unknown) => {
        const r = record as {
          licenseId?: unknown;
          customerId?: unknown;
          plan?: unknown;
          repositoryUrl?: unknown;
          issuedAt?: unknown;
          expiresAt?: unknown;
          status?: unknown;
        };
        return {
          licenseId: r.licenseId,
          customerId: r.customerId,
          plan: r.plan,
          repositoryUrl: r.repositoryUrl,
          issuedAt: r.issuedAt,
          expiresAt: r.expiresAt,
          status: r.status,
        };
      }),
    });
  } catch (error) {
    console.error("Licenses listing error:", error);
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
