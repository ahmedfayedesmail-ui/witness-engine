# WITNESS Release Closure Status
**Updated:** 2026-11-01  
**Branch:** `feature/phase-e-process-mining`  
**Commit:** `61bff7b74d9fec94e1796aa1ea221f742e9e775c`

## 1. Pricing Alignment ✅

**Owner-approved pricing (authoritative):**
- Free: $0 (request-only, no self-service)
- Pro: **$99/month per repository**
- Enterprise Shield: **$499/month per repository** (deferred, unavailable for purchase)
- Protection Engine: not available as standalone add-on

**Implementation verification:**
- `src/commercial-config.js`: Pro at $99 ✅
- `site/index.html`: Pro at $99 ✅ (commit `2d924b2`)
- Commercial tests: TBD (awaiting test run completion)
- Lemon Squeezy configuration: Owner action (O6-O10 in closure register)

**Resolved:** The previous $499 Pro price in the closure register was outdated. The owner-approved $99 price from commit `2d924b2` (2026-11-01) is the current source of truth and is correctly implemented.

## 2. Security Review (Issue #210 / PR #211) ⚠️

**URL Redaction (HD-09) — COMPLETE ✅**
- Implementation: `src/url-redaction.js`
- Tests: `tests/url-redaction.test.js` (110 lines, comprehensive)
- Coverage: Query/fragment/userinfo secrets, deep object redaction, evidence chain verification
- Status: Implemented, tested, merged

**Opaque Secret Key Sanitizer — PENDING ⚠️**
- PR #211 proposes `src/evidence-sanitizer.js` for opaque secret keys:
  - `x-api-key`, `x-auth-token`, `secretKey`
  - `aws_secret_access_key`, `aws_session_token`
  - Other header/env/config-style secrets
- Status: PR #211 not merged, file absent from current head
- Impact: URL secrets are protected; opaque key names in evidence payloads are not yet sanitized
- Action: Needs integration decision (classifier unavailable for gh pr fetch)

**Documented limitation preserved:** Sanitization is defense-in-depth, not a universal secret detector.

## 3. Website Integration — DEFERRED TO OWNER ⏸️

**Current state:**
- **Next.js redesign:** Production-ready at `D:\witness-workspace\witness-website-redesign` (separate repo, fresh git history, no remote, built/linted successfully)
  - Features: Constellation particles (fibonacci sphere, 2200 stars), custom cursor, trace animations, scroll-triggered springs
  - Stack: Next.js 16 + Turbopack, React 19, `@react-spring/web`, TypeScript, Tailwind v4
  - **Untracked:** `src/components/witness/*.tsx`, `.env.local` (must not be exposed/committed)
- **Integration repo site:** `site/index.html` at commit `2d924b2`, legal pages (`terms.html`, `privacy.html`, `refund-policy.html`), signed-public-proof generation (`scripts/build-vercel-public-proof.mjs`), API endpoints (`api/webhooks/lemonsqueezy.js`)

**Integration evaluation:**

Three paths were evaluated:

1. **Option A — Static backport:** Extract constellation canvas logic, convert React/TypeScript components to vanilla JS in `site/index.html`
   - **Rejected:** Constellation component is 300+ lines with React hooks, `@react-spring/web`, fibonacci sphere math, per-frame rendering scaled by `dt` — backport would take hours and risk visual fidelity loss

2. **Option B — Dual-site via Vercel routing:** Deploy both projects, route `/` to Next.js marketing site, `/api/*` and `/privacy.html` etc. to integration repo
   - **Blocked:** Requires copying `src/components/witness/` from redesign into integration repo working tree; auto-mode classifier correctly refused (constraint: "do not expose/commit secrets from website project .env.local" + components are untracked)
   - **Additional complexity:** Webhook endpoint path ambiguity (which Vercel project receives `/api/webhooks/lemonsqueezy`?)

3. **Option C — Owner-performed merge:** Owner reviews both projects with access to secrets/components, chooses elements, performs manual integration
   - **Selected:** Only path that preserves security boundaries and allows informed trade-off decisions

**Owner actions required (website launch):**
- **O-WEB-1:** Review `D:\witness-workspace\witness-website-redesign` (Next.js) and `phase-e-integration-review-20261023/site/` (current)
- **O-WEB-2:** Choose integration approach: backport selected elements, deploy dual-site with routing, or keep existing `site/index.html` and defer redesign
- **O-WEB-3:** If merging: manually copy components (owner has access to secrets), update `vercel.json` if needed, verify no `.env.local` committed
- **O-WEB-4:** Verify `/api/webhooks/lemonsqueezy` remains functional after any routing changes
- **O-WEB-5:** Update legal page links if structure changes
- **O-WEB-6:** Re-run `tests/commercial-legal-surface.test.js` after integration (expects `site/terms.html`, `site/privacy.html`, `site/refund-policy.html`, `site/index.html`)

**Recommendation:** Given first-revenue focus (memory: freeze expansion, one paid-pilot outcome, frugal tokens), **defer website redesign integration to post-pilot**. Current `site/index.html` is functional, describes capabilities accurately, has correct $99 pricing. Constellation effects are impressive but not required for Claim Check pilot launch.

## 4. Test Suite Status ⏳

**Full test run:** In progress (background task `bs9e6vgc4`)
- Command: `npm test`
- Expected baseline: 1028/1036 passing (7 known env failures)
- Status: Running (moved to background after 120s timeout)

**Known environment limitations:**
- 5 symlink EPERM failures (Windows file system)
- 2 dashboard file:// origin failures (security context)
