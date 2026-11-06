"use client";

import Link from "next/link";

/**
 * Pricing Section — THREE FULL CARDS
 *
 * Critical requirement from V3 handoff:
 * 1. Free: $0, request-only, no self-service checkout
 * 2. Pro: $99/month per repository (locked public price)
 * 3. Enterprise Shield: In development, no price, not purchasable
 *
 * Desktop: three balanced cards in one row
 * Mobile: stacked with no horizontal overflow
 */

export function Pricing() {
  const plans = [
    {
      name: "Free",
      price: "$0",
      period: "",
      description: "Request-only access for evaluation",
      features: [
        "Full behavioral scanning",
        "Journey analysis",
        "Evidence bundles",
        "One repository",
        "Provided after request review",
      ],
      cta: "Request access",
      ctaHref: "/api/contact",
      status: "request-only",
      availability: "Request required — no self-service signup",
    },
    {
      name: "Pro",
      price: "$99",
      period: "/month/repository",
      description: "Full WITNESS capabilities for production use",
      features: [
        "Unlimited scans",
        "All scan modes (full, focused, change-aware)",
        "Persona-aware journey exploration",
        "Contradiction checks",
        "Evidence bundles with signatures",
        "Release gate workflows",
        "SARIF output integration",
      ],
      cta: "Request access",
      ctaHref: "/api/contact",
      status: "available",
      availability: "Currently available",
      highlight: true,
    },
    {
      name: "Enterprise Shield",
      price: null,
      period: "",
      description: "Enterprise-grade behavioral investigation layer",
      features: [
        "All Pro features",
        "Dedicated Authority instance",
        "Custom SLAs",
        "Priority support",
        "On-premise deployment options",
      ],
      cta: "In development",
      ctaHref: null,
      status: "deferred",
      availability: "Not available for purchase — in development",
    },
  ];

  return (
    <section className="pricing" id="pricing" aria-label="Pricing">
      <div className="wrap">
        <h2 className="section-title">Three plans for every investigation</h2>
        <p className="section-intro">
          Start with Free to evaluate, upgrade to Pro for production, or talk to us about
          Enterprise Shield when it becomes available
        </p>

        <div className="pricing-grid">
          {plans.map((plan) => (
            <div
              key={plan.name}
              className={`pricing-card ${plan.highlight ? "highlight" : ""} ${plan.status}`}
            >
              <div className="card-header">
                <h3 className="plan-name">{plan.name}</h3>
                {plan.status !== "available" && (
                  <span className="status-badge">{plan.availability}</span>
                )}
              </div>

              <div className="price-display">
                {plan.price ? (
                  <>
                    <span className="price">{plan.price}</span>
                    <span className="period">{plan.period}</span>
                  </>
                ) : (
                  <span className="price-tbd">Pricing in development</span>
                )}
              </div>

              <p className="plan-description">{plan.description}</p>

              <ul className="features-list">
                {plan.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>

              <div className="card-footer">
                {plan.ctaHref ? (
                  <Link href={plan.ctaHref} className="plan-cta">
                    {plan.cta}
                  </Link>
                ) : (
                  <button className="plan-cta disabled" disabled>
                    {plan.cta}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="pricing-note">
          <p>
            All prices in USD. Pro licenses are per repository. Free access requires request
            approval. Enterprise Shield is under active development and not available for purchase.
          </p>
        </div>
      </div>

      <style jsx>{`
        .pricing {
          padding: 8rem 2rem;
          background: #f3efe7;
          color: #251a30;
        }
        .section-title {
          font-family: "DM Serif Display", serif;
          font-size: clamp(2rem, 4vw, 3rem);
          text-align: center;
          margin-bottom: 1rem;
          font-weight: 400;
        }
        .section-intro {
          text-align: center;
          color: #5a4a5a;
          font-size: 1.125rem;
          margin-bottom: 4rem;
          max-width: 700px;
          margin-left: auto;
          margin-right: auto;
        }
        .pricing-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
          gap: 2rem;
          max-width: 1200px;
          margin: 0 auto 3rem;
        }
        .pricing-card {
          background: #fff;
          border: 2px solid rgba(37, 26, 48, 0.1);
          border-radius: 16px;
          padding: 2.5rem;
          display: flex;
          flex-direction: column;
        }
        .pricing-card.highlight {
          border-color: #f18a67;
          box-shadow: 0 8px 32px rgba(241, 138, 103, 0.15);
        }
        .pricing-card.deferred {
          opacity: 0.8;
        }
        .card-header {
          margin-bottom: 1.5rem;
        }
        .plan-name {
          font-size: 1.75rem;
          font-weight: 700;
          margin-bottom: 0.5rem;
        }
        .status-badge {
          display: inline-block;
          font-size: 0.75rem;
          font-weight: 600;
          padding: 0.25rem 0.75rem;
          background: rgba(241, 138, 103, 0.1);
          color: #f18a67;
          border-radius: 999px;
          text-transform: uppercase;
          letter-spacing: 0.05em;
        }
        .price-display {
          margin-bottom: 1.5rem;
        }
        .price {
          font-size: 3rem;
          font-weight: 800;
          color: #251a30;
        }
        .period {
          font-size: 1rem;
          color: #5a4a5a;
          margin-left: 0.5rem;
        }
        .price-tbd {
          font-size: 1.25rem;
          font-weight: 600;
          color: #5a4a5a;
        }
        .plan-description {
          color: #5a4a5a;
          margin-bottom: 2rem;
          line-height: 1.5;
        }
        .features-list {
          list-style: none;
          padding: 0;
          margin: 0 0 2rem;
          flex-grow: 1;
        }
        .features-list li {
          padding: 0.75rem 0;
          border-bottom: 1px solid rgba(37, 26, 48, 0.1);
          font-size: 0.95rem;
          line-height: 1.4;
        }
        .features-list li:last-child {
          border-bottom: none;
        }
        .card-footer {
          margin-top: auto;
        }
        .plan-cta {
          display: block;
          width: 100%;
          padding: 1rem;
          text-align: center;
          background: #251a30;
          color: #f3efe7;
          border: none;
          border-radius: 999px;
          font-weight: 600;
          font-size: 1rem;
          cursor: pointer;
          text-decoration: none;
          transition: transform 0.2s, opacity 0.2s;
        }
        .plan-cta:hover:not(.disabled) {
          transform: translateY(-2px);
        }
        .plan-cta.disabled {
          background: #d4c8d8;
          color: #5a4a5a;
          cursor: not-allowed;
          opacity: 0.6;
        }
        .highlight .plan-cta {
          background: #f18a67;
          color: #251a30;
        }
        .pricing-note {
          max-width: 900px;
          margin: 0 auto;
          padding: 2rem;
          background: rgba(37, 26, 48, 0.05);
          border-radius: 12px;
          text-align: center;
        }
        .pricing-note p {
          font-size: 0.875rem;
          color: #5a4a5a;
          margin: 0;
          line-height: 1.6;
        }
        @media (max-width: 768px) {
          .pricing-grid {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </section>
  );
}
