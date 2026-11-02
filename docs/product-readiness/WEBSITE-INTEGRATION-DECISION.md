# WITNESS Website Integration — Final Decision

**Date:** 2026-11-01  
**Decision:** Modified Option A — Deploy Living Trace Next.js with preserved API routes  
**Status:** APPROVED (technical analysis)

---

## Decision Rationale

**User requirement:** "My approved Living Trace design is the intended final production website. Do not postpone it until after launch."

**Technical constraint:** Must preserve:
1. Lemon Squeezy webhook at `/api/webhooks/lemonsqueezy`
2. Signed public proof generation
3. Legal pages and pricing
4. Commercial tests

---

## Selected Approach: Modified Option A

### Architecture

**Root deployment:** Next.js 16 App Router (`D:\witness-workspace\witness-website-redesign`)  
**API routes:** Existing Vercel serverless functions in `api/` (unchanged)  
**Public proof:** Adapt `build-vercel-public-proof.mjs` to write to `public/`  
**Build integration:** Copy required API handlers and proof script into Next.js project

### Why this works

1. **Next.js and Vercel Functions coexist:** Next.js App Router (`app/`) and Vercel Functions (`api/`) deploy together in same project
2. **Proof generation is build-time:** `build-vercel-public-proof.mjs` runs during Vercel build, writes to `public/witness-public-proof.json` which Next.js serves as static
3. **Webhook preserved:** `api/webhooks/lemonsqueezy.js` stays in place, accessible at `/api/webhooks/lemonsqueezy`
4. **No dual sites:** Single deployment, single domain, clean routing

### Implementation Steps

1. **Copy integration repo's API structure to Living Trace:**
   - `api/webhooks/lemonsqueezy.js` → `witness-website-redesign/api/webhooks/`
   - Update imports to reference copied `services/` modules
   
2. **Copy required backend modules:**
   - `services/billing/` (Lemon Squeezy adapter, live runtime)
   - `services/license-authority/` (runtime, key provider)
   - `services/database/` (Supabase client)
   - `src/commercial-config.js` (pricing config)
   - `src/license-authority.js`, `src/license.js` (core contracts)

3. **Adapt proof generation:**
   - Copy `scripts/build-vercel-public-proof.mjs` to Living Trace
   - Change output from `site/witness-public-proof.json` to `public/witness-public-proof.json`
   - Add to `package.json` build script

4. **Copy legal pages:**
   - `site/terms.html`, `site/refund-policy.html` → Next.js routes or public HTML

5. **Verify routing:**
   - `/` → Next.js homepage (Living Trace constellation)
   - `/api/webhooks/lemonsqueezy` → Webhook handler
   - `/witness-public-proof.json` → Static proof from `public/`
   - `/terms`, `/refund-policy` → Legal pages

6. **Test build locally:**
   - `yarn build` succeeds
   - Proof generation runs in build
   - API types check
   - Commercial config aligned

7. **Run commercial tests against Next.js structure:**
   - Adapt tests to check Next.js routes
   - Verify pricing in React components
   - Check metadata

---

## Rejected Alternatives

**Option C (Backport):** Abandons Living Trace Next.js application, contradicts user requirement for production Living Trace deployment.

**Option B (Dual Sites):** Unnecessary complexity when Next.js + Vercel Functions coexist natively.

---

## Risk Assessment

**Low risk:**
- Next.js and Vercel Functions are designed to coexist
- Proof generation is build-time, no runtime dependency
- Webhook handler is self-contained serverless function

**Medium risk:**
- Backend module copy must maintain contract compatibility
- Commercial tests may need route updates

**Mitigation:**
- Incremental copy and test each module
- Preserve exact commercial config
- Run full test suite after integration

---

## Success Criteria

- [ ] Living Trace site builds successfully
- [ ] Webpack/API handler dependencies resolve
- [ ] Proof generation runs in build
- [ ] Webhook accessible at `/api/webhooks/lemonsqueezy`
- [ ] Legal pages accessible
- [ ] Commercial tests pass
- [ ] Local dev server runs
- [ ] Production build generates valid artifacts

---

**Decision authority:** Technical analysis based on user requirement and Vercel/Next.js architecture  
**Implementation:** Incremental, test-driven copy of backend modules  
**Rollback:** Living Trace project is separate, integration repo unchanged until verified
