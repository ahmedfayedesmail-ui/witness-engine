"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function OwnerLogin() {
  const router = useRouter();
  const [grant, setGrant] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/owner/auth/consume-grant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grant }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Authentication failed");
      }

      router.push("/owner");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="owner-login">
      <div className="login-card">
        <h1>WITNESS Owner Dashboard</h1>
        <p className="subtitle">License Authority Access</p>

        <form onSubmit={handleSubmit}>
          <label htmlFor="grant">Authorization Grant</label>
          <textarea
            id="grant"
            value={grant}
            onChange={(e) => setGrant(e.target.value)}
            placeholder="Paste your owner authorization grant JSON here"
            rows={8}
            required
            disabled={loading}
          />

          {error && <div className="error">{error}</div>}

          <button type="submit" disabled={loading || !grant.trim()}>
            {loading ? "Authenticating..." : "Authenticate"}
          </button>
        </form>

        <div className="help">
          <p>Generate an authorization grant using:</p>
          <code>witness-auth grant --scope owner:read</code>
        </div>
      </div>

      <style jsx>{`
        .owner-login {
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          background: #05070c;
          padding: 2rem;
        }

        .login-card {
          width: 100%;
          max-width: 600px;
          background: #0f131c;
          border: 1px solid #1e2636;
          border-radius: 12px;
          padding: 2.5rem;
        }

        .login-card h1 {
          font-size: 1.75rem;
          font-weight: 700;
          color: #ffffff;
          margin-bottom: 0.5rem;
        }

        .subtitle {
          color: #8d95a0;
          margin-bottom: 2rem;
          font-size: 0.875rem;
        }

        form {
          display: flex;
          flex-direction: column;
          gap: 1rem;
        }

        label {
          font-size: 0.875rem;
          font-weight: 600;
          color: #d4d8dd;
        }

        textarea {
          width: 100%;
          background: #161d2b;
          border: 1px solid #1e2636;
          border-radius: 8px;
          padding: 1rem;
          color: #d4d8dd;
          font-family: "Courier New", monospace;
          font-size: 0.8rem;
          line-height: 1.5;
          resize: vertical;
        }

        textarea:focus {
          outline: none;
          border-color: #6ee7b7;
        }

        textarea:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        button {
          background: #6ee7b7;
          color: #05070c;
          border: none;
          border-radius: 8px;
          padding: 0.875rem 1.5rem;
          font-size: 0.875rem;
          font-weight: 600;
          cursor: pointer;
          transition: background 0.2s;
        }

        button:hover:not(:disabled) {
          background: #5cd4a1;
        }

        button:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .error {
          padding: 0.875rem;
          background: rgba(255, 107, 107, 0.1);
          border: 1px solid rgba(255, 107, 107, 0.3);
          border-radius: 8px;
          color: #ff6b6b;
          font-size: 0.875rem;
        }

        .help {
          margin-top: 2rem;
          padding-top: 2rem;
          border-top: 1px solid #1e2636;
        }

        .help p {
          font-size: 0.875rem;
          color: #8d95a0;
          margin-bottom: 0.5rem;
        }

        .help code {
          display: block;
          background: #161d2b;
          border: 1px solid #1e2636;
          border-radius: 8px;
          padding: 0.75rem 1rem;
          font-family: "Courier New", monospace;
          font-size: 0.8rem;
          color: #6ee7b7;
        }
      `}</style>
    </div>
  );
}
