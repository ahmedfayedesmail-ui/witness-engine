import { isIP } from 'node:net';

/**
 * Hosting provider adapter interface.
 * Isolates platform-specific behavior from core authentication logic.
 *
 * Security: All platform-specific header trust decisions are centralized here.
 * Production code should never directly read x-nf-*, x-forwarded-*, or similar headers.
 */

export interface HostingAdapter {
  /**
   * Get trusted client IP address from request headers.
   * Returns null if no trusted source is available (fail closed).
   *
   * @param req Request object
   * @returns Client IP address or null
   */
  getTrustedClientIp(req: Request): string | null;

  /**
   * Get trusted origin for this deployment.
   * Returns null if no trusted platform origin is available.
   * Does not include explicitly configured WITNESS_DASHBOARD_ORIGIN.
   *
   * @returns Origin URL or null
   */
  getTrustedOrigin(): string | null;

  /**
   * Get provider name for logging and diagnostics.
   */
  getProviderName(): string;
}

/**
 * Netlify adapter for Functions/Next.js integration.
 *
 * Trusted headers (Netlify-provided):
 * - x-nf-client-connection-ip: Client IP set by Netlify edge (TRUSTED)
 * - DEPLOY_PRIME_URL: Deployment URL for preview and production contexts
 *
 * Security:
 * - x-forwarded-for is NOT used (can be forged in some configurations)
 * - DEPLOY_PRIME_URL is only accepted in non-production contexts
 * - Production must use explicitly configured WITNESS_DASHBOARD_ORIGIN
 */
class NetlifyAdapter implements HostingAdapter {
  getTrustedClientIp(req: Request): string | null {
    // Netlify x-nf-client-connection-ip (set by Netlify edge, trusted)
    const nfClientIp = req.headers.get('x-nf-client-connection-ip');
    if (nfClientIp) {
      const trimmed = nfClientIp.trim();
      // Validate IP format using Node.js built-in validator
      // isIP returns 4 for IPv4, 6 for IPv6, 0 for invalid
      if (isIP(trimmed) !== 0) {
        return trimmed;
      }
    }

    // No trusted IP available - fail closed
    return null;
  }

  getTrustedOrigin(): string | null {
    // DEPLOY_PRIME_URL is only used in explicitly supported non-production contexts
    // Production MUST use explicitly configured WITNESS_DASHBOARD_ORIGIN
    // This ensures preview deployments cannot access production data
    const context = process.env.CONTEXT; // Netlify build context
    const deployUrl = process.env.DEPLOY_PRIME_URL;

    // Whitelist only explicitly supported non-production contexts
    // Initially, only "deploy-preview" is supported
    // branch-deploy, dev, custom branches require explicit review
    const allowedPreviewContexts = ['deploy-preview'];

    // Only trust DEPLOY_PRIME_URL in whitelisted contexts
    // Missing CONTEXT is treated as unknown/production - fail closed
    if (context && allowedPreviewContexts.includes(context) && deployUrl) {
      try {
        const url = new URL(deployUrl);
        // Must be HTTPS for preview deployments
        if (url.protocol === 'https:') {
          const normalized = `${url.protocol}//${url.hostname}${
            url.port && url.port !== '443' ? ':' + url.port : ''
          }`;
          return normalized;
        }
      } catch {
        // Invalid DEPLOY_PRIME_URL, do not trust
      }
    }

    // Production context, missing CONTEXT, or unsupported context: no platform origin
    // Caller must use explicitly configured WITNESS_DASHBOARD_ORIGIN
    return null;
  }

  getProviderName(): string {
    return 'netlify';
  }
}

/**
 * Local development adapter.
 *
 * Security:
 * - All requests are from localhost
 * - Returns 127.0.0.1 as IP (not actual source)
 * - Only active when NODE_ENV=development
 */
class LocalAdapter implements HostingAdapter {
  getTrustedClientIp(req: Request): string | null {
    // Local development: all requests are localhost
    return '127.0.0.1';
  }

  getTrustedOrigin(): string | null {
    // Local development allows localhost:3000
    return 'http://localhost:3000';
  }

  getProviderName(): string {
    return 'local';
  }
}

/**
 * Generic fail-closed adapter for unknown hosting environments.
 *
 * Security:
 * - Returns null for all operations (fail closed)
 * - Prevents accepting untrusted headers
 * - Forces explicit configuration
 */
class GenericAdapter implements HostingAdapter {
  getTrustedClientIp(req: Request): string | null {
    // No trusted IP source available - fail closed
    return null;
  }

  getTrustedOrigin(): string | null {
    // No trusted platform origin - fail closed
    return null;
  }

  getProviderName(): string {
    return 'generic';
  }
}

/**
 * Detect and create appropriate hosting adapter.
 *
 * Detection order:
 * 1. Local development (NODE_ENV=development)
 * 2. Netlify (NETLIFY environment variable)
 * 3. Generic fail-closed
 *
 * Security:
 * - Only explicitly supported platforms are detected
 * - Unknown environments default to fail-closed adapter
 * - No promiscuous header trust
 */
export function createHostingAdapter(): HostingAdapter {
  // Local development (explicit opt-in)
  if (process.env.NODE_ENV === 'development') {
    return new LocalAdapter();
  }

  // Netlify detection (NETLIFY=true set by Netlify build environment)
  if (process.env.NETLIFY === 'true') {
    return new NetlifyAdapter();
  }

  // Unknown environment - fail closed
  console.warn(
    '[WITNESS] No hosting adapter detected (not Netlify, not local). Using fail-closed generic adapter.'
  );
  return new GenericAdapter();
}
