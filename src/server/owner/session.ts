import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { getServerRuntime } from "./runtime";

export type OwnerSession = {
  sessionId: string;
  grantId: string;
  subject: string;
  scopes: string[];
  kid: string;
  nonce: string;
  createdAt: string;
  expiresAt: string;
  lastActivityAt: string;
};

/**
 * Verify the owner session from the HttpOnly cookie.
 * Returns the session or null if invalid/expired.
 */
export async function getOwnerSession(): Promise<OwnerSession | null> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get("witness_owner_session");

  if (!sessionCookie) return null;

  const { ownerSessionStore } = await getServerRuntime();
  const session = await ownerSessionStore.getSession({ sessionId: sessionCookie.value });

  if (!session) return null;

  // Update last activity timestamp
  await ownerSessionStore.updateSessionActivity({ sessionId: sessionCookie.value });

  return session;
}

/**
 * Require a valid owner session with specific scopes.
 * Returns the session or sends an unauthorized response.
 */
export async function requireOwnerSession(
  requiredScopes: string[] = [],
): Promise<OwnerSession | NextResponse> {
  const session = await getOwnerSession();

  if (!session) {
    return NextResponse.json({ error: "OWNER_AUTH_REQUIRED" }, { status: 401 });
  }

  // Check required scopes
  const sessionScopes = session.scopes || [];
  const missingScopes = requiredScopes.filter((scope) => !sessionScopes.includes(scope));

  if (missingScopes.length > 0) {
    return NextResponse.json(
      { error: "OWNER_AUTH_INSUFFICIENT_SCOPE", missingScopes },
      { status: 403 },
    );
  }

  return session;
}
