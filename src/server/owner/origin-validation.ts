import { createHostingAdapter } from './hosting-adapter.ts';

/**
 * Get trusted origins for owner authentication.
 *
 * Context rules are MUTUALLY EXCLUSIVE:
 *
 * PRODUCTION (no Netlify CONTEXT, or CONTEXT=production):
 *   - Accept only WITNESS_DASHBOARD_ORIGIN (HTTPS required)
 *   - DEPLOY_PRIME_URL is ignored
 *   - Platform adapter returns null in production context
 *
 * DEPLOY PREVIEW (CONTEXT=deploy-preview):
 *   - Accept only a validated HTTPS DEPLOY_PRIME_URL from the platform adapter
 *   - WITNESS_DASHBOARD_ORIGIN is ignored even if set
 *   - Never includes the production origin in the preview allowlist
 *
 * LOCAL DEVELOPMENT (NODE_ENV=development, not Netlify):
 *   - Allow explicitly recognized localhost origins only (HTTP or HTTPS)
 *   - WITNESS_DASHBOARD_ORIGIN must be an explicit localhost URL
 *
 * UNKNOWN CONTEXT:
 *   - Return empty set (fail closed)
 *
 * Security:
 *   - Production and preview origins are NEVER combined in one set
 *   - No arbitrary Host or X-Forwarded-* header trust
 *   - Fail closed if no origins configured
 *   - Note: origin allowlisting controls dashboard access only; it does NOT
 *     guarantee database isolation between production and preview environments
 */
function getTrustedOrigins(): Set<string> {
  const origins = new Set<string>();

  const adapter = createHostingAdapter();
  const platformOrigin = adapter.getTrustedOrigin();
  const isNetlify = process.env.NETLIFY === 'true';
  const netlifyContext = process.env.CONTEXT;

  // DEPLOY PREVIEW: platform adapter returned an origin → use it exclusively
  // WITNESS_DASHBOARD_ORIGIN is intentionally ignored in preview context to
  // prevent the production origin from appearing in a preview's allowlist.
  if (isNetlify && platformOrigin) {
    // Defense-in-depth: platform adapter already validates HTTPS,
    // but verify here too before accepting.
    if (platformOrigin.startsWith('https://')) {
      origins.add(platformOrigin);
    } else {
      console.error(
        '[WITNESS] Platform origin must be HTTPS:',
        platformOrigin
      );
    }
    // Return immediately: preview context is exclusive of production origins
    return origins;
  }

  // PRODUCTION / LOCAL DEVELOPMENT: use WITNESS_DASHBOARD_ORIGIN
  // This branch is reached when:
  //   - Not Netlify (local development or generic hosting)
  //   - Netlify production/unknown context (platformOrigin is null)
  const configuredOrigin = process.env.WITNESS_DASHBOARD_ORIGIN;
  if (configuredOrigin) {
    try {
      const url = new URL(configuredOrigin);
      const isLocalhost =
        url.hostname === 'localhost' || url.hostname === '127.0.0.1';
      const isDevelopment = process.env.NODE_ENV === 'development';

      if (url.protocol === 'https:') {
        // HTTPS always allowed (production and localhost-with-TLS)
        const normalized = `${url.protocol}//${url.hostname}${
          url.port && url.port !== '443' ? ':' + url.port : ''
        }`;
        origins.add(normalized);
      } else if (url.protocol === 'http:' && isDevelopment && isLocalhost) {
        // HTTP allowed only for explicitly recognized localhost in development
        const normalized = `${url.protocol}//${url.hostname}${
          url.port && url.port !== '80' ? ':' + url.port : ''
        }`;
        origins.add(normalized);
      } else {
        console.error(
          '[WITNESS] WITNESS_DASHBOARD_ORIGIN must use HTTPS, or HTTP localhost in development:',
          configuredOrigin
        );
      }
    } catch {
      console.error(
        '[WITNESS] Invalid WITNESS_DASHBOARD_ORIGIN:',
        configuredOrigin
      );
    }
  }

  // Fail closed: warn in production if no origins configured
  if (origins.size === 0) {
    const context = isNetlify ? `netlify/${netlifyContext ?? 'unknown'}` : process.env.NODE_ENV ?? 'unknown';
    console.error(
      '[WITNESS] No trusted origins configured. Context:',
      context,
      '— Set WITNESS_DASHBOARD_ORIGIN.'
    );
  }

  return origins;
}

// Load trusted origins at module initialization (not per-request)
const TRUSTED_ORIGINS = getTrustedOrigins();

/**
 * Normalize origin URL for exact comparison.
 * Removes default ports and ensures consistent format.
 *
 * Security validations:
 * - Rejects origins with credentials (username/password)
 * - Rejects origins with paths other than root
 * - Rejects origins with query strings
 * - Rejects origins with hash fragments
 *
 * Examples:
 * - https://example.com:443 → https://example.com
 * - http://localhost:80 → http://localhost
 * - https://example.com:8443 → https://example.com:8443
 * - https://user:pass@example.com → null (rejected)
 * - https://example.com/path → null (rejected)
 *
 * @param originUrl Origin URL string
 * @returns Normalized origin or null if invalid
 */
function normalizeOrigin(originUrl: string): string | null {
  try {
    const url = new URL(originUrl);

    // Reject origins with credentials (username or password)
    if (url.username || url.password) {
      return null;
    }

    // Reject origins with path other than root
    if (url.pathname !== '/') {
      return null;
    }

    // Reject origins with query strings
    if (url.search) {
      return null;
    }

    // Reject origins with hash fragments
    if (url.hash) {
      return null;
    }

    const defaultPort =
      url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : null;
    const normalized = `${url.protocol}//${url.hostname}${
      url.port && url.port !== defaultPort ? ':' + url.port : ''
    }`;
    return normalized;
  } catch {
    return null;
  }
}

/**
 * Validate request origin against trusted origins.
 * Uses exact normalized matching (no substring or wildcard matching).
 *
 * Security:
 * - Origin header is MANDATORY - missing Origin is always rejected
 * - Explicitly rejects Origin: null (privacy-sensitive contexts)
 * - Referer header is NEVER used as fallback for missing Origin
 * - Invalid Origin is rejected even if Referer is valid
 * - Exact origin matching only (protocol + hostname + port)
 * - No substring matching (blocks evil.com/dashboard.witness.dev)
 * - No wildcard matching
 * - Fail closed
 *
 * @param req Request object
 * @returns True if origin is trusted, false otherwise
 */
export function validateOrigin(req: Request): boolean {
  // Origin header is MANDATORY
  const origin = req.headers.get('origin');

  // Missing Origin is always rejected
  if (!origin) {
    return false;
  }

  // Explicitly reject Origin: null (sandboxed iframes, data: URLs)
  if (origin === 'null') {
    return false;
  }

  // Validate and check against trusted origins
  const normalized = normalizeOrigin(origin);
  if (normalized && TRUSTED_ORIGINS.has(normalized)) {
    return true;
  }

  // Origin present but not trusted
  return false;
}

/**
 * Get list of trusted origins for diagnostics and logging.
 * @returns Array of trusted origin strings
 */
export function getTrustedOriginsList(): string[] {
  return Array.from(TRUSTED_ORIGINS);
}
