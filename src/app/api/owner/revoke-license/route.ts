import { NextResponse } from "next/server";

/**
 * POST /api/owner/revoke-license
 *
 * AUTHORIZATION ISSUE: The original WITNESS authorization system defines no scope
 * for license revocation. Revocation is a destructive operation that exists in the
 * Authority backend (authority.revokeRecord) but was intentionally NOT exposed
 * through the grant-based owner console.
 *
 * This route is currently UNAVAILABLE until a proper scope is defined and the grant
 * issuance policy (witness-auth grant --scope X) includes it.
 *
 * Recommendation: Define a dedicated `license:revoke` scope with explicit grant
 * issuance policy, separate from `license:issue`, since revocation is a distinct
 * destructive operation that should require explicit authorization.
 */
export async function POST() {
  return NextResponse.json(
    {
      error: "License revocation is not available",
      reason: "No authorization scope defined for this operation",
    },
    { status: 501 }
  );
}
