/**
 * FAQ Section — Two-column layout with native details/summary
 */

export function FAQV3() {
  const faqs = [
    {
      number: "01",
      question: "What makes WITNESS different from traditional testing?",
      answer:
        "Traditional tests check expected paths with synthetic data. WITNESS captures real execution behavior and identifies contradictions in actual user journeys that tests never exercise. It's complementary to testing, not a replacement — use both.",
    },
    {
      number: "02",
      question: "How does WITNESS ensure evidence integrity?",
      answer:
        "Every captured event is cryptographically chained with SHA-256 hashes. Evidence bundles are signed with Ed25519 keys. The manifest digest links findings to immutable source evidence, enabling independent verification.",
    },
    {
      number: "03",
      question: "What does 'persona-aware' mean?",
      answer:
        "WITNESS identifies behavioral patterns across different user types (buyer, admin, guest). This lets you detect when specific personas encounter contradictions others don't, revealing issues that aggregate analytics would miss.",
    },
    {
      number: "04",
      question: "Can I try WITNESS without paying?",
      answer:
        "Yes. The Free plan provides full behavioral scanning for one repository. It requires a request submission and approval. There's no self-service signup — we review each request to ensure proper fit.",
    },
    {
      number: "05",
      question: "What's included in the Pro plan?",
      answer:
        "Pro includes unlimited scans, all scan modes (full, focused, change-aware), persona-aware journey exploration, contradiction checks, signed evidence bundles, release gate workflows, and SARIF output integration. Price is $99/month per repository.",
    },
    {
      number: "06",
      question: "When will Enterprise Shield be available?",
      answer:
        "Enterprise Shield is under active development. It will include dedicated Authority instances, custom SLAs, priority support, and on-premise deployment options. We cannot provide a release date yet.",
    },
  ];

  return (
    <section className="py-[100px] px-8 bg-sand text-aubergine max-md:py-[70px]" id="faq">
      <div className="mx-auto" style={{ maxWidth: "1200px" }}>
        <div className="grid gap-20 max-md:grid-cols-1 max-md:gap-10" style={{ gridTemplateColumns: ".8fr 1.2fr" }}>
          {/* Left: Intro */}
          <div>
            <h2 className="font-serif text-[clamp(2rem,4vw,3rem)] my-[18px_0] font-normal">
              Questions <span className="text-terracotta">investigators</span> ask
            </h2>
            <p className="text-[11px] leading-[1.8] text-warm-grey max-w-[330px]">
              Evidence-driven answers to common questions about WITNESS capabilities, pricing, and availability
            </p>
            <a
              href="/contact"
              className="inline-block mt-[17px] text-[9px] font-extrabold border-b border-terracotta/40 pb-[7px] text-terracotta hover:border-terracotta transition-colors"
            >
              Still have questions? Contact us
            </a>
          </div>

          {/* Right: FAQ list */}
          <div className="border-t border-[rgba(37,26,48,0.18)]">
            {faqs.map((faq) => (
              <details key={faq.number} className="border-b border-[rgba(37,26,48,0.16)] group">
                <summary className="list-none cursor-pointer flex items-center gap-[15px] py-[18px] px-[2px] text-[11px] font-extrabold [&::-webkit-details-marker]:hidden">
                  <span className="font-mono text-[7px] text-terracotta">{faq.number}</span>
                  <span className="flex-1">{faq.question}</span>
                  <span className="ml-auto w-[22px] h-[22px] grid place-items-center border border-aubergine/10 rounded-full text-sm font-normal group-open:bg-aubergine group-open:text-white transition-all">
                    <span className="group-open:hidden">+</span>
                    <span className="hidden group-open:inline">−</span>
                  </span>
                </summary>
                <p className="text-[10px] leading-[1.85] text-warm-grey-dark px-[35px] pb-[17px] m-0 max-w-[700px] max-md:px-[24px]">
                  {faq.answer}
                </p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
