"use client";

/**
 * Capabilities Section — 6 areas
 * Only describes capabilities supported by the existing product
 */

export function Capabilities() {
  const capabilities = [
    {
      title: "Full, focused & change-aware scanning",
      description:
        "Scan everything, target specific routes or personas, or analyze only what changed since baseline. Adapt depth to your investigation needs.",
    },
    {
      title: "Persona & journey analysis",
      description:
        "Identify behavioral patterns across user types. See which personas encounter contradictions and where journeys diverge from design.",
    },
    {
      title: "Behavior graph",
      description:
        "Navigate routes, states, and transitions as a connected graph. Understand system behavior as a whole, not isolated requests.",
    },
    {
      title: "Contradiction & business-truth checks",
      description:
        "Declare business rules as executable assertions. WITNESS flags contradictions when observed behavior violates stated truths.",
    },
    {
      title: "Evidence bundles & baseline comparison",
      description:
        "Each finding packages its source evidence as a reproducible bundle. Compare current behavior against known-good baselines.",
    },
    {
      title: "Release gates & SARIF outputs",
      description:
        "Integrate findings into CI workflows with Sentinel gates. SARIF-format outputs connect behavioral evidence to existing tools.",
    },
  ];

  return (
    <section className="capabilities" id="capabilities" aria-label="Capabilities">
      <div className="wrap">
        <h2 className="section-title">Six investigation capabilities</h2>
        <div className="capabilities-grid">
          {capabilities.map((capability) => (
            <div key={capability.title} className="capability-card">
              <h3>{capability.title}</h3>
              <p>{capability.description}</p>
            </div>
          ))}
        </div>
      </div>

      <style jsx>{`
        .capabilities {
          padding: 8rem 2rem;
          background: #251a30;
          color: #f3efe7;
        }
        .section-title {
          font-family: "DM Serif Display", serif;
          font-size: clamp(2rem, 4vw, 3rem);
          text-align: center;
          margin-bottom: 4rem;
          font-weight: 400;
        }
        .capabilities-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
          gap: 2rem;
          max-width: 1200px;
          margin: 0 auto;
        }
        .capability-card {
          background: rgba(243, 239, 231, 0.05);
          border: 1px solid rgba(243, 239, 231, 0.1);
          border-radius: 12px;
          padding: 2rem;
        }
        .capability-card h3 {
          font-size: 1.25rem;
          font-weight: 700;
          margin-bottom: 1rem;
          color: #f18a67;
        }
        .capability-card p {
          color: #d4c8d8;
          line-height: 1.6;
          margin: 0;
        }
      `}</style>
    </section>
  );
}
