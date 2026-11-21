import crypto from 'node:crypto';

export function createOwnerSessionStore({ pool }) {
  return Object.freeze({
    async consumeGrant({ grantId, subject, scopes, kid, nonce, ipAddress, userAgent }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Check if grant already consumed (replay protection)
        const existing = await client.query(
          'SELECT grant_id FROM witness_owner_grant_consumption WHERE grant_id = $1',
          [grantId]
        );

        if (existing.rows.length > 0) {
          await client.query('ROLLBACK');
          return { consumed: false, reason: 'GRANT_ALREADY_CONSUMED', replayDetected: true };
        }

        // Create session
        const sessionId = 'sess_' + crypto.randomBytes(16).toString('hex');
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

        await client.query(
          `INSERT INTO witness_owner_dashboard_sessions
           (session_id, grant_id, subject, scopes, kid, nonce, expires_at, user_agent, ip_address)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [sessionId, grantId, subject, JSON.stringify(scopes), kid, nonce, expiresAt, userAgent, ipAddress]
        );

        // Mark grant as consumed
        await client.query(
          `INSERT INTO witness_owner_grant_consumption
           (grant_id, subject, scopes, kid, nonce, ip_address, user_agent)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [grantId, subject, JSON.stringify(scopes), kid, nonce, ipAddress, userAgent]
        );

        await client.query('COMMIT');
        return { consumed: true, sessionId, expiresAt: expiresAt.toISOString() };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },

    async getSession({ sessionId }) {
      const result = await pool.query(
        `SELECT session_id, grant_id, subject, scopes, kid, nonce, created_at, expires_at, last_activity_at
         FROM witness_owner_dashboard_sessions
         WHERE session_id = $1 AND expires_at > now()`,
        [sessionId]
      );

      if (result.rows.length === 0) return null;

      const row = result.rows[0];
      return {
        sessionId: row.session_id,
        grantId: row.grant_id,
        subject: row.subject,
        scopes: row.scopes,
        kid: row.kid,
        nonce: row.nonce,
        createdAt: row.created_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
        lastActivityAt: row.last_activity_at.toISOString()
      };
    },

    async updateSessionActivity({ sessionId }) {
      const result = await pool.query(
        `UPDATE witness_owner_dashboard_sessions
         SET last_activity_at = now()
         WHERE session_id = $1 AND expires_at > now()
         RETURNING session_id`,
        [sessionId]
      );
      return result.rowCount > 0;
    },

    async deleteSession({ sessionId }) {
      const result = await pool.query(
        'DELETE FROM witness_owner_dashboard_sessions WHERE session_id = $1',
        [sessionId]
      );
      return result.rowCount > 0;
    },

    async cleanupExpired() {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Delete expired sessions older than 1 day
        await client.query(
          "DELETE FROM witness_owner_dashboard_sessions WHERE expires_at < now() - interval '1 day'"
        );

        // Delete old grant consumption records (older than 7 days)
        await client.query(
          "DELETE FROM witness_owner_grant_consumption WHERE consumed_at < now() - interval '7 days'"
        );

        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
  });
}
