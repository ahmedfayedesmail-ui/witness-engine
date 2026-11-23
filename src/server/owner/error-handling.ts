import { NextResponse } from 'next/server';
import { getTrustedClientIp } from './client-ip';

/**
 * Safe logging context for authentication events.
 * NEVER includes: grants, signatures, nonces, private keys, full session IDs.
 */
export interface SafeLogContext {
  /** Error code (safe to log) */
  code?: string;
  /** Client IP address (safe to log) */
  ip?: string;
  /** User-Agent (truncated, safe to log) */
  userAgent?: string;
  /** Origin header (safe to log) */
  origin?: string;
  /** Grant ID (UUID, safe to log) */
  grantId?: string;
  /** Session ID prefix only (first 13 chars, safe to log) */
  sessionPrefix?: string;
  /** Timestamp */
  timestamp: string;
}

/**
 * Log authentication error safely.
 * Logs error code, IP, and metadata. Never logs secrets.
 *
 * @param context Safe logging context
 */
export function logAuthError(context: SafeLogContext): void {
  const { code, ip, userAgent, origin, grantId, sessionPrefix, timestamp } =
    context;

  console.error('[WITNESS] Authentication failed', {
    code: code || 'UNKNOWN',
    ip: ip || 'unknown',
    userAgent: userAgent?.slice(0, 200), // Truncate
    origin: origin || 'none',
    grantId: grantId || 'unknown',
    sessionPrefix: sessionPrefix || 'none',
    timestamp,
  });
}

/**
 * Log successful authentication safely.
 * Logs success metadata. Never logs secrets.
 *
 * @param context Safe logging context (without error code)
 */
export function logAuthSuccess(context: Omit<SafeLogContext, 'code'>): void {
  const { ip, origin, grantId, sessionPrefix, timestamp } = context;

  console.log('[WITNESS] Authentication succeeded', {
    ip: ip || 'unknown',
    origin: origin || 'none',
    grantId: grantId || 'unknown',
    sessionPrefix: sessionPrefix || 'none',
    timestamp,
  });
}

/**
 * Create client-facing error response with fixed contracts.
 * Maps internal error codes to generic client messages.
 *
 * Security:
 * - Client never sees specific internal error codes
 * - No stack traces exposed
 * - No cryptographic details
 * - Fixed error messages prevent enumeration
 *
 * @param error Error object (may be typed with .code property)
 * @param req Request object (for context extraction)
 * @returns NextResponse with appropriate error
 */
export function createErrorResponse(
  error: Error | unknown,
  req: Request
): NextResponse {
  const timestamp = new Date().toISOString();
  const ip = getTrustedClientIp(req) || 'unknown';
  const origin = req.headers.get('origin') || undefined;
  const userAgent = req.headers.get('user-agent') || undefined;

  // Extract error details safely
  if (error instanceof Error) {
    const message = error.message;
    const code = (error as any).code;

    // Invalid Content-Length format
    if (message === 'INVALID_CONTENT_LENGTH' || code === 'INVALID_CONTENT_LENGTH') {
      logAuthError({ code: 'INVALID_CONTENT_LENGTH', ip, origin, userAgent, timestamp });
      return NextResponse.json(
        {
          error: 'REQUEST_INVALID',
          message: 'Content-Length must be a valid decimal number',
        },
        { status: 400 }
      );
    }

    // Body size errors
    if (message === 'BODY_TOO_LARGE' || code === 'BODY_TOO_LARGE') {
      logAuthError({ code: 'BODY_TOO_LARGE', ip, origin, userAgent, timestamp });
      return NextResponse.json(
        {
          error: 'REQUEST_TOO_LARGE',
          message: 'Request body exceeds 64 KB',
        },
        { status: 413 }
      );
    }

    // Missing body
    if (message === 'BODY_MISSING' || code === 'BODY_MISSING') {
      logAuthError({ code: 'BODY_MISSING', ip, origin, userAgent, timestamp });
      return NextResponse.json(
        {
          error: 'REQUEST_INVALID',
          message: 'Request body is required',
        },
        { status: 400 }
      );
    }

    // Invalid UTF-8
    if (message === 'INVALID_UTF8' || code === 'INVALID_UTF8') {
      logAuthError({ code: 'INVALID_UTF8', ip, origin, userAgent, timestamp });
      return NextResponse.json(
        {
          error: 'REQUEST_INVALID',
          message: 'Request body must be valid UTF-8',
        },
        { status: 400 }
      );
    }

    // JSON parsing errors
    if (message === 'JSON_INVALID' || code === 'JSON_INVALID') {
      logAuthError({ code: 'JSON_INVALID', ip, origin, userAgent, timestamp });
      return NextResponse.json(
        {
          error: 'REQUEST_INVALID',
          message: 'Request body must be valid JSON',
        },
        { status: 400 }
      );
    }

    // Signature verification errors (all map to generic auth failure)
    if (code?.startsWith('OWNER_AUTH_')) {
      logAuthError({ code, ip, origin, userAgent, timestamp });
      return NextResponse.json(
        {
          error: 'AUTHENTICATION_FAILED',
          message: 'Invalid or expired grant',
        },
        { status: 401 }
      );
    }

    // Replay detection
    if (code === 'GRANT_ALREADY_CONSUMED') {
      logAuthError({ code, ip, origin, userAgent, timestamp });
      return NextResponse.json(
        {
          error: 'GRANT_ALREADY_USED',
          message: 'This grant has already been used',
        },
        { status: 409 }
      );
    }

    // Zod validation errors (schema validation)
    if (error.name === 'ZodError') {
      logAuthError({
        code: 'SCHEMA_INVALID',
        ip,
        origin,
        userAgent,
        timestamp,
      });
      return NextResponse.json(
        {
          error: 'REQUEST_INVALID',
          message: 'Request body does not match required schema',
        },
        { status: 400 }
      );
    }
  }

  // Generic fallback for unexpected errors
  logAuthError({
    code: 'UNEXPECTED',
    ip,
    origin,
    userAgent,
    timestamp,
  });
  return NextResponse.json(
    {
      error: 'INTERNAL_ERROR',
      message: 'Authentication could not be completed',
    },
    { status: 500 }
  );
}
