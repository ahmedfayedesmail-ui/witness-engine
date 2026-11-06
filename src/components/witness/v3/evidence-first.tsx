"use client";

/**
 * Evidence-First Explanation
 * Emphasizes the evidentiary foundation
 */

export function EvidenceFirst() {
  return (
    <section className="evidence-first" aria-label="Evidence approach">
      <div className="wrap">
        <h2 className="section-title">Evidence-first investigation</h2>
        <p className="section-lead">
          Every WITNESS finding traces back to reproducible evidence. No claims without proof.
        </p>

        <div className="evidence-points">
          <div className="point">
            <div className="point-icon">🔒</div>
            <h3>Cryptographically signed</h3>
            <p>
              Evidence bundles are signed with Ed25519 keys. The manifest digest connects every
              finding to its immutable source.
            </p>
          </div>

          <div className="point">
            <div className="point-icon">🔗</div>
            <h3>Hash-chained events</h3>
            <p>
              Each captured event is cryptographically chained to the previous event, creating a
              tamper-evident behavioral trail.
            </p>
          </div>

          <div className="point">
            <div className="point-icon">✓</div>
            <h3>Reproducible</h3>
            <p>
              Bundle format enables independent verification. Share evidence with teammates or
              reviewers who can validate findings independently.
            </p>
          </div>
        </div>
      </div>

      <style jsx>{`
        .evidence-first {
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
        .section-lead {
          text-align: center;
          font-size: 1.25rem;
          max-width: 700px;
          margin: 0 auto 4rem;
          color: #5a4a5a;
        }
        .evidence-points {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
          gap: 2rem;
          max-width: 1200px;
          margin: 0 auto;
        }
        .point {
          background: #fff;
          border: 1px solid rgba(37, 26, 48, 0.1);
          border-radius: 12px;
          padding: 2rem;
          text-align: center;
        }
        .point-icon {
          font-size: 3rem;
          margin-bottom: 1rem;
        }
        .point h3 {
          font-size: 1.5rem;
          font-weight: 700;
          margin-bottom: 1rem;
        }
        .point p {
          color: #5a4a5a;
          line-height: 1.6;
          margin: 0;
        }
      `}</style>
    </section>
  );
}
