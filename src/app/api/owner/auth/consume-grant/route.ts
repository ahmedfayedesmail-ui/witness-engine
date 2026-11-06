import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getServerRuntime } from "@/server/owner/runtime";
import { verifyOwnerAuthorization } from "@/server/owner/owner-authorization";
import { PRODUCTION_LICENSE_PUBLIC_KEYS } from "@/lib/witness/trust-roots";

const grantSchema = z.object({
  grant: z.string().min(1),
});

/**
 * POST /api/owner/auth/consume-grant
 *
 * Consumes a one-time owner authorization grant and creates a secure session.
 * Implements replay protection via PostgreSQL.
 */
export async function POST(req: NextRequest) {
  try {
    const body = grantSchema.parse(await req.json());
    const { ownerSessionStore } = await getServerRuntime();

    // Parse the grant JSON
    const grantEnvelope = JSON.parse(body.grant);

    // Verify the grant signature and extract claims
    const owner = verifyOwnerAuthorization(grantEnvelope, {
      now: new Date(),
      clockSkewSeconds: 300,
    });

    // Consume grant (replay-protected by PostgreSQL)
    const session = await ownerSessionStore.consumeGrant({
      grantId: owner.grant_id,
      subject: owner.sub,
      scopes: owner.scopes,
      kid: owner.kid,
      nonce: owner.nonce,
      expiresAt: new Date(owner.exp * 1000),
    });

    // Set secure session cookie
    const cookieStore = await cookies();
    cookieStore.set("witness_owner_session", session.sessionId, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: 3600,
      path: "/",
    });

    return NextResponse.json({ ok: true, sessionId: session.sessionId });
  } catch (error: any) {
    console.error("Grant consumption failed:", error);
    return NextResponse.json(
      { error: error.message || "Invalid or expired grant" },
      { status: 401 }
    );
  }
}
