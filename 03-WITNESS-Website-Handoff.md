# WITNESS Marketing Website — Claude Implementation Handoff

**Visual reference:** https://designobo.com/projects/233?screens=2399  
**Design workspace:** https://designobo.com/projects/233  
**Project:** WITNESS — Independent Website Concept (Designobo project 233)  
**Screen:** `home.html`  
**Status:** Full long-form marketing-site concept. Desktop and mobile browser checks passed without load errors.

## Objective

Update the existing public WITNESS marketing website to match the Designobo reference. The target is a premium international B2B software site that communicates WITNESS as a behavioral investigation and evidence layer for software. It must feel authoritative and engineering-led, not like a generic AI landing page.

The Designobo prototype is the visual source of truth. Use the URL above to inspect the page and animations.

## Critical scope boundary

Only modify the existing public marketing website surface after locating it in the repository.

Do **not** modify:
- WITNESS engine, CLI, scanner internals or product workflows.
- API contracts, database schemas or migrations.
- Supabase / License Authority, authentication, RLS or entitlements.
- Billing, payment providers, checkout or licensing.
- CI workflows, test fixtures, release configuration or deployment settings.

Do not run CI, create commits, push branches, deploy, change DNS or alter Vercel settings. Stop after preparing the website changes and report the exact files changed. If a requested detail requires a product, billing, database, auth, licensing or engine change, stop and report it instead of changing those areas.

Do not invent customer logos, testimonials, performance metrics, integrations, certifications, uptime claims, production monitoring, session replay or OTLP support. The workspace shown in the prototype uses sample data and is not connected to live WITNESS data.

WITNESS is authorization-first: only repositories and environments the customer owns or is explicitly authorized to assess may be inspected.

## Brand and visual system

Use the approved WITNESS “Behavioral Trace” identity:
- Deep aubergine / plum: approximately `#251A30`.
- Warm ivory: approximately `#F3EFE7`.
- Restrained evidence orange: approximately `#F18A67`.
- Typography: Manrope for UI/body, DM Serif Display for selected editorial emphasis, IBM Plex Mono for trace IDs, timestamps and technical labels.
- Logo: open geometric trace/path ending in one orange evidence point.
- Layout: generous whitespace, deliberate editorial hierarchy, thin borders, modest corner radii, crisp product surfaces.

Avoid AI starbursts, ornamental W monograms, neon cyberpunk effects, excessive gradients, generic glassmorphism, waveform/equalizer graphics, audio bars, fake terminal walls and decorative noise.

## Hero animation — WITNESS visual signature

Preserve the cinematic hero shown in the reference:

1. One readable, continuous investigation path, drawn as a clean curved route.
2. One bright orange evidence point travels along that route with a visible luminous tail.
3. A circular searchlight/radar lens rotates around the evidence point, with visible sweep-sector edges and concentric focus rings.
4. A subtle connected network sits behind the route but remains secondary.
5. The evidence card and investigation readout cycle through four illustrative phases: observing → divergence → correlating → proof ready.
6. The overall impression is forensic, precise, serious and authoritative.

**Explicit rejection:** Do not reintroduce the “LIVE SIGNAL FEED” panel, moving bar chart, audio waveform or equalizer-like visual. The owner explicitly disliked that direction. Do not replace the single readable route with a chaotic web of unrelated branches.

Keep animation performant and responsive; pause when the tab is hidden and respect `prefers-reduced-motion`. Keep mobile headline and CTAs unobstructed.

## Full-page information architecture

Recreate the complete page from header through footer in this order:

1. **Header / navigation** — WITNESS logo; Why WITNESS, Capabilities, How it works, Product view, Pricing, FAQ; request-access CTA. Mobile navigation must work.
2. **Cinematic hero** — “Software leaves a trail. WITNESS finds the truth.” Supporting copy: “Follow behavior across real journeys, expose the moment a system diverges, and connect every finding back to the evidence that explains it.” Primary CTA: Enter the investigation. Secondary CTA: See how it works.
3. **Question strip + motion rail** — what really happened, where behavior diverged, what can be proven; slow capability marquee.
4. **Problem framing** — fragmented signals, hidden behavior, false confidence. No fabricated customer stories or metrics.
5. **How it works** — five stages: Ingest → Map → Explore → Prove → Govern.
6. **Capabilities** — six areas:
   - Full, focused and change-aware scanning.
   - Persona and journey analysis.
   - Behavior graph across routes, states and transitions.
   - Contradiction and business-truth checks.
   - Evidence bundles and baseline comparisons.
   - Release gates / Sentinel workflows and SARIF-oriented outputs.
   Describe only capabilities supported by the existing product. Do not present roadmap-only features as complete.
7. **Interactive workspace preview** — tabs for Journeys, Evidence and Contradictions. Label the data as illustrative sample data; no live connection is implied.
8. **Evidence-first section** — source → state → proof → decision. Emphasize traceability and reviewability, not unsupported promises.
9. **Use cases** — incident investigation, understanding change impact, and evidence-led release review.
10. **Pricing** — exact rules below.
11. **FAQ** — what WITNESS is, how it differs from live monitoring/session replay, Pro inclusions, authorization boundaries, Enterprise availability and whether demo data is live.
12. **Final CTA and footer** — focused request-access action, brand signature and navigation.

## Pricing — owner-approved public display

The page must show **three distinct pricing cards**: Free, Pro, and Enterprise Shield. The earlier HTML reference only displayed Pro as a full card and Enterprise as a small note; that is incomplete and must be upgraded.

- **WITNESS Free: $0.** Show as a real plan card, clearly labelled **Request-only**. There is no self-service signup or checkout. The CTA should open the real contact/request-access form; do not promise unverified features.
- **WITNESS Pro: $99 / month / repository.** Show clearly as the available paid plan. The plan display may include full, focused and change-aware scans; journey analysis; persona-aware exploration; evidence bundles; contradiction checks; and release-governance workflows only after confirming exact entitlements from the existing commercial configuration.
- **WITNESS Enterprise Shield:** Show as its own card, clearly labelled **In development** and **Not available for purchase**. It is deferred. Do not publish a price, checkout, purchase CTA, or language implying availability. The status control must be non-interactive.
- Desktop: three balanced cards in one row where space allows. Mobile: stack the cards with readable spacing and no horizontal overflow. Keep Pro visually clear as the currently available paid plan without hiding the Free or Enterprise cards.
- Do not change commercial configuration, checkout, licensing or entitlement logic.
- Do not add annual pricing, trials, refund guarantees or other commercial terms unless separately approved.

### Internal pricing guard — not public website copy

Keep the published Pro price fixed at **$99/month/repository**. Do not alter the public price until the owner explicitly reopens the decision after three paying customers; no automatic price change is authorized at that milestone. The owner may privately offer **$19/month** to the first three customers in direct conversations only. This private offer must not appear anywhere in the public website, cards, FAQs, Terms, or marketing copy. Do not add a public $19 tier, coupon promotion, or checkout path, and do not configure new billing/payment behavior for it.

## FAQ / trust language

Keep answers honest:
- WITNESS is a repository-focused behavioral investigation layer.
- This site does not present WITNESS as a generic live website-monitoring or session-replay service.
- Workspace records, IDs and counts are illustrative sample data, not customer results or production measurements.
- Only targets the customer owns or has explicit permission to assess may be inspected.
- Free is displayed at $0 and is request-only, with no self-service signup or checkout.
- Pro is displayed at $99/month/repository.
- Enterprise Shield has its own visible card, is in development, and is unavailable for purchase; it has no displayed price or checkout.

## Interaction and motion

- Smooth anchor navigation and responsive menu.
- Scroll progress indicator.
- Section reveals; do not leave content invisible if JavaScript fails.
- Workspace tabs update the displayed sample metrics and evidence rows.
- Native accessible FAQ accordion.
- Deliberate hover states and subtle pointer response on desktop hero.
- Respect reduced-motion settings, keyboard focus, color contrast and mobile tap target size.
- Ensure full-page screenshots show all sections; scroll-triggered reveals must not make off-screen content appear permanently blank in capture/export workflows.

## Production placeholders to verify

The prototype currently uses `hello@witness-engine.com` in contact links as a visual placeholder. **Verify the real owner-approved contact address or connect the approved lead-capture endpoint before production.** Do not assume the mailbox exists.

Before publishing:
- Confirm each advertised Pro entitlement against the actual product.
- Confirm the CTA destination and onboarding flow.
- Confirm real privacy, terms, security and contact destinations.
- Keep sample-data labels visible anywhere illustrative records appear.

## Instructions for Claude

1. Inspect the existing repository and identify the current marketing website entry point, framework and build conventions.
2. Compare the existing website with the Designobo reference before editing: https://designobo.com/projects/233?screens=2399
3. Implement the site within the existing marketing website architecture; avoid unnecessary framework migration.
4. Keep all changes isolated to the public marketing website. Do not touch product, engine, CLI, database, auth, security, billing, licensing, entitlement, CI or release files.
5. Preserve the approved WITNESS identity and display all three owner-approved plan cards: Free $0/request-only, Pro $99/month/repository, and Enterprise Shield in development/unavailable for purchase with no price or checkout.
6. Do not run CI, commit, push or deploy.
7. Return a report listing files changed, placeholders requiring owner input and desktop/mobile screenshots. Stop for owner review before any deployment.

## Definition of done

The entire public website—from hero through footer—matches the reference; pricing and FAQ are present; the signature route/evidence-point/searchlight motion is preserved; navigation and demo interactions work; mobile is polished; reduced-motion support exists; sample data and authorization limits are explicit; no unsupported product/customer/performance claims are added; and no non-website WITNESS files are changed.
