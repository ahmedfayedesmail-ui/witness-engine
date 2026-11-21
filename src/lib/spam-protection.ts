/**
 * Bot and spam detection utilities for form submissions.
 *
 * Implements multiple layers of protection:
 * - Honeypot fields (hidden fields that bots fill)
 * - Time-based detection (submissions too fast)
 * - Pattern matching for common spam indicators
 */

/**
 * Check if a message contains common spam patterns.
 */
export function containsSpamPatterns(text: string): boolean {
  const spamPatterns = [
    // URLs with suspicious TLDs or patterns
    /\b(viagra|cialis|casino|poker|lottery|pills)\b/i,
    // Multiple URLs in short text
    /(https?:\/\/[^\s]+){3,}/gi,
    // Excessive capitalization
    /[A-Z\s]{20,}/,
    // Common spam phrases
    /\b(make money|work from home|click here|buy now|limited time|act now)\b/i,
    // Excessive special characters
    /[!$]{5,}/,
  ];

  return spamPatterns.some((pattern) => pattern.test(text));
}

/**
 * Validate honeypot field (should be empty if human).
 *
 * @param value - The honeypot field value
 * @returns true if valid (empty), false if filled (likely bot)
 */
export function validateHoneypot(value: string | undefined): boolean {
  return !value || value.trim() === "";
}

/**
 * Check if submission is suspiciously fast (likely bot).
 *
 * @param clientTimestamp - Timestamp when form was loaded (from hidden field)
 * @param minSeconds - Minimum expected time for human to fill form
 * @returns true if timing is valid, false if too fast
 */
export function validateSubmissionTiming(
  clientTimestamp: number | undefined,
  minSeconds: number = 3,
): boolean {
  if (!clientTimestamp || typeof clientTimestamp !== "number") {
    // Missing timestamp - allow but suspicious
    return true;
  }

  const now = Date.now();
  const elapsed = (now - clientTimestamp) / 1000;

  // Too fast - likely bot
  if (elapsed < minSeconds) {
    return false;
  }

  // Too slow (>1 hour) - likely stale form or manipulated timestamp
  if (elapsed > 3600) {
    return true; // Allow but could log for monitoring
  }

  return true;
}

/**
 * Comprehensive spam check combining multiple signals.
 */
export interface SpamCheckInput {
  message: string;
  email: string;
  honeypot?: string;
  timestamp?: number;
}

export interface SpamCheckResult {
  isSpam: boolean;
  reason?: string;
}

export function checkSpam(input: SpamCheckInput): SpamCheckResult {
  // Check honeypot
  if (!validateHoneypot(input.honeypot)) {
    return { isSpam: true, reason: "honeypot_filled" };
  }

  // Check submission timing
  if (!validateSubmissionTiming(input.timestamp)) {
    return { isSpam: true, reason: "too_fast" };
  }

  // Check message content
  if (containsSpamPatterns(input.message)) {
    return { isSpam: true, reason: "spam_patterns" };
  }

  // Check email domain (basic validation)
  const suspiciousDomains = [
    "tempmail",
    "throwaway",
    "guerrillamail",
    "mailinator",
    "10minutemail",
  ];
  const emailDomain = input.email.split("@")[1]?.toLowerCase();
  if (emailDomain && suspiciousDomains.some((domain) => emailDomain.includes(domain))) {
    return { isSpam: true, reason: "suspicious_email" };
  }

  return { isSpam: false };
}
