# WITNESS — Unified Claude Code Implementation Brief

**This is the controlling instruction file.** It authorizes exactly three workstreams: (1) hosted Owner Dashboard, (2) real Contact Form delivery, and (3) complete marketing website redesign. Do not restart the project or treat this as a website-only task.

## 1. Existing repository and state

Repository: `ahmedfayedesmail-ui/witness-engine`

Existing branch: `release/complete-living-trace-integration`

Last confirmed pushed HEAD: `faccb5f25eb992e308978c1f4a8215475c514470`

Before editing:
- Inspect `pwd`, branch, HEAD, `git status --short --branch`, and the existing diff.
- Preserve all tracked, untracked, staged, and uncommitted work.
- Do not reset, clean, checkout another branch, stash, overwrite, or discard user work.
- Do not create a new branch or clone the repository again.
- If the current state differs from the expected branch/HEAD, inspect and report the difference; continue only in a way that preserves the current work.
- Read the relevant current implementation before deciding what is missing. Do not rebuild completed functionality unnecessarily.

## 2. Instruction precedence and attached reference files

This file governs implementation scope, safety, testing, and delivery.

`03-WITNESS-Website-Handoff.md` is authoritative for the website's approved design direction, visual behavior, information architecture, and content constraints. Its older instruction to modify only the website applies to the design work in Task 3; it does not cancel the explicit authorization for Tasks 1 and 2 in this file. Its older no-commit instruction is superseded by this file's requirement for one local commit after successful verification.

`02-WITNESS-Website-Source.html` is a design/content/interaction reference, not the production app and not a replacement for the repository's existing architecture. Use it to understand the approved look and feel, then implement within the existing website architecture.

Designobo references:
- Main: https://designobo.com/projects/233?screens=2399
- Additional page: https://designobo.com/projects/233/pages/256?screens=2399

Do not follow any older prompt or package that conflicts with this unified brief. Do not silently resolve gaps by inventing production facts.

## 3. Task 1 — Hosted Owner Dashboard

Inspect the existing Next.js Owner Dashboard and Authority/fulfillment implementation. Implement a real hosted dashboard backed by the existing server-side PostgreSQL Authority and fulfillment architecture.

Required functionality:
- Real server-side overview of available Authority and fulfillment records.
- License issuance using existing supported Authority mechanisms.
- Checkout creation using existing supported checkout mechanisms.
- Retry of failed license-email delivery.
- Preserve existing dashboard workflows, authorization scopes, auditability, and transaction boundaries.

Security and architecture requirements:
- Inspect existing Authority transaction, persistence, audit, and authorization mechanisms before modifying them.
- Owner authentication must be signed and validated server-side.
- One-time grants must be durably and atomically consumed, with replay prevention across serverless instances. Do not rely on process memory or local filesystem state.
- Use secure HttpOnly, Secure, and appropriate SameSite cookies.
- Enforce suitable CSRF and Origin protections.
- Keep secrets server-side only. Never expose credentials in browser bundles, logs, screenshots, test output, or commits.
- Do not introduce fake records, demo fallbacks, or simulated success responses into hosted flows.
- Do not weaken authorization scopes or use broad service credentials as a shortcut.
- If a required production table, schema, role, or environment variable is unavailable, return a clear unavailable/error state and document the dependency. Do not pretend the feature is working.

Database restrictions:
- Never execute production DDL or migrations.
- Do not write to production data for testing.
- Do not change production roles, RLS, database credentials, or Supabase settings.
- Inspect existing schema and migration conventions first. Any proposed migration must be tested only against isolated local PostgreSQL.
- Do not assume missing billing or fulfillment tables already exist. Do not apply migrations just to make tests pass.

## 4. Task 2 — Real Contact Form delivery

Inspect the existing `src/app/api/contact/route.ts` and its callers. Remove any behavior that returns success when no delivery provider is configured.

Implement actual server-side delivery using Resend or an explicitly configured upstream provider:
- Use a dedicated recipient setting such as `WITNESS_CONTACT_EMAIL_TO`.
- Require a configured, verified sender identity and provider API key.
- Do not assume `hello@witness-engine.com` exists or is verified.
- Keep provider keys and recipient configuration server-side.
- Validate, normalize, and bound all submitted fields.
- Add proportionate abuse protection and safe error handling.
- Return a clear failure response (for example HTTP 503) when delivery is not configured.
- Return success only after the provider actually accepts the message. Never return a false success.
- Connect all redesigned website contact/request-access forms to this same API; remove placeholder `mailto:` links where the user is expected to submit a lead.

Add focused tests for:
1. Successful mocked provider acceptance.
2. Missing configuration.
3. Provider rejection / upstream failure.
4. Invalid and oversized input.
5. No false success when delivery is unavailable.

Use mocked provider calls; do not send test messages to real recipients. Document the exact environment variables that an owner must configure later. Do not invent the destination email address.

## 5. Task 3 — Complete public marketing website redesign

Implement the complete WITNESS marketing site using the Designobo references and attached HTML/handoff. This is a full website implementation from header through footer, not just a hero mockup. Work within the existing project architecture and preserve required existing public routes and security integrations.

Approved brand:
- Deep aubergine / plum, warm ivory, restrained evidence orange.
- Manrope for UI/body, DM Serif Display for selected editorial emphasis, IBM Plex Mono for technical labels.
- Approved “Behavioral Trace” logo: open geometric trace/path ending in one orange evidence point.
- Serious, premium, engineering-led B2B presentation with generous whitespace, clear hierarchy, restrained borders, and purposeful motion.

Hero signature:
- One readable continuous investigation route.
- A moving orange evidence point with a visible luminous trail.
- A circular rotating searchlight/radar lens and concentric focus rings.
- A subtle connected behavioral network behind the route.
- Four illustrative investigation phases: Observing, Divergence, Correlating, Proof ready.
- Keep headline and CTAs unobstructed, especially on mobile.
- Do NOT add a “LIVE SIGNAL FEED”, moving audio bars, waveform/equalizer graphics, chaotic branching networks, AI starbursts, neon cyberpunk glow, fake terminal walls, or decorative noise.

Build the full page structure:
1. Header/navigation and responsive mobile menu.
2. Cinematic hero.
3. Question strip and restrained capability motion rail.
4. Problem framing.
5. Five-step method: Ingest → Map → Explore → Prove → Govern.
6. Capabilities.
7. Interactive workspace/product preview with tabs for Journeys, Evidence, and Contradictions.
8. Evidence-first explanation.
9. Use cases.
10. Pricing with **three distinct, visible plan cards side by side on desktop and cleanly stacked on mobile: Free, Pro, and Enterprise Shield**. The current reference HTML only shows Pro with Enterprise as a small note; upgrade this section so Free and Enterprise are proper cards too. Preserve their different availability rules: Free is request-only; Pro is available at $99/month/repository; Enterprise is deferred/in development and not purchasable.
11. FAQ.
12. Final CTA and footer.

Content integrity:
- Only describe capabilities supported by the existing product. Do not present roadmap-only features as complete.
- Do not invent customer logos, testimonials, metrics, integrations, certifications, uptime, production monitoring, session replay, OTLP support, or customer outcomes.
- Clearly label all product preview data as illustrative/sample data. Never represent it as live customer or production data.
- Make authorization-first scope explicit: users may assess only repositories/environments they own or are explicitly authorized to assess.
- Ensure contact forms use Task 2's API.
- Preserve required Terms, Privacy, Refund, security, webhook, and other existing public routes/integrations. Do not break an existing webhook or signed-public-proof flow just to replace a frontend.

### Accessibility, responsiveness, and progressive enhancement
- Desktop and mobile layouts must both be deliberate and polished.
- Make all main content visible by default. Do not leave sections permanently hidden behind `opacity: 0` or a scroll observer.
- Content must remain readable if JavaScript or animation initialization fails.
- Full-page screenshots must show every section without blank gaps.
- Respect `prefers-reduced-motion`; pause expensive animation when the tab is hidden where appropriate.
- Support keyboard navigation, visible focus, readable contrast, semantic controls, and usable mobile tap targets.
- Animation must never obscure text or block navigation/forms.

### Owner-approved commercial source of truth — do not alter

- **Free:** $0. Show it as a visible plan card. Access is request-only; no self-service signup or checkout. The card may explain that access is provided after a request and scope/onboarding review, but must not promise unverified features. Its CTA must use the real contact/request-access form (Task 2), not a checkout.
- **Pro:** $99/month per repository. Show it as the available paid plan, with the approved price and a request-access CTA. Verify every listed entitlement against the actual commercial configuration before describing it.
- **Enterprise Shield:** Show it as a visible plan card, clearly marked **In development** / **Not available for purchase**. It is deferred. Do not show any price, checkout, purchase CTA, or wording that implies current availability. Use a non-interactive status label/button such as “In development.”
- **Protection Engine:** withdrawn; do not advertise or sell it.

### Pricing lock and private early-customer exception — internal instruction only

- The public Pro price is fixed at **$99/month per repository**. Do not change, discount, replace, hide, or experimentally vary this public price on the website, checkout-facing public pages, FAQs, Terms, or other public materials. Keep it locked until the owner explicitly reopens the pricing decision after **three paying customers** have been acquired. Reaching that threshold does not authorize an automatic price change; obtain the owner's explicit approval first.
- The owner may privately offer **$19/month** to the first **three customers only**, through direct one-to-one conversations. This is a private acquisition exception, not a public plan or public price. **Never display $19** on the website, the pricing cards, public FAQs, public Terms, ads, public documentation, or public checkout/marketing copy. Do not add a public $19 tier, public coupon promotion, or public pricing toggle.
- Do not implement or configure a new payment route, billing rule, discount mechanism, or provider workflow for this private offer. Do not assume any payment provider is available or operational. The owner will handle any private offer/payment arrangement separately after verifying the supported process.

Synchronize relevant public website, FAQ, Terms, pricing, and commercial copy so obsolete pricing/claims are removed. The pricing section must visibly present all three plan options: Free ($0, request-only), Pro ($99/month/repository), and Enterprise Shield (In development; no price and no purchase path). In particular, remove old public references to Pro $499, Enterprise $1,499, Protection Engine $999, and an unrestricted self-service Free plan. Do not make Free look like an instant self-serve signup, and do not make Enterprise look orderable.

Do not change `commercial-config.js`, licensing, entitlements, checkout logic, payment providers, or billing rules as part of this marketing-site task. This task is to make public claims accurate, not to change the owner's product/commercial decisions. Do not claim payments are configured or operational unless actually verified.

## 6. Verification and test requirements

Run only focused local tests relevant to the changed code. Run the local Next.js production build. Do NOT run GitHub Actions or trigger CI.

Verify and report evidence for:
- Owner Dashboard authentication, authorization, grant replay prevention, durable persistence, and error handling.
- Contact API delivery acceptance and all failure/input paths.
- Contact/request-access form wiring to the API.
- Main website navigation, preview tabs, FAQ, and mobile menu.
- Desktop and mobile layouts; capture screenshots at representative viewport sizes.
- Full-page screenshots and no-JavaScript/progressive-enhancement behavior where feasible.
- Browser console/runtime errors where browser tooling is available.
- Keyboard navigation, focus, contrast, and reduced-motion behavior.
- Correct pricing and availability across all touched public commercial/legal pages.

Do not say a test passed unless it ran and passed. Distinguish tests not run from tests that failed. Do not claim production runtime, email delivery, payment, or Owner Dashboard access is verified unless tested against the actual production configuration in an authorized way.

## 7. Operational restrictions

- No production database DDL/migrations or test writes.
- No production secrets in source, logs, screenshots, commits, or chat output.
- No Vercel settings changes or project-plan upgrades.
- No deployment, DNS changes, or domain changes.
- No push to GitHub and no CI execution.
- No live payment or email tests.
- No fake customer evidence or simulated success.
- No destructive Git commands and no removal of existing user work.
- No unrelated refactoring or unauthorized price/product-scope changes.

## 8. Completion and delivery

After implementation:
1. Review the full diff, staged and unstaged changes, and confirm pre-existing work was preserved.
2. Run the focused local tests and local production build; capture actual outputs/results.
3. Capture desktop/mobile screenshots.
4. Make one clear local commit on the existing branch only after successful verification. Do not push.
5. Report the exact final HEAD SHA, commit message, and changed files.
6. Report tests/builds with exact commands and outcomes; identify anything not run.
7. List external environment configuration required for real contact delivery and hosted dashboard operation.
8. List any blockers due to missing production schema/configuration or unverified provider setup.
9. Clearly distinguish locally implemented code from production-deployed or production-verified behavior.

The goal is a careful, evidence-backed completion of these three workstreams on the existing WITNESS codebase. Do not restart the project, do not stop at another high-level plan, and do not overstate what has been verified.
