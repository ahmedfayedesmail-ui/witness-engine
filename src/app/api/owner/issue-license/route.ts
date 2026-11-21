import crypto from "node:crypto";

import { NextResponse } from "next/server";
import { z } from "zod";

import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

/**
 * POST /api/owner/issue-license
 *
 * Manually issue a license for a customer, bypassing checkout.
 *
 * Requires BOTH `license:issue` AND `manual-override` scopes — issuance is
 * distinct from the read paths and from checkout link creation.
 *
 * Workflow (single atomic Authority transaction):
 *   1. createLicense     — writes the `pending` record + `created` audit entry
 *   2. activate event    — moves it to `active` + records the transition audit
 *   3. issueLicense      — signs the license artifact + records `license.issued`
 *
 * `expiresAt` is required by the Authority: deterministic issuance never invents
 * an open-ended term. A perpetual license requires the separate
 * `perpetual-license` scope, which this route does not grant.
 */

const issueLicenseSchema = z.object({
  customerId: z.string().min(1).max(256),
  plan: z.string().min(1).max(128),
  repoUrl: z.string().url(),
  addOnIds: z.array(z.string()).optional(),
  /**
   * ISO-8601 timestamp, at or after now. Omitted → the Authority's default
   * lease TTL window (leaseTtlSeconds from issuance time) is applied.
   */
  expiresAt: z.string().datetime().optional(),
});

export async function POST(req: Request) {
  // Issuance requires BOTH scopes, per the verified authorization policy.
  const session = await requireOwnerSession(["license:issue", "manual-override"]);
  if (session instanceof NextResponse) return session;

  try {
    const body = issueLicenseSchema.parse(await req.json());
    const { authority } = await getServerRuntime();

    const licenseId = "lic_manual_" + crypto.randomUUID();

    const issued = await authority.createAndIssueLicense({
      licenseId,
      customerId: body.customerId,
      plan: body.plan,
      repoUrl: body.repoUrl,
      addOnIds: body.addOnIds ?? [],
      expiresAt: body.expiresAt ?? null,
      extensions: {
        commercial: {
          issuance: "manual-override",
          ownerSubject: session.subject,
        },
      },
      activationMetadata: {
        issuance: "manual-override",
        ownerSubject: session.subject,
        plan: body.plan,
      },
    });

    return NextResponse.json({
      licenseId: issued.payload.licenseId,
      customerId: issued.payload.customerId,
      plan: issued.payload.plan,
      repoUrl: issued.payload.repoUrl,
      addOnIds: body.addOnIds ?? [],
      state: issued.payload.status,
      issuedAt: issued.payload.issuedAt,
      expiresAt: issued.payload.expiresAt,
      kid: issued.kid,
      license: issued,
    });
  } catch (error: unknown) {
    console.error("License issuance error:", error);

    const code = readErrorCode(error);
    if (code?.startsWith("LICENSE_") || code?.startsWith("MANUAL_")) {
      return NextResponse.json(
        { error: code, message: readErrorMessage(error) },
        { status: 400 },
      );
    }

    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}

function readErrorCode(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

function readErrorMessage(error: unknown): string | null {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    return typeof message === "string" ? message : null;
  }
  return null;
}