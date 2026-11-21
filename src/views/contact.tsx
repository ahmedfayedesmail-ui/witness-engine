"use client";

import { FormEvent, useState } from "react";
import { apiFetch, ApiClientError } from "@/lib/api-client";

/**
 * Contact Form View — Leads and inquiries via Resend
 *
 * Includes abuse protection:
 * - Honeypot field (hidden, should stay empty)
 * - Form load timestamp (detects bots filling too fast)
 * - Client-side submission validation
 * - Handles all API error states (400, 422, 429, 502, 503)
 */

export function ContactView() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [formLoadTime] = useState(() => Date.now());

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    setStatus("loading");
    setError(null);

    try {
      // Check honeypot (client-side early detection)
      if (honeypot) {
        console.warn("[contact] Honeypot filled — likely bot");
        throw new Error("Submission rejected");
      }

      const result = await apiFetch<{ received: boolean; id: string }>("/api/contact", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          message,
          honeypot,
          timestamp: formLoadTime,
        }),
      });

      if (result.received) {
        setStatus("success");
        setName("");
        setEmail("");
        setMessage("");
      }
    } catch (err) {
      setStatus("error");

      if (err instanceof ApiClientError) {
        if (err.code === "rate_limit_exceeded") {
          setError("Too many requests. Please try again in a few minutes.");
        } else if (err.code === "spam_detected") {
          setError("Submission rejected. Please try again later.");
        } else if (err.code === "delivery_not_configured") {
          setError("Contact form is currently unavailable. Please try again later.");
        } else {
          setError(err.message || "Failed to send message. Please try again.");
        }
      } else {
        setError("An unexpected error occurred. Please try again.");
      }
    }
  };

  return (
    <div className="contact-page">
      <div className="contact-container">
        <div className="contact-header">
          <h1>Contact WITNESS</h1>
          <p>Request access, ask questions, or discuss your investigation needs.</p>
        </div>

        {status === "success" ? (
          <div className="success-message">
            <p className="success-title">✓ Message sent</p>
            <p>We&apos;ll get back to you soon.</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="contact-form">
            <div className="form-field">
              <label htmlFor="name">Name</label>
              <input
                id="name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                disabled={status === "loading"}
                maxLength={100}
              />
            </div>

            <div className="form-field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={status === "loading"}
                maxLength={254}
              />
            </div>

            <div className="form-field">
              <label htmlFor="message">Message</label>
              <textarea
                id="message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
                disabled={status === "loading"}
                rows={6}
                maxLength={2000}
                minLength={10}
              />
            </div>

            {/* Honeypot field (hidden) */}
            <input
              type="text"
              name="website"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              style={{
                position: "absolute",
                left: "-9999px",
                width: "1px",
                height: "1px",
                opacity: 0,
                pointerEvents: "none",
              }}
              aria-hidden="true"
            />

            {error && (
              <div className="error-message" role="alert">
                {error}
              </div>
            )}

            <button type="submit" disabled={status === "loading"} className="submit-button">
              {status === "loading" ? "Sending..." : "Send message"}
            </button>
          </form>
        )}
      </div>

      <style jsx>{`
        .contact-page {
          min-height: 100vh;
          padding: 120px 20px 80px;
          background: #f3efe7;
        }
        .contact-container {
          max-width: 600px;
          margin: 0 auto;
        }
        .contact-header {
          margin-bottom: 40px;
        }
        .contact-header h1 {
          font-size: 2.5rem;
          margin-bottom: 12px;
          color: #251b2f;
        }
        .contact-header p {
          color: #766d75;
          font-size: 1.125rem;
        }
        .contact-form {
          background: white;
          padding: 40px;
          border-radius: 12px;
          border: 1px solid rgba(37, 26, 48, 0.12);
        }
        .form-field {
          margin-bottom: 24px;
        }
        .form-field label {
          display: block;
          font-weight: 600;
          margin-bottom: 8px;
          color: #251b2f;
          font-size: 0.875rem;
        }
        .form-field input,
        .form-field textarea {
          width: 100%;
          padding: 12px;
          border: 1px solid rgba(37, 26, 48, 0.2);
          border-radius: 4px;
          font-size: 1rem;
          font-family: inherit;
        }
        .form-field input:focus,
        .form-field textarea:focus {
          outline: none;
          border-color: #f18a67;
        }
        .form-field textarea {
          resize: vertical;
          min-height: 120px;
        }
        .submit-button {
          width: 100%;
          padding: 14px;
          background: #251b2f;
          color: white;
          border: none;
          border-radius: 4px;
          font-size: 1rem;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.2s;
        }
        .submit-button:hover:not(:disabled) {
          background: #3b2b45;
          transform: translateY(-1px);
        }
        .submit-button:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .error-message {
          padding: 12px;
          background: #fef2f2;
          border: 1px solid #fca5a5;
          border-radius: 4px;
          color: #991b1b;
          margin-bottom: 20px;
          font-size: 0.875rem;
        }
        .success-message {
          background: white;
          padding: 60px 40px;
          border-radius: 12px;
          text-align: center;
          border: 1px solid rgba(37, 26, 48, 0.12);
        }
        .success-title {
          font-size: 1.5rem;
          font-weight: 600;
          color: #059669;
          margin-bottom: 12px;
        }
      `}</style>
    </div>
  );
}
