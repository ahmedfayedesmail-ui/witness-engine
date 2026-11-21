import { NextResponse } from "next/server";
import { z } from "zod";

import { requireOwnerSession } from "@/server/owner/session";
import { getServerRuntime } from "@/server/owner/runtime";

/**
 * POST /api/owner/retry-delivery
 *
 * Retry a failed license email delivery.
 *
 * Authorization:
 * - Requires an authenticated owner session.
 * - Requires the `license:deliver` scope.
 * - A delivery grant carries ONLY the license:deliver scope (no extra scopes).
 *
 * Behavior:
 * - Validates activation ID format.
 * - Checks delivery provider is configured.
 * - Calls the fulfillment service's deliverLicense() (idempotent, replay-protected).
 * - Preserves 60-second in-flight protection from the original fulfillment service.
 * - Preserves delivery attempt tracking and audit behavior.
 * - Never reports success when Resend fails or is unconfigured.
 *
 * Revocation stays unavailable: no scope exists for it and this route does not touch it.
 */

// Matches the original owner-console.js DELIVERY_ACTIVATION_ID pattern.
const ACTIVATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

const retrySchema = z.object({
  activationId: z.string().min(1).max(128),
});

export async function POST(req: Request) {
  // 1. Require authenticated owner session with license:deliver scope
  const session = await requireOwnerSession(["license:deliver"]);
  if (session instanceof NextResponse) return session;

  // 2. Reject grants carrying extra scopes — a delivery grant is license:deliver ONLY.
  const extraScopes = session.scopes.filter((s) => s !== "license:deliver");
  if (extraScopes.length > 0) {
    return NextResponse.json(
      {
        error: "OWNER_AUTH_SCOPE_DENIED",
        message: "A delivery grant carries only the license:deliver scope.",
        extraScopes,
      },
      { status: 403 }
    );
  }

  try {
    const body = retrySchema.parse(await req.json());

    // 3. Validate activation ID format (checked before any delivery attempt)
    const activationId = typeof body.activationId === "string" ? body.activationId.trim() : "";
    if (!ACTIVATION_ID_PATTERN.test(activationId)) {
      return NextResponse.json(
        { error: "OWNER_DELIVERY_INPUT_INVALID", message: "A valid activation id is required." },
        { status: 400 }
      );
    }

    // 4. Get the fulfillment service from the runtime
    const { fulfillmentService } = await getServerRuntime();

    if (!fulfillmentService || !fulfillmentService.deliveryConfigured) {
      // Never report success when delivery is unconfigured
      return NextResponse.json(
        {
          error: "OWNER_DELIVERY_NOT_CONFIGURED",
          message:
            "Retrying a license email needs WITNESS_EMAIL_PROVIDER=resend, WITNESS_RESEND_API_KEY and WITNESS_LICENSE_EMAIL_FROM.",
        },
        { status: 503 }
      );
    }

    // 5. Call the original deliverLicense() — idempotent and replay-protected.
    //    The fulfillment service handles:
    //    - Duplicate delivery prevention (status === 'delivered' → returns 'duplicate')
    //    - 60-second in-flight protection (status === 'sending' and age < staleMs → rejects)
    //    - Delivery attempt tracking (increments attempts on each try)
    //    - Failed delivery recording (records lastError on provider failure)
    //    - Audit trail via the fulfillment record's delivery object
    const result = await fulfillmentService.deliverLicense({ activationId });

    // 6. Return accurate delivery status
    //    result.status: 'processed' (new delivery) or 'duplicate' (already delivered)
    //    result.delivery.status: 'delivered' | 'sending' | 'failed'
    return NextResponse.json({
      ok: true,
      status: result.status,
      activationId,
      licenseId: result.activation?.licenseId || null,
      delivery: {
        status: result.delivery?.status || null,
        attempts: result.delivery?.attempts ?? 0,
        deliveredAt: result.delivery?.deliveredAt || null,
        messageId: result.delivery?.messageId || null,
      },
    });
  } catch (error) {
    // Never report success when delivery fails
    console.error("Retry delivery failed:", error);

    // Map known fulfillment errors to appropriate HTTP status codes
    const code =
      error instanceof Error && "code" in error && typeof (error as { code?: unknown }).code === "string"
        ? (error as { code: string }).code
        : "INTERNAL_ERROR";
    const message = error instanceof Error ? error.message : "Retry failed";

    if (code === "FULFILLMENT_ACTIVATION_NOT_FOUND") {
      return NextResponse.json({ error: code, message }, { status: 404 });
    }
    if (code === "FULFILLMENT_DELIVERY_CANCELLED") {
      return NextResponse.json({ error: code, message }, { status: 409 });
    }
    if (code === "FULFILLMENT_LICENSE_NOT_READY") {
      return NextResponse.json({ error: code, message }, { status: 409 });
    }
    if (code === "FULFILLMENT_DELIVERY_IN_FLIGHT") {
      const retryAfterMs =
        error instanceof Error &&
        "details" in error &&
        typeof (error as { details?: unknown }).details === "object"
          ? (((error as { details: { retryAfterMs?: unknown } }).details
              .retryAfterMs as number) ?? 60000)
          : 60000;

      return NextResponse.json(
        { error: code, message, retryAfterMs },
        { status: 429 },
      );
    }
    if (code === "FULFILLMENT_DELIVERY_NOT_ACCEPTED") {
      return NextResponse.json({ error: code, message }, { status: 502 });
    }
    if (code === "RESEND_DELIVERY_NETWORK_ERROR" || code === "RESEND_DELIVERY_REJECTED") {
      return NextResponse.json({ error: code, message }, { status: 502 });
    }

    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Delivery retry failed." },
      { status: 500 },
    );
  }
}
