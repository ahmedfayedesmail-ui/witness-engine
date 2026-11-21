/**
 * TypeScript declarations for owner-session-store.js
 *
 * PostgreSQL-backed session store for the hosted owner dashboard.
 * Uses witness_owner_dashboard_sessions and witness_owner_grant_consumption tables.
 */

export interface OwnerSession {
  sessionId: string;
  grantId: string;
  subject: string;
  scopes: string[];
  kid: string;
  nonce: string;
  createdAt: string;
  expiresAt: string;
  lastActivityAt: string;
}

export interface ConsumeGrantOptions {
  grantId: string;
  subject: string;
  scopes: string[];
  kid: string;
  nonce: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface ConsumeGrantResult {
  consumed: boolean;
  sessionId?: string;
  expiresAt?: string;
  reason?: string;
  replayDetected?: boolean;
}

export interface OwnerSessionStore {
  /**
   * Consume an owner authorization grant and create a new session.
   * Atomically checks for replay and inserts session + consumption record.
   * Returns { consumed: false } if the grant was already used.
   */
  consumeGrant(options: ConsumeGrantOptions): Promise<ConsumeGrantResult>;

  /**
   * Retrieve an active session by ID. Returns null if expired or not found.
   */
  getSession(options: { sessionId: string }): Promise<OwnerSession | null>;

  /**
   * Update the session's last_activity_at timestamp to extend its active window.
   */
  updateSessionActivity(options: { sessionId: string }): Promise<boolean>;

  /**
   * Explicitly delete a session (logout).
   */
  deleteSession(options: { sessionId: string }): Promise<boolean>;

  /**
   * Delete expired sessions and old grant consumption records.
   * Safe to call periodically.
   */
  cleanupExpired(): Promise<void>;
}

export function createOwnerSessionStore(options: { pool: unknown }): OwnerSessionStore;
