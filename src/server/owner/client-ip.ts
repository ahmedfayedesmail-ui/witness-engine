import { createHostingAdapter } from './hosting-adapter.ts';

/**
 * Extract trusted client IP from request using hosting adapter.
 *
 * Security:
 * - Uses platform-specific trusted headers only (via adapter)
 * - Netlify: x-nf-client-connection-ip (Netlify edge-provided)
 * - Does NOT use arbitrary x-forwarded-for as fallback
 * - Fails closed: returns null if no trusted IP source available
 * - Validates IP format (IPv4 and IPv6)
 *
 * Caller responsibility:
 * - Must handle null IP gracefully
 * - Must NOT group all requests into shared rate-limit bucket on null
 * - Should fail closed with controlled error if IP required
 *
 * @param req Request object
 * @returns Trusted client IP or null
 */
export function getTrustedClientIp(req: Request): string | null {
  const adapter = createHostingAdapter();
  const ip = adapter.getTrustedClientIp(req);

  if (!ip) {
    // Log warning but do not throw - caller must handle null
    console.warn(
      '[WITNESS] No trusted client IP available. Adapter:',
      adapter.getProviderName()
    );
  }

  // IP validation is performed by adapter
  // If adapter returns non-null, it has already validated format
  return ip;
}
