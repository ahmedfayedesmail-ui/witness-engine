import { Header } from "@/components/witness/v3/header";
import { ScrollProgress } from "@/components/witness/v3/scroll-progress";
import { HeroV3 } from "@/components/witness/v3/hero-v3-compliant";
import { QuestionStripCompliant } from "@/components/witness/v3/question-strip-compliant";
import { ProblemFraming } from "@/components/witness/v3/problem-framing";
import { HowItWorks } from "@/components/witness/v3/how-it-works";
import { Capabilities } from "@/components/witness/v3/capabilities";
import { WorkspacePreviewV3 } from "@/components/witness/v3/workspace-preview-v3";
import { EvidenceFirst } from "@/components/witness/v3/evidence-first";
import { UseCases } from "@/components/witness/v3/use-cases";
import { Pricing } from "@/components/witness/v3/pricing";
import { FAQV3 } from "@/components/witness/v3/faq-v3";
import { FinalCTA } from "@/components/witness/v3/final-cta";
import { Footer } from "@/components/witness/v3/footer";

/**
 * WITNESS V3 Marketing Site — Motion-Compliant Implementation
 * All animations use approved springs or rAF (no CSS keyframes)
 */

export default function HomeViewCompliant() {
  return (
    <>
      <ScrollProgress />
      <Header />
      <main>
        <HeroV3 />
        <QuestionStripCompliant />
        <ProblemFraming />
        <HowItWorks />
        <Capabilities />
        <WorkspacePreviewV3 />
        <EvidenceFirst />
        <UseCases />
        <Pricing />
        <FAQV3 />
        <FinalCTA />
      </main>
      <Footer />
    </>
  );
}
