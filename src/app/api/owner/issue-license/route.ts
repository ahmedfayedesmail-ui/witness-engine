import { NextResponse } from "next/server";
import { z } from "zod";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

const issueLicenseSchema = z.object({
  customerId: z.string().min(1),
  plan: z.string().min(1),
  repoUrl: z.string().url(),
  addOnIds: z.array(z.string()).optional(),
});

/**
 * POST /api/owner/issue-license
 *
 * Issue a new license for a customer.
 * Requires owner:write scope.
 */
export async function POST(req: Request) {
  const session = await requireOwnerSession(["owner:write"]);
  if (session instanceof NextResponse) return session;

  try {
    const body = issueLicenseSchema.parse(await req.json());
    const { authority } = await getServerRuntime();

    // Issue the license through Authority
    const record = await authority.issueLicense({
      customerId: body.customerId,
      plan: body.plan,
      repoUrl: body.repoUrl,
      addOnIds: body.addOnIds || [],
    });

    return NextResponse.json({
      licenseId: record.licenseId,
      customerId: record.customerId,
      plan: record.plan,
      repoUrl: record.repoUrl,
      addOnIds: record.addOnIds || [],
      state: record.state,
      generation: record.leaseGeneration,
      createdAt: record.createdAt,
    });
  } catch (error: any) {
    console.error("License issuance error:", error);

    if (error.code?.startsWith("LICENSE_")) {
      return NextResponse.json({ error: error.code, message: error.message }, { status: 400 });
    }

    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}
