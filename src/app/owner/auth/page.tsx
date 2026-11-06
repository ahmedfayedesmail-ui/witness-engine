import { redirect } from "next/navigation";

/**
 * Owner Authentication Entry Point
 *
 * In production, this page:
 * 1. Receives a signed one-time grant from the owner's authorization tool
 * 2. Validates the grant signature against trust roots
 * 3. Atomically consumes the grant and creates a session in PostgreSQL
 * 4. Sets a secure HttpOnly cookie
 * 5. Redirects to the dashboard
 *
 * The grant is consumed durably to prevent replay attacks across serverless instances.
 */

export default async function OwnerAuthPage({
  searchParams,
}: {
  searchParams: Promise<{ grant?: string }>;
}) {
  const params = await searchParams;
  const { grant } = params;

  if (!grant) {
    return (
      <div
        style={{
          fontFamily: "system-ui, sans-serif",
          maxWidth: "600px",
          margin: "4rem auto",
          padding: "2rem",
          textAlign: "center",
        }}
      >
        <h1 style={{ fontSize: "1.75rem", marginBottom: "1rem" }}>Owner Authentication</h1>
        <p style={{ color: "#666", marginBottom: "2rem" }}>
          Access the WITNESS Owner Dashboard with a signed authorization grant.
        </p>
        <div
          style={{
            background: "#f9f9f9",
            border: "1px solid #e0e0e0",
            borderRadius: "8px",
            padding: "1.5rem",
            textAlign: "left",
          }}
        >
          <h3 style={{ marginTop: 0, fontSize: "1.1rem" }}>Production Requirements</h3>
          <ul style={{ paddingLeft: "1.5rem" }}>
            <li>Generate a signed grant with the owner authorization tool</li>
            <li>Include the grant as ?grant=... in the URL</li>
            <li>Grant must be signed by a trusted owner key</li>
            <li>Grant can only be used once (replay prevention)</li>
          </ul>
        </div>
      </div>
    );
  }

  // Production implementation:
  // 1. Verify grant signature against owner public keys
  // 2. Parse grant claims (subject, scopes, kid, nonce, exp)
  // 3. Check expiration
  // 4. Atomically consume grant in PostgreSQL (services/license-authority/owner-session-store.js)
  // 5. Set HttpOnly, Secure, SameSite=Lax cookie
  // 6. Redirect to /owner

  return (
    <div
      style={{
        fontFamily: "system-ui, sans-serif",
        maxWidth: "600px",
        margin: "4rem auto",
        padding: "2rem",
        textAlign: "center",
      }}
    >
      <h1 style={{ fontSize: "1.75rem", marginBottom: "1rem" }}>Authentication Blocked</h1>
      <p style={{ color: "#666" }}>
        Grant validation and session creation require PostgreSQL connection and Applied Authority
        migrations.
      </p>
      <p style={{ marginTop: "1.5rem" }}>
        <strong>Grant received:</strong> {grant.slice(0, 32)}...
      </p>
      <div
        style={{
          marginTop: "2rem",
          background: "#fff3cd",
          border: "1px solid #ffc107",
          borderRadius: "8px",
          padding: "1rem",
        }}
      >
        Database configuration required to proceed.
      </div>
    </div>
  );
}
