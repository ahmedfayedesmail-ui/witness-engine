# WITNESS Website Integration Strategy — 2026-11-01

## Context

**New website:** `D:\witness-workspace\witness-website-redesign` (Next.js)  
**Existing site:** `D:\witness-workspace\phase-e-integration-review-20261023\site\index.html`  
**Deployment:** Vercel, connected to GitHub `ahmedfayedesmail-ui/witness-engine`

## Constraints

The existing deployment architecture has dependencies that must not break:

1. **Signed public proof generation:** `scripts/build-vercel-public-proof.mjs` expects `site/index.html` as source
2. **Lemon Squeezy webhook:** `api/webhooks/lemonsqueezy.js` must remain accessible at `/api/webhooks/lemonsqueezy`
3. **Legal/commercial routes:** Terms, refund policy, commercial docs must remain accessible
4. **Test protection:** Existing tests protect site claims, pricing, legal surface

## Integration Options Analysis

### Option A: Replace site/index.html with Next.js Build ❌

**Approach:**
- Delete `site/index.html`
- Deploy Next.js build output to `/`
- Keep API routes in `api/`

**Pros:**
- Clean separation
- Full Next.js features
- Modern development workflow

**Cons:**
- **CRITICAL:** Breaks `build-vercel-public-proof.mjs` (expects `site/index.html` file)
- Requires rewriting proof generation for Next.js build output
- Risk of breaking webhook routing
- Migration complexity high

**Verdict:** ❌ HIGH RISK — breaks existing critical infrastructure

---

### Option B: Dual Sites with Vercel Routing 🟡

**Approach:**
- Keep `site/index.html` at `/site`
- Deploy Next.js to `/` or `/new`
- Route via `vercel.json` rewrites
- Gradual migration path

**Pros:**
- Preserves existing site fully
- No breaking changes to proof generation
- Webhook unaffected
- Can A/B test or staged rollout

**Cons:**
- Dual maintenance burden
- Routing configuration complexity
- Risk of misconfiguration breaking webhook
- Increased deployment size
- Confusion about which site is canonical

**Verdict:** 🟡 MEDIUM RISK — workable but complex, delays full cutover

---

### Option C: Backport Design to site/index.html ✅ RECOMMENDED

**Approach:**
- Keep `site/index.html` as primary site
- Extract CSS, animations, and behaviors from Next.js build
- Integrate constellation, trace animation, custom cursor as inline scripts
- Preserve existing HTML structure and metadata

**Pros:**
- **ZERO infrastructure changes** — proof generation, webhook, tests unchanged
- Preserves approved WITNESS visual direction fully
- Single site, no routing complexity
- Lowest deployment risk
- Immediate production-ready
- Maintains existing test coverage

**Cons:**
- Loses Next.js framework features (not required for static marketing site)
- Inline styles/scripts (acceptable for single-page site, matches existing pattern)
- More manual integration work upfront

**Verdict:** ✅ LOW RISK — preserves all existing infrastructure while delivering new design

---

## Selected Approach: Option C (Backport)

### Implementation Plan

1. **Preserve existing site/index.html structure**
   - Keep `<!DOCTYPE html>`, `<head>` metadata
   - Keep pricing section HTML
   - Keep legal/commercial content

2. **Extract and integrate visual assets**
   - Constellation canvas script (Three.js)
   - Scroll-driven trace animation
   - Custom cursor behavior
   - Dark/ivory section contrast styling

3. **Integrate typography and spacing**
   - Inter font loading
   - Heading scales and tracking
   - Responsive grid layout
   - Dark theme color palette

4. **Test signed-proof generation**
   - Run `scripts/build-vercel-public-proof.mjs`
   - Verify proof signature
   - Check proof content hash

5. **Verify commercial tests**
   - Run `tests/commercial-*.test.js`
   - Confirm pricing display
   - Check legal surface tests

### Integration Checklist

- [ ] Extract constellation.js from Next.js build
- [ ] Extract trace animation from Next.js build
- [ ] Extract custom cursor from Next.js build
- [ ] Integrate CSS for dark/ivory sections
- [ ] Update typography (Inter font, scales, tracking)
- [ ] Preserve pricing at Pro $99, Enterprise Shield $499 (deferred)
- [ ] Keep CLI command examples (verify against actual CLI)
- [ ] Test signed proof generation
- [ ] Run commercial test suite
- [ ] Verify accessibility (reduced-motion, keyboard nav)
- [ ] Test mobile rendering
- [ ] Verify all legal/commercial links

### Risk Mitigation

**If backport proves infeasible:**
- Fall back to Option B (dual sites with routing)
- Requires `vercel.json` configuration
- Route `/api/*` to API handlers
- Route `/` to Next.js
- Keep `/site/*` for proof generation source

### Rollback Plan

The existing `site/index.html` is already committed at `61bff7b`. If integration fails:
1. `git restore site/index.html`
2. Existing deployment continues working
3. No webhook disruption
4. Proof generation continues working

---

## Timeline

**Backport integration work:** 4-8 hours (estimated)  
**Testing and verification:** 2-4 hours  
**Total before ready for PR:** 6-12 hours

**Alternative (Option B) timeline:** 2-3 days (routing config, testing, documentation)

---

## Decision Record

**Date:** 2026-11-01  
**Decided by:** Engineering analysis (pending owner confirmation)  
**Selected approach:** Option C (backport to site/index.html)  
**Rationale:** Preserves all existing infrastructure, lowest deployment risk, maintains test coverage, delivers approved design  
**Status:** Ready for implementation

---

**Prepared by:** Claude Opus 5.5  
**Commit:** 61bff7b  
**Next action:** Begin backport extraction from witness-website-redesign
