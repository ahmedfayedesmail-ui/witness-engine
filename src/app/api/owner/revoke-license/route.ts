import { NextResponse } from "next/server";
import { z } from "zod";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

const revokeLicenseSchema = z.object({
  licenseId: z.string().min(1),
  reason: z.string().min(1),
});

/**
 * POST /api/owner/revoke-license
 *
 * Revoke an existing license.
 * Requires owner:write scope.
 */
export async function POST(req: Request) {
  const session = await requireOwnerSession(["owner:write"]);
  if (session instanceof NextResponse) return session;

  try {
    const body = revokeLicenseSchema.parse(await req.json());
    const { authority } = await getServerRuntime();

    // Revoke the license through Authority
    const record = await authority.revokeLicense({
      licenseId: body.licenseId,
      reason: body.reason,
    });

    return NextResponse.json({
      licenseId: record.licenseId,
      state: record.state,
      updatedAt: record.updatedAt,
    });
  } catch (error: any) {
    console.error("License revocation error:", error);

    if (error.code?.startsWith("LICENSE_")) {
      return NextResponse.json({ error: error.code, message: error.message }, { status: 400 });
    }

    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
