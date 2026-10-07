# WITNESS Public Checkout Security Contract v1

## Purpose
This document defines the security boundary for the public paid-checkout path. It is a release contract, not a statement that live billing is already enabled.

## Customer flow
1. Customer selects a paid WITNESS plan and enters email + GitHub repository.
2. WITNESS issues a short-lived repository challenge.
3. The customer places the exact challenge file in the public repository.
4. WITNESS verifies the file through the GitHub public Contents API and produces a repository-binding observation.
5. WITNESS creates a short-lived, durable prepared activation and a pending Authority license.
6. WITNESS creates the Lemon Squeezy checkout using a server-resolved store/variant and immutable correlation metadata.
7. The browser is redirected to the provider-hosted checkout using a fixed HTTPS return URL.
8. Payment does not activate entitlement by itself; only a verified provider webhook may cross the Authority activation boundary.
9. Authority signs the customer license.
10. Fulfillment sends the exact signed witness-license.json attachment through the configured delivery provider.
11. The customer email may include a secure download page link. The download token is signed, time-limited, repository/customer/license/activation-bound, and never contains a private credential.
12. Download is permitted only when the durable fulfillment record and current Authority state still agree.

## Non-negotiable security boundaries

### Repository binding
Public checkout accepts only normalized GitHub HTTPS repository URLs.

The current public verification mechanism proves control of a **public** repository by requiring a customer-controlled file containing the exact issued nonce and repository binding.

Private repositories are intentionally outside this contract until a separate authenticated proof mechanism is implemented and measured. The system must not describe private-repository checkout as supported merely because a GitHub URL was entered.

### Plan and add-on authority
The browser never chooses a raw provider variant ID.

Paid plan names and add-ons are checked against src/commercial-config.js. Protection Engine is accepted only with Enterprise Shield.

### Idempotency
Activation identity is deterministic for the customer/repository/plan/add-ons and the caller-supplied idempotency key.

Prepared activation records have a bounded lifetime.

Provider checkout creation uses a durable claim so concurrent requests cannot create multiple provider checkouts for one activation. An exact replay returns the already-created checkout; a conflicting reuse fails closed.

### Browser trust
Browser return parameters are not entitlement evidence.

The completion page explicitly states that entitlement is activated only after authenticated provider webhook processing.

### Redirect security
Customer return URLs are fixed to:

https://<configured-site-origin>/checkout/complete

The public API rejects cross-origin browser requests and rejects non-HTTPS public site configuration.

### Token security
Checkout repository challenges and customer license-download tokens are HMAC authenticated with server-side secrets of at least 32 UTF-8 bytes.

Download tokens are bounded by an expiry and include activation, license, customer, repository and purpose claims.

The customer download link uses a URL fragment so the token is removed from the visible address bar immediately after page load. The page also sets Referrer-Policy: no-referrer.

### Rate limiting
The public API has bounded, server-side rate-limit checks for challenge issuance, repository verification, checkout initiation, and license download/status.

The current limiter is process-local defense-in-depth. It must not be represented as a complete distributed abuse-prevention system for a multi-instance deployment.

### Secrets
Live activation requires an explicit confirmation token and the complete live configuration.

Required secrets include Lemon Squeezy API and webhook credentials, Resend API credential, Authority database/key configuration, checkout challenge secret, and license download secret.

Safe live-configuration summaries must never return provider credentials or private key material.

## Current operational gate
The public checkout endpoints intentionally fail closed with 503 until the complete live activation gate is satisfied.

The sales page should remain conservative until:
- live Lemon Squeezy checkout evidence exists,
- authenticated webhook fulfillment is observed,
- Resend sender/receipt is verified,
- support mailbox routing is verified,
- customer download is verified,
- cancellation/refund behavior is verified,
- production deployment is promoted from a tested release candidate.

## Evidence required before public enablement
A release candidate is not commercially proven merely because local tests pass.

Before enabling customer-facing paid checkout, capture a controlled real-world evidence chain containing:

repository verification -> prepared activation -> provider checkout -> real payment -> authenticated webhook -> Authority fulfillment -> signed license -> Resend acceptance/receipt -> customer download -> replay/idempotency evidence

Cancellation and refund evidence must also be recorded against the same controlled test identity.

## Supportability
Customer-facing email should expose plan, repository, license ID, validity and support contact without exposing raw signed JSON in the visible body.

The attachment remains the authoritative machine-readable artifact. The customer page provides a human-readable confirmation and a secure download action.

## Compatibility boundary
This contract is for the current measured WITNESS web/public checkout envelope. It does not create a universal claim for all frameworks, private repositories, native apps, human-only authentication gates, CAPTCHA, OTP, MFA or passkeys.

Those boundaries must remain represented by the compatibility certification evidence and not be widened by marketing copy.
