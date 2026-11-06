import { Resend } from "resend";
import { z } from "zod";

import { getServerEnv } from "@/env";
import { ApiError, handle } from "@/lib/api";

/**
 * Contact / lead submission endpoint — real email delivery via Resend.
 *
 * Returns success only after the provider actually accepts the message.
 * Returns 503 when delivery is not configured.
 */

const contactSchema = z.object({
  name: z.string().min(1).max(100).trim(),
  email: z.string().email().max(254).trim().toLowerCase(),
  message: z.string().min(1).max(2000).trim(),
});

export const POST = handle(async (req) => {
  const input = contactSchema.parse(await req.json());

  const { RESEND_API_KEY, WITNESS_CONTACT_EMAIL_FROM, WITNESS_CONTACT_EMAIL_TO } = getServerEnv();

  if (!RESEND_API_KEY || !WITNESS_CONTACT_EMAIL_FROM || !WITNESS_CONTACT_EMAIL_TO) {
    throw new ApiError(
      503,
      "delivery_not_configured",
      "Contact delivery is not configured. Please notify the site owner.",
    );
  }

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
