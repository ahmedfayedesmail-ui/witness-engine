import Link from "next/link";
import { Hero } from "@/components/witness/v3/hero";
import { ProblemFraming } from "@/components/witness/v3/problem-framing";
import { HowItWorks } from "@/components/witness/v3/how-it-works";
import { Capabilities } from "@/components/witness/v3/capabilities";
import { WorkspacePreview } from "@/components/witness/v3/workspace-preview";
import { EvidenceFirst } from "@/components/witness/v3/evidence-first";
import { UseCases } from "@/components/witness/v3/use-cases";
import { Pricing } from "@/components/witness/v3/pricing";
import { FAQ } from "@/components/witness/v3/faq";
import { FinalCTA } from "@/components/witness/v3/final-cta";

/**
 * WITNESS V3 Marketing Site — Complete Designobo Implementation
 *
 * Full information architecture per 03-WITNESS-Website-Handoff.md:
 * 1. Cinematic hero with route/evidence-point/searchlight animation
 * 2. Question strip + capability motion rail
 * 3. Problem framing
 * 4. How it works (5 stages)
 * 5. Capabilities (6 areas)
 * 6. Interactive workspace preview
 * 7. Evidence-first explanation
 * 8. Use cases
 * 9. Pricing (3 cards: Free $0, Pro $99/month, Enterprise Shield deferred)
 * 10. FAQ
 * 11. Final CTA
 *
 * Brand: Deep aubergine (#251A30), warm ivory (#F3EFE7), evidence orange (#F18A67)
 * Typography: Manrope (UI/body), DM Serif Display (editorial), IBM Plex Mono (technical)
 */

export default function HomePage() {
  return (
    <main className="witness-v3">
      <Hero />

      <section className="question-strip" aria-label="Investigation questions">
        <div className="wrap">
          <div className="questions">
            <span>What really happened?</span>
            <span>Where did behavior diverge?</span>
            <span>What can be proven?</span>
          </div>
        </div>
      </section>

      <ProblemFraming />
      <HowItWorks />
      <Capabilities />
      <WorkspacePreview />
      <EvidenceFirst />
      <UseCases />
      <Pricing />
      <FAQ />
      <FinalCTA />
    </main>
  );
}
