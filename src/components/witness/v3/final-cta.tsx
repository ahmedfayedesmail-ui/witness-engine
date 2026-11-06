"use client";

import Link from "next/link";

/**
 * Final CTA Section
 */

export function FinalCTA() {
  return (
    <section className="final-cta" aria-label="Get started">
      <div className="wrap">
        <h2 className="cta-headline">Every investigation starts with evidence</h2>
        <p className="cta-supporting">
          Request access to WITNESS and begin connecting behavior to provable truth
        </p>

        <div className="cta-buttons">
          <Link href="#pricing" className="btn btn-primary">
            See pricing
          </Link>
          <Link href="/api/contact" className="btn btn-secondary">
            Request access
          </Link>
        </div>
      </div>

      <style jsx>{`
        .final-cta {
          padding: 8rem 2rem;
          background: #251a30;
          color: #f3efe7;
          text-align: center;
        }
        .cta-headline {
          font-family: "DM Serif Display", serif;
          font-size: clamp(2rem, 4vw, 3rem);
          margin-bottom: 1.5rem;
          font-weight: 400;
          line-height: 1.2;
        }
        .cta-supporting {
          font-size: 1.25rem;
          max-width: 700px;
          margin: 0 auto 2.5rem;
          color: #d4c8d8;
          line-height: 1.6;
        }
        .cta-buttons {
          display: flex;
          gap: 1rem;
          justify-content: center;
          flex-wrap: wrap;
        }
        .btn {
          padding: 1rem 2rem;
          border-radius: 999px;
          font-weight: 600;
          text-decoration: none;
          transition: transform 0.2s;
        }
        .btn:hover {
          transform: translateY(-2px);
        }
        .btn-primary {
          background: #f18a67;
          color: #251a30;
        }
        .btn-secondary {
          background: transparent;
          color: #f3efe7;
          border: 1px solid rgba(243, 239, 231, 0.3);
        }
        @media (max-width: 768px) {
          .cta-buttons {
            flex-direction: column;
            align-items: stretch;
          }
        }
      `}</style>
    </section>
  );
}
