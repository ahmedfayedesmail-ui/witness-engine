"use client";

import { useState } from "react";

/**
 * FAQ Section
 */

export function FAQ() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  const faqs = [
    {
      question: "What makes WITNESS different from traditional testing?",
      answer:
        "Traditional tests check expected paths with synthetic data. WITNESS captures real execution behavior and identifies contradictions in actual user journeys that tests never exercise. It's complementary to testing, not a replacement — use both.",
    },
    {
      question: "How does WITNESS ensure evidence integrity?",
      answer:
        "Every captured event is cryptographically chained with SHA-256 hashes. Evidence bundles are signed with Ed25519 keys. The manifest digest links findings to immutable source evidence, enabling independent verification.",
    },
    {
      question: "What does 'persona-aware' mean?",
      answer:
        "WITNESS identifies behavioral patterns across different user types (buyer, admin, guest). This lets you detect when specific personas encounter contradictions others don't, revealing issues that aggregate analytics would miss.",
    },
    {
      question: "Can I try WITNESS without paying?",
      answer:
        "Yes. The Free plan provides full behavioral scanning for one repository. It requires a request submission and approval. There's no self-service signup — we review each request to ensure proper fit.",
    },
    {
      question: "What's included in the Pro plan?",
      answer:
        "Pro includes unlimited scans, all scan modes (full, focused, change-aware), persona-aware journey exploration, contradiction checks, signed evidence bundles, release gate workflows, and SARIF output integration. Price is $99/month per repository.",
    },
    {
      question: "When will Enterprise Shield be available?",
      answer:
        "Enterprise Shield is under active development. It will include dedicated Authority instances, custom SLAs, priority support, and on-premise deployment options. We cannot provide a release date yet.",
    },
  ];

  return (
    <section className="faq" id="faq" aria-label="Frequently asked questions">
      <div className="wrap">
        <h2 className="section-title">Questions investigators ask</h2>

        <div className="faq-list">
          {faqs.map((faq, index) => (
            <div key={index} className="faq-item">
              <button
                className="faq-question"
                onClick={() => setOpenIndex(openIndex === index ? null : index)}
                aria-expanded={openIndex === index}
              >
                <span>{faq.question}</span>
                <span className="faq-icon">{openIndex === index ? "−" : "+"}</span>
              </button>
              {openIndex === index && (
                <div className="faq-answer">
                  <p>{faq.answer}</p>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <style jsx>{`
        .faq {
          padding: 8rem 2rem;
          background: #f3efe7;
          color: #251a30;
        }
        .section-title {
          font-family: "DM Serif Display", serif;
          font-size: clamp(2rem, 4vw, 3rem);
          text-align: center;
          margin-bottom: 4rem;
          font-weight: 400;
        }
        .faq-list {
          max-width: 900px;
          margin: 0 auto;
        }
        .faq-item {
          border-bottom: 1px solid rgba(37, 26, 48, 0.1);
        }
        .faq-question {
          width: 100%;
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 1.5rem 0;
          background: none;
          border: none;
          font-size: 1.125rem;
          font-weight: 600;
          text-align: left;
          color: #251a30;
          cursor: pointer;
          transition: color 0.2s;
        }
        .faq-question:hover {
          color: #f18a67;
        }
        .faq-icon {
          font-size: 1.5rem;
          font-weight: 300;
          color: #f18a67;
          flex-shrink: 0;
          margin-left: 1rem;
        }
        .faq-answer {
          padding: 0 0 1.5rem 0;
        }
        .faq-answer p {
          color: #5a4a5a;
          line-height: 1.7;
          margin: 0;
        }
      `}</style>
    </section>
  );
}
