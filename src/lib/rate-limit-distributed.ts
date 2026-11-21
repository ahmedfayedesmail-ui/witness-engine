import type { NextRequest } from "next/server";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { getServerEnv } from "@/env";

/**
 * Distributed Rate Limiting for Production
 *
 * ARCHITECTURE:
 * - Production: Upstash Redis REQUIRED (fails with 503 if unconfigured or unavailable)
 * - Development: In-memory Map fallback permitted
 *
 * REQUIRED ENV VARS (production):
 * - UPSTASH_REDIS_REST_URL
 * - UPSTASH_REDIS_REST_TOKEN
 *
 * BEHAVIOR:
 * - Production missing config: Throws RateLimitUnavailableError (caller returns 503)
 * - Production Redis failure: Throws RateLimitUnavailableError (caller returns 503)
 * - Development: Falls back to in-memory (logs warning)
 * - NEVER falls back to in-memory in production
 */

export class RateLimitUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RateLimitUnavailableError";
  }
}

// Development fallback: In-memory store (DEVELOPMENT ONLY)
const devStore = new Map<string, { count: number; resetAt: number }>();

/**
 * Create distributed rate limiter (production) or fallback (development)
 * In production, throws if Redis unavailable
 */
function createRateLimiter(config: { limit: number; windowMs: number }) {
  const env = getServerEnv();
  const isProduction = process.env.NODE_ENV === "production";
  const hasUpstashConfig = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN;

  if (isProduction) {
    if (!hasUpstashConfig) {
      throw new RateLimitUnavailableError(
        "Rate limiting unavailable: UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN required in production",
      );
    }

    // Production: Distributed rate limiting via Upstash Redis
    const redis = new Redis({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN,
    });

    return new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(config.limit, `${config.windowMs} ms`),
      analytics: true,
      prefix: "ratelimit",
    });
  }

  // Development only: in-memory fallback
  if (!hasUpstashConfig) {
    console.warn(
      "[rate-limit] Development mode: Using in-memory rate limiting (single instance only)",
    );
  }

  return null; // null signals development fallback
}

interface RateLimitConfig {
  id: string;
  limit: number;
  windowMs: number;
}

/**
 * Check rate limit for given identifier
 *
 * @throws RateLimitUnavailableError in production when Redis unavailable or fails
 * @returns true if request is allowed, false if rate limit exceeded
 */
export async function checkRateLimit(
  identifier: string,
  config: RateLimitConfig,
): Promise<boolean> {
  try {
    const limiter = createRateLimiter(config);

    if (!limiter) {
      // Development fallback: in-memory rate limiting
      return checkRateLimitInMemory(identifier, config);
    }

    // Production: distributed rate limiting
    const { success } = await limiter.limit(identifier);
    return success;
  } catch (error) {
    if (error instanceof RateLimitUnavailableError) {
      // Production: configuration error - propagate to caller
      throw error;
    }

    // Production: Redis connection/execution failure
    if (process.env.NODE_ENV === "production") {
      console.error("[rate-limit] Redis execution failed:", error);
      throw new RateLimitUnavailableError("Rate limiting service unavailable");
    }

    // Development: log and fall back
    console.error("[rate-limit] Development fallback due to error:", error);
    return checkRateLimitInMemory(identifier, config);
  }
}

/**
 * Development-only: In-memory rate limiting (NOT distributed)
 */
function checkRateLimitInMemory(identifier: string, config: RateLimitConfig): boolean {
  const now = Date.now();
  const key = `${config.id}:${identifier}`;
  const existing = devStore.get(key);

  if (!existing || now >= existing.resetAt) {
    // New window
    devStore.set(key, { count: 1, resetAt: now + config.windowMs });
    return true;
  }

  if (existing.count >= config.limit) {
    return false;
  }

  existing.count++;
  return true;
}

/**
 * Extract client IP from request
 *
 * SECURITY: This function trusts x-forwarded-for and x-real-ip headers.
 * This is SAFE in production because:
 * - Vercel/Cloudflare terminate TLS and set these headers from the actual client socket
 * - Clients cannot spoof these headers (they are overwritten by the trusted proxy)
 * - Direct requests to the origin are blocked by the platform
 *
 * In development/test:
 * - Headers come from the test harness or local tooling
 * - No untrusted client can reach the endpoint
 * - Test isolation via __testIpOverride property (set by test mocks)
 */
export function getClientIp(req: NextRequest): string {
  // Test override for controlled IP injection (NextRequest mock may have __testIpOverride)
  const testIp = (req as { __testIpOverride?: string }).__testIpOverride;
  if (testIp && typeof testIp === "string") {
    return testIp;
  }

  // Production: Trust proxy headers (safe behind Vercel/Cloudflare)
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    // Take first IP (client, before any proxies)
    return forwarded.split(",")[0].trim();
  }

  // Vercel-specific header
  const vercelIp = req.headers.get("x-real-ip");
  if (vercelIp) {
    return vercelIp;
  }

  // Fallback for direct local requests
  return "127.0.0.1";
}
