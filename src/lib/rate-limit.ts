/**
 * In-memory rate limiting for API routes.
 *
 * IMPORTANT: This is in-memory only and will not work across multiple server
 * instances. For distributed rate limiting, use Redis or a similar store.
 *
 * Limits are per IP address with a sliding window algorithm.
 */

interface RateLimitEntry {
  requests: number[];
}

const stores = new Map<string, Map<string, RateLimitEntry>>();

export interface RateLimitConfig {
  /** Unique identifier for this limiter (e.g., "contact-form") */
  id: string;
  /** Maximum requests allowed in the window */
  limit: number;
  /** Window duration in milliseconds */
  windowMs: number;
}

/**
 * Check if a request from the given IP is rate-limited.
 *
 * @returns true if the request should be allowed, false if rate-limited
 */
export function checkRateLimit(ip: string, config: RateLimitConfig): boolean {
  const now = Date.now();
  const store = stores.get(config.id) ?? new Map<string, RateLimitEntry>();
  stores.set(config.id, store);

  const entry = store.get(ip) ?? { requests: [] };

  // Remove expired requests outside the window
  entry.requests = entry.requests.filter((timestamp) => now - timestamp < config.windowMs);

  // Check if limit exceeded
  if (entry.requests.length >= config.limit) {
    return false;
  }

  // Record this request
  entry.requests.push(now);
  store.set(ip, entry);

  return true;
}

/**
 * Extract client IP from Next.js request.
 *
 * Checks x-forwarded-for (Vercel, most proxies), x-real-ip (nginx), and
 * falls back to connection IP.
 */
export function getClientIp(req: Request): string {
  const headers = req.headers;

  // x-forwarded-for can contain multiple IPs (client, proxy1, proxy2, ...)
  // The first IP is the original client
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const ips = forwarded.split(",").map((ip) => ip.trim());
    return ips[0] || "unknown";
  }

  // x-real-ip is set by some proxies
  const realIp = headers.get("x-real-ip");
  if (realIp) {
    return realIp;
  }

  // Fallback to unknown if no IP can be determined
  return "unknown";
}

/**
 * Clean up old entries from all rate limit stores.
 * Should be called periodically (e.g., every hour) to prevent memory leaks.
 */
export function cleanupRateLimitStores(): void {
  const now = Date.now();
  const maxAge = 24 * 60 * 60 * 1000; // 24 hours

  for (const [_, store] of stores) {
    for (const [ip, entry] of store) {
      entry.requests = entry.requests.filter((timestamp) => now - timestamp < maxAge);
      if (entry.requests.length === 0) {
        store.delete(ip);
      }
    }
  }
}
