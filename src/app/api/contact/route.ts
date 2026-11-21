import { Resend } from "resend";
import { z } from "zod";

import { getServerEnv } from "@/env";
import { ApiError, handle } from "@/lib/api";
import {
  checkRateLimit,
  getClientIp,
  RateLimitUnavailableError,
} from "@/lib/rate-limit-distributed";
import { checkSpam } from "@/lib/spam-protection";

/**
 * Contact / lead submission endpoint — real email delivery via Resend.
 *
 * Protection layers:
 * - Rate limiting: 3 requests per 15 minutes per IP (distributed via Upstash Redis)
 * - Spam detection: honeypot, timing checks, pattern matching
 * - Input validation: Zod schema with length limits
 *
 * Returns success only after the provider actually accepts the message.
 * Returns 503 when rate limiting unavailable (production only).
 * Returns 503 when delivery is not configured.
 * Returns 429 when rate limit exceeded.
 * Returns 422 when spam detected.
 *
 * REQUIRED ENV (production):
 * - UPSTASH_REDIS_REST_URL
 * - UPSTASH_REDIS_REST_TOKEN
 * - RESEND_API_KEY
 */

const contactSchema = z.object({
  name: z.string().min(1).max(100).trim(),
  email: z.string().email().max(254).trim().toLowerCase(),
  message: z.string().min(10).max(2000).trim(),
  // Anti-spam fields
  honeypot: z.string().optional(), // Should be empty
  timestamp: z.number().optional(), // Form load time for timing check
});

export const POST = handle(async (req) => {
  // 1. Rate limiting (per IP, distributed)
  const clientIp = getClientIp(req);

  try {
    const rateLimitOk = await checkRateLimit(clientIp, {
      id: "contact-form",
      limit: 3,
      windowMs: 15 * 60 * 1000, // 15 minutes
    });

    if (!rateLimitOk) {
      throw new ApiError(
        429,
        "rate_limit_exceeded",
        "Too many requests. Please try again in a few minutes.",
      );
    }
  } catch (error) {
    if (error instanceof RateLimitUnavailableError) {
      console.error("[contact] Rate limiting unavailable:", error.message);
      throw new ApiError(
        503,
        "rate_limiting_unavailable",
        "Service temporarily unavailable. Please try again later.",
      );
    }
    throw error;
  }

  // 2. Parse and validate input
  const input = contactSchema.parse(await req.json());

  // 3. Spam detection
  const spamCheck = checkSpam({
    message: input.message,
    email: input.email,
    honeypot: input.honeypot,
    timestamp: input.timestamp,
  });

  if (spamCheck.isSpam) {
    // Log for monitoring but don't reveal detection to bots
    console.warn(`[contact] Spam detected: ${spamCheck.reason}`, { ip: clientIp });
    throw new ApiError(
      422,
      "submission_rejected",
      "Your submission could not be processed. Please try again.",
    );
  }

  // 4. Check delivery configuration
  const { RESEND_API_KEY, WITNESS_CONTACT_EMAIL_FROM, WITNESS_CONTACT_EMAIL_TO } = getServerEnv();

  if (!RESEND_API_KEY || !WITNESS_CONTACT_EMAIL_FROM || !WITNESS_CONTACT_EMAIL_TO) {
    throw new ApiError(
      503,
      "delivery_not_configured",
      "Contact delivery is not configured. Please notify the site owner.",
    );
  }

  // 5. Send email via Resend
  const resend = new Resend(RESEND_API_KEY);

  try {
    const result = await resend.emails.send({
      from: WITNESS_CONTACT_EMAIL_FROM,
      to: WITNESS_CONTACT_EMAIL_TO,
      replyTo: input.email,
      subject: `WITNESS Contact: ${input.name}`,
      text: `Name: ${input.name}\nEmail: ${input.email}\n\nMessage:\n${input.message}`,
    });

    if (result.error) {
      throw new ApiError(502, "delivery_failed", result.error.message || "Failed to send message.");
    }

    return { received: true, id: result.data?.id };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, "delivery_error", "An error occurred while sending your message.");
  }
});
