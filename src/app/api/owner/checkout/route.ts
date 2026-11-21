import crypto from "node:crypto";

import { NextResponse } from "next/server";
import { z } from "zod";

import { createLemonSqueezyCheckoutClientFromEnv } from "@/server/billing/lemon-squeezy-checkout.js";
import { getServerRuntime } from "@/server/owner/runtime";
import { requireOwnerSession } from "@/server/owner/session";

/**
 * POST /api/owner/checkout
 *
 * Create a Lemon Squeezy checkout link for a buyer + repository + plan.
 *
 * Authorization:
 * - Requires an authenticated owner session.
 * - Requires the `checkout:create` scope ONLY. Extra scopes are rejected.
 *
 * Workflow:
 *   1. prepareActivation  — create the pending fulfillment record + Authority license
 *   2. createCheckout     — POST to Lemon Squeezy; on failure, cancel the activation
 *
 * Test mode is driven by WITNESS_BILLING_MODE=rehearsal (env); never hard-coded.
 *
 * Env vars required:
 *   WITNESS_LEMONSQUEEZY_API_KEY
 *   WITNESS_LEMONSQUEEZY_STORE_ID
 *   WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID (and/or WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID)
 */

const checkoutSchema = z.object({
  /** Buyer email address — required by Lemon Squeezy. */
  email: z.string().email().max(320),
  /** WITNESS plan slug, e.g. "pro" or "enterprise-shield". */
  plan: z.string().min(1).max(128),
  /** GitHub repository URL the license will be bound to. */
  repoUrl: z.string().url(),
  /** Optional: caller-supplied customerId; generated if absent. */
  customerId: z.string().min(1).max(256).optional(),
});

export async function POST(req: Request) {
  const session = await requireOwnerSession(["checkout:create"]);
  if (session instanceof NextResponse) return session;

  // A checkout grant carries ONLY the checkout:create scope.
  const extraScopes = session.scopes.filter((s) => s !== "checkout:create");
  if (extraScopes.length > 0) {
    return NextResponse.json(
      {
        error: "OWNER_AUTH_SCOPE_DENIED",
        message: "A checkout grant carries only the checkout:create scope.",
        extraScopes,
      },
      { status: 403 },
    );
  }

  // Initialise the checkout client from env (returns null when unconfigured).
  const checkoutClient = createLemonSqueezyCheckoutClientFromEnv();
  if (!checkoutClient) {
    return NextResponse.json(
      {
        error: "OWNER_CHECKOUT_NOT_CONFIGURED",
        message:
          "Checkout links need WITNESS_LEMONSQUEEZY_API_KEY, WITNESS_LEMONSQUEEZY_STORE_ID and at least one plan variant id.",
      },
      { status: 503 },
    );
  }

  try {
    const body = checkoutSchema.parse(await req.json());
    const { fulfillmentService } = await getServerRuntime();

    const activationId = "act_" + crypto.randomUUID().replace(/-/g, "");
    const customerId =
      body.customerId ?? "cus_" + crypto.randomUUID().replace(/-/g, "");

    // 1. Prepare the pending fulfillment record.
    const preparedRaw = await fulfillmentService.prepareActivation({
      activationId,
      customerId,
      customerEmail: body.email,
      plan: body.plan,
      repoUrl: body.repoUrl,
      repositoryBinding: {
        schema: "witness-repository-binding.v1",
        status: "verified",
        repoUrl: body.repoUrl,
        method: "owner-attested",
        proofId: session.grantId,
        verifiedAt: new Date().toISOString(),
      },
    });

    const prepared = preparedRaw as {
      status: string;
      activation: { licenseId: string; customerId: string; plan: string; repoUrl: string };
      checkoutMetadata: Record<string, string>;
    };

    // 2. Create the Lemon Squeezy checkout link.
    //    On failure, cancel the activation so the record isn't left open.
    let checkout: Awaited<ReturnType<typeof checkoutClient.createCheckout>>;
    try {
      checkout = await checkoutClient.createCheckout({
        plan: body.plan,
        email: body.email,
        custom: prepared.checkoutMetadata,
      });
    } catch (checkoutError) {
      await fulfillmentService
        .cancelActivation({
          activationId,
          provider: "lemon-squeezy",
          reason: "checkout-not-created",
        })
        .catch(() => {});
      throw checkoutError;
    }

    const activation = prepared.activation as {
      licenseId: string;
      customerId: string;
      plan: string;
      repoUrl: string;
    };

    return NextResponse.json({
      ok: true,
      activationId,
      licenseId: activation.licenseId,
      customerId: activation.customerId,
      plan: activation.plan,
      repoUrl: activation.repoUrl,
      checkoutUrl: checkout.url,
      checkoutExpiresAt: checkout.expiresAt,
      testMode: checkout.testMode,
    });
  } catch (error: unknown) {
    console.error("Checkout creation failed:", error);
    const code = readErrorCode(error);
    if (code?.startsWith("LEMON_") || code?.startsWith("FULFILLMENT_")) {
      return NextResponse.json(
        { error: code, message: readErrorMessage(error) },
        { status: code?.startsWith("LEMON_CHECKOUT_NOT_CONFIGURED") ? 503 : 400 },
      );
    }
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Failed to create checkout." },
      { status: 500 },
    );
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