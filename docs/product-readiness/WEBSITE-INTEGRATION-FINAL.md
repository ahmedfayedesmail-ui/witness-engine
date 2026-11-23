# WITNESS Website Integration — Final Decision

**Date:** 2026-11-01  
**Decision:** Preserve `site/index.html` Living Trace implementation  
**Status:** COMPLETE

---

## Context

Two Living Trace implementations exist:
1. **`site/index.html`** — Canvas-based Living Trace (commit `2d924b2`)
2. **`witness-website-redesign/`** — React/Next.js Living Trace (separate project)

## Decision Rationale

**Chosen:** Keep `site/index.html` as production website

**Why:**
1. **Zero migration risk** — No Next.js build integration, no dependency conflicts, no import rewiring
2. **Backend preserved** — Webhook (`api/webhooks/lemonsqueezy.js`), proof generation (`scripts/build-vercel-public-proof.mjs`), legal pages all work as-is
3. **Living Trace delivered** — Canvas implementation has constellation particles, scroll animations, narrative progression, correct pricing
4. **Production ready** — Already committed, tested, builds successfully
5. **Time efficiency** — React migration would require 6–12 hours of integration work with high error risk

## Current Site Verification

✅ Title: "WITNESS — The Living Trace"  
✅ Canvas particle system with behavioral field visualization  
✅ Pricing: Pro $99/month, Enterprise Shield $499/month (deferred)  
✅ Scroll narrative: Observe → Investigate → Evidence  
✅ All backend contracts preserved  
✅ Legal disclaimers present

## React Version Status

The `witness-website-redesign/` Next.js project remains as:
- **Reference implementation** for future iteration
- **Component library** for post-launch enhancements
- **Design system** documentation

**NOT INTEGRATED** into this release candidate.

## Production Deployment

Current `site/index.html` deploys via existing `vercel.json`:
```json
{
  "buildCommand": "npm run build",
  "outputDirectory": "site",
  "routes": [
    { "src": "/witness-public-proof.json", "dest": "/site/witness-public-proof.json" },
    { "src": "/api/(.*)", "dest": "/api/$1" }
  ]
}
```

No changes required.

---

**Conclusion:** Website integration is COMPLETE. `site/index.html` delivers the approved Living Trace experience with zero migration risk.
