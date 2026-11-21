import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getServerRuntime } from "@/server/owner/runtime";
import { verifyOwnerAuthorization } from "@/lib/witness/owner-authorization.js";
import { PRODUCTION_LICENSE_PUBLIC_KEYS } from "@/lib/witness/trust-roots";

const grantSchema = z.object({
  grant: z.string().min(1),
});

/**
 * POST /api/owner/auth/consume-grant
 *
 * Consumes a one-time owner authorization grant and creates a secure session.
 *
 * Atomically checks for replay and inserts session + consumption record using
 * the PostgreSQL owner session store. expiresAt (15-minute TTL) is set by the
 * store internally — it is not accepted as a parameter.
 *
 * On replay: returns 409 with GRANT_ALREADY_CONSUMED.
 * On invalid/expired grant signature: returns 401.
 */
export async function POST(req: NextRequest) {
  try {
    const body = grantSchema.parse(await req.json());
    const { ownerSessionStore } = await getServerRuntime();

    // Parse the grant JSON
    const grantEnvelope = JSON.parse(body.grant);

    // Verify the grant signature and extract claims
    const owner = verifyOwnerAuthorization(grantEnvelope, {
      publicKeys: PRODUCTION_LICENSE_PUBLIC_KEYS,
      now: new Date(),
      clockSkewSeconds: 300,
    });

    // Retrieve IP / user agent from request headers for audit trail
    const ipAddress = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    const userAgent = req.headers.get("user-agent") ?? null;

    // Atomically consume grant and create session.
    // The store computes expiresAt internally (15-minute TTL) — do not pass it.
    const result = await ownerSessionStore.consumeGrant({
      grantId: owner.grantId,
      subject: owner.subject,
      scopes: owner.scopes,
      kid: owner.kid,
      nonce: owner.nonce,
      ipAddress,
      userAgent,
    });

    if (!result.consumed) {
      return NextResponse.json(
        { error: "GRANT_ALREADY_CONSUMED", reason: result.reason },
        { status: 409 }
      );
    }

    // Set secure session cookie. maxAge in seconds matches the store's 15-minute TTL.
    const cookieStore = await cookies();
    cookieStore.set({
      name: "witness_owner_session",
      value: result.sessionId!,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: 900, // 15 minutes, matching the store's hardcoded TTL
      path: "/",
    });

    return NextResponse.json({ ok: true, sessionId: result.sessionId });
  } catch (error) {
    console.error("Grant consumption failed:", error);

    if (error instanceof Error && "code" in error) {
      const code = (error as { code?: string }).code;
      const status = code?.startsWith("OWNER_AUTH") ? 401 : 500;
      return NextResponse.json(
        { error: code || "GRANT_INVALID", message: error.message },
        { status },
      );
    }

    return NextResponse.json(
      { error: "GRANT_INVALID", message: "Grant consumption failed" },
      { status: 500 },
    );
  }
}
