/**
 * Contact Route Handler Tests — Real Handler Execution
 *
 * Imports and invokes the actual exported POST handler from
 * src/app/api/contact/route.ts via the contact-loader.mjs loader which:
 *   - Resolves @/ aliases
 *   - Strips TypeScript types inline (Node 24 native)
 *   - Redirects `@/env` → tests/mocks/env.mjs
 *   - Redirects `resend` → tests/mocks/resend.mjs
 *
 * No real email is ever sent; no real Resend API key is used.
 */

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
// NextRequest is provided by our mock via the contact-loader.mjs rewrite.
// We import it from the mock directly so the entry-point static import
// does not try to resolve "next/server" before the loader fires.
import { NextRequest } from "./mocks/next-server.mjs";

// Import the actual exported POST handler dynamically so the loader's
// resolve() hook fires for the @/ alias and all its transitive dependencies.
let POST;
before(async () => {
  const mod = await import("@/app/api/contact/route");
  POST = mod.POST;
});

// ── helpers ────────────────────────────────────────────────────────────────

// Auto-incrementing counter so each test call gets a unique IP by default,
// preventing bleed-over from the in-memory rate limiter.
let _ipCounter = 1;

function makeRequest(body, headers = {}, options = {}) {
  // Use a unique IP per call via __testIpOverride for test isolation,
  // unless explicitly overridden via options.testIp
  const testIp = options.testIp ?? `10.255.${Math.floor(_ipCounter / 256)}.${_ipCounter++ % 256}`;
  const req = new NextRequest("http://localhost:3000/api/contact", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    __testIpOverride: testIp,
  });
  return req;
}

/** Configured environment (all three vars present). */
const FULL_ENV = {
  RESEND_API_KEY: "test_key_notreal",
  WITNESS_CONTACT_EMAIL_FROM: "WITNESS <noreply@witness.dev>",
  WITNESS_CONTACT_EMAIL_TO: "team@witness.dev",
};

/** Valid submission that passes all validation and spam checks. */
const VALID_BODY = {
  name: "Alice Tester",
  email: "alice@example.com",
  message: "I would like to learn more about WITNESS for our engineering team.",
  honeypot: "",
  timestamp: Date.now() - 8000, // 8 s ago — well past the 3-second minimum
};

// ── setup ─────────────────────────────────────────────────────────────────

before(() => {
  // Each test sets its own __resendHandler; this ensures a missing setup is
  // caught as a test error rather than silently succeeding.
  globalThis.__serverEnv = { ...FULL_ENV };
  globalThis.__resendHandler = () => {
    throw new Error("Test did not configure __resendHandler");
  };
});

beforeEach(() => {
  // Reset to full config; individual tests override as needed.
  globalThis.__serverEnv = { ...FULL_ENV };
});

// ── tests ──────────────────────────────────────────────────────────────────

describe("POST /api/contact — real handler execution", () => {
  // ── 1. Successful delivery ──────────────────────────────────────────────
  describe("1. Successful delivery (mocked provider)", () => {
    it("returns 200 with { data: { received, id } } when Resend accepts", async () => {
      globalThis.__resendHandler = () => ({
        data: { id: "msg_abc123" },
        error: null,
      });

      const res = await POST(makeRequest(VALID_BODY));
      const body = await res.json();

      assert.strictEqual(res.status, 200);
      assert.ok("data" in body, "envelope has data key");
      assert.strictEqual(body.data.received, true);
      assert.strictEqual(body.data.id, "msg_abc123");
    });

    it("forwards the correct fields to Resend", async () => {
      let captured = null;
      globalThis.__resendHandler = (payload) => {
        captured = payload;
        return { data: { id: "msg_xyz" }, error: null };
      };

      await POST(makeRequest(VALID_BODY));

      assert.ok(captured, "Resend was called");
      assert.strictEqual(captured.to, FULL_ENV.WITNESS_CONTACT_EMAIL_TO);
      assert.strictEqual(captured.from, FULL_ENV.WITNESS_CONTACT_EMAIL_FROM);
      assert.strictEqual(captured.replyTo, VALID_BODY.email);
      assert.ok(captured.subject.includes(VALID_BODY.name));
    });
  });

  // ── 2. Missing configuration → 503 ────────────────────────────────────
  describe("2. Missing configuration → 503", () => {
    it("returns 503 when RESEND_API_KEY is missing", async () => {
      globalThis.__serverEnv = { ...FULL_ENV, RESEND_API_KEY: undefined };
      globalThis.__resendHandler = () => { throw new Error("should not be called"); };

      const res = await POST(makeRequest(VALID_BODY));
      const body = await res.json();

      assert.strictEqual(res.status, 503);
      assert.strictEqual(body.error.code, "delivery_not_configured");
    });

    it("returns 503 when WITNESS_CONTACT_EMAIL_FROM is missing", async () => {
      globalThis.__serverEnv = { ...FULL_ENV, WITNESS_CONTACT_EMAIL_FROM: undefined };
      globalThis.__resendHandler = () => { throw new Error("should not be called"); };

      const res = await POST(makeRequest(VALID_BODY));
      const body = await res.json();

      assert.strictEqual(res.status, 503);
      assert.strictEqual(body.error.code, "delivery_not_configured");
    });

    it("returns 503 when WITNESS_CONTACT_EMAIL_TO is missing", async () => {
      globalThis.__serverEnv = { ...FULL_ENV, WITNESS_CONTACT_EMAIL_TO: undefined };
      globalThis.__resendHandler = () => { throw new Error("should not be called"); };

      const res = await POST(makeRequest(VALID_BODY));
      const body = await res.json();

      assert.strictEqual(res.status, 503);
      assert.strictEqual(body.error.code, "delivery_not_configured");
    });

    it("never returns 200 when config is missing", async () => {
      globalThis.__serverEnv = { RESEND_API_KEY: undefined };
      globalThis.__resendHandler = () => { throw new Error("should not be called"); };

      const res = await POST(makeRequest(VALID_BODY));
      assert.notStrictEqual(res.status, 200, "Must not return 200 with missing config");
    });
  });

  // ── 3. Invalid input → 400 ────────────────────────────────────────────
  describe("3. Invalid input → 400", () => {
    it("returns 400 for missing name", async () => {
      globalThis.__resendHandler = () => { throw new Error("should not reach Resend"); };

      const res = await POST(makeRequest({ ...VALID_BODY, name: "" }));
      const body = await res.json();

      assert.strictEqual(res.status, 400);
      assert.strictEqual(body.error.code, "invalid_input");
    });

    it("returns 400 for invalid email", async () => {
      globalThis.__resendHandler = () => { throw new Error("should not reach Resend"); };

      const res = await POST(makeRequest({ ...VALID_BODY, email: "not-an-email" }));
      const body = await res.json();

      assert.strictEqual(res.status, 400);
      assert.strictEqual(body.error.code, "invalid_input");
    });

    it("returns 400 for message under 10 chars", async () => {
      globalThis.__resendHandler = () => { throw new Error("should not reach Resend"); };

      const res = await POST(makeRequest({ ...VALID_BODY, message: "Short" }));
      const body = await res.json();

      assert.strictEqual(res.status, 400);
      assert.strictEqual(body.error.code, "invalid_input");
    });

    it("returns 400 for message over 2000 chars", async () => {
      globalThis.__resendHandler = () => { throw new Error("should not reach Resend"); };

      const res = await POST(makeRequest({ ...VALID_BODY, message: "x".repeat(2001) }));
      const body = await res.json();

      assert.strictEqual(res.status, 400);
      assert.strictEqual(body.error.code, "invalid_input");
    });

    it("includes validation issues in error body", async () => {
      globalThis.__resendHandler = () => { throw new Error("should not reach Resend"); };

      const res = await POST(makeRequest({ ...VALID_BODY, email: "bad" }));
      const body = await res.json();

      assert.strictEqual(res.status, 400);
      assert.ok(Array.isArray(body.error.issues), "issues is an array");
      assert.ok(body.error.issues.length > 0, "has at least one issue");
    });

    it("never returns 200 on invalid input", async () => {
      globalThis.__resendHandler = () => { throw new Error("should not reach Resend"); };

      const res = await POST(makeRequest({ ...VALID_BODY, name: "" }));
      assert.notStrictEqual(res.status, 200);
    });
  });

  // ── 4. Provider rejection → 502 ───────────────────────────────────────
  describe("4. Provider rejection → 502", () => {
    it("returns 502 when Resend returns an error object", async () => {
      globalThis.__resendHandler = () => ({
        data: null,
        error: { message: "Invalid sender address" },
      });

      const res = await POST(makeRequest(VALID_BODY));
      const body = await res.json();

      assert.strictEqual(res.status, 502);
      assert.strictEqual(body.error.code, "delivery_failed");
    });

    it("returns 502 when Resend throws", async () => {
      globalThis.__resendHandler = () => {
        throw new Error("network timeout");
      };

      const res = await POST(makeRequest(VALID_BODY));
      const body = await res.json();

      assert.strictEqual(res.status, 502);
      assert.strictEqual(body.error.code, "delivery_error");
    });

    it("never returns 200 when provider fails", async () => {
      globalThis.__resendHandler = () => ({
        data: null,
        error: { message: "provider down" },
      });

      const res = await POST(makeRequest(VALID_BODY));
      assert.notStrictEqual(res.status, 200, "Must not return 200 on provider failure");
    });
  });

  // ── 5. Spam / bot protection → 422 ────────────────────────────────────
  describe("5. Spam / bot protection → 422", () => {
    it("returns 422 when honeypot field is filled", async () => {
      globalThis.__resendHandler = () => { throw new Error("should not reach Resend"); };

      const res = await POST(makeRequest({ ...VALID_BODY, honeypot: "I am a bot" }));
      const body = await res.json();

      assert.strictEqual(res.status, 422);
      assert.strictEqual(body.error.code, "submission_rejected");
    });

    it("returns 422 when submission is too fast (timestamp < 3s ago)", async () => {
      globalThis.__resendHandler = () => { throw new Error("should not reach Resend"); };

      const tooFast = Date.now() - 1500; // 1.5 s
      const res = await POST(makeRequest({ ...VALID_BODY, timestamp: tooFast }));
      const body = await res.json();

      assert.strictEqual(res.status, 422);
      assert.strictEqual(body.error.code, "submission_rejected");
    });

    it("returns 422 for message with spam patterns", async () => {
      globalThis.__resendHandler = () => { throw new Error("should not reach Resend"); };

      const res = await POST(
        makeRequest({
          ...VALID_BODY,
          message: "BUY VIAGRA ONLINE NOW! Click here: http://a.com http://b.com http://c.com",
        }),
      );
      const body = await res.json();

      assert.strictEqual(res.status, 422);
      assert.strictEqual(body.error.code, "submission_rejected");
    });

    it("does not reveal spam reason to the client", async () => {
      globalThis.__resendHandler = () => { throw new Error("should not reach Resend"); };

      const res = await POST(makeRequest({ ...VALID_BODY, honeypot: "filled" }));
      const body = await res.json();

      assert.ok(!body.error.message.includes("honeypot"), "reason not revealed");
      assert.ok(!body.error.message.includes("spam"), "reason not revealed");
    });
  });

  // ── 6. Rate limiting → 429 ────────────────────────────────────────────
  describe("6. Rate limiting → 429", () => {
    it("returns 429 after exceeding 3 requests from same IP", async () => {
      globalThis.__resendHandler = () => ({
        data: { id: "msg_rl" },
        error: null,
      });

      // Use a shared IP for this test to verify rate limiting
      const testIp = "10.0.99.1";

      // Drain the 3-request window.
      for (let i = 0; i < 3; i++) {
        await POST(makeRequest(VALID_BODY, {}, { testIp }));
      }

      // 4th request from same IP must be rate-limited.
      const res = await POST(makeRequest(VALID_BODY, {}, { testIp }));
      const body = await res.json();

      assert.strictEqual(res.status, 429);
      assert.strictEqual(body.error.code, "rate_limit_exceeded");
    });

    it("allows first 3 requests from same IP", async () => {
      globalThis.__resendHandler = () => ({
        data: { id: "msg_allow" },
        error: null,
      });

      const testIp = "10.0.99.2";

      for (let i = 0; i < 3; i++) {
        const res = await POST(makeRequest(VALID_BODY, {}, { testIp }));
        assert.notStrictEqual(res.status, 429, `request ${i + 1} should not be rate-limited`);
      }
    });

    it("different IPs are tracked independently", async () => {
      globalThis.__resendHandler = () => ({
        data: { id: "msg_ind" },
        error: null,
      });

      // Exhaust IP A
      const ipA = "10.0.99.3";
      for (let i = 0; i < 3; i++) {
        await POST(makeRequest(VALID_BODY, {}, { testIp: ipA }));
      }

      // IP B is unaffected
      const ipB = "10.0.99.4";
      const res = await POST(makeRequest(VALID_BODY, {}, { testIp: ipB }));
      assert.notStrictEqual(res.status, 429, "IP B should not be rate-limited");
    });
  });

  // ── 7. No false success responses ────────────────────────────────────
  describe("7. No false success responses", () => {
    const badScenarios = [
      { label: "missing api key",        env: { ...FULL_ENV, RESEND_API_KEY: undefined } },
      { label: "missing from address",   env: { ...FULL_ENV, WITNESS_CONTACT_EMAIL_FROM: undefined } },
      { label: "missing to address",     env: { ...FULL_ENV, WITNESS_CONTACT_EMAIL_TO: undefined } },
    ];

    for (const { label, env } of badScenarios) {
      it(`returns non-200 for ${label}`, async () => {
        globalThis.__serverEnv = env;
        globalThis.__resendHandler = () => { throw new Error("unreachable"); };

        const res = await POST(makeRequest(VALID_BODY));
        const body = await res.json();

        assert.notStrictEqual(res.status, 200, `${label}: must not return 200`);
        assert.ok("error" in body, `${label}: must have error envelope`);
        assert.ok(!("data" in body), `${label}: must not have data envelope`);
      });
    }
  });
});
