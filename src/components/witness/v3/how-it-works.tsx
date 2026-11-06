"use client";

/**
 * How It Works Section — 5-stage method
 * Ingest → Map → Explore → Prove → Govern
 */

export function HowItWorks() {
  const stages = [
    {
      number: "01",
      title: "Ingest",
      description:
        "Capture every request, state transition, and side effect during execution. Each event is write-guarded and chained with cryptographic hashes.",
    },
    {
      number: "02",
      title: "Map",
      description:
        "Build a behavioral graph connecting routes, states, and transitions. Identify personas and real user journeys through your system.",
    },
    {
      number: "03",
      title: "Explore",
      description:
        "Navigate the behavior graph with persona awareness. See where actual execution diverged from expected paths and business rules.",
    },
    {
      number: "04",
      title: "Prove",
      description:
        "Every finding traces back to source evidence. Contradictions are backed by reproducible evidence bundles with cryptographic signatures.",
    },
    {
      number: "05",
      title: "Govern",
      description:
        "Integrate findings into release gates and CI workflows. SARIF-format outputs connect behavioral evidence to your existing tools.",
    },
  ];

  return (
    <section className="how-it-works" id="how-it-works" aria-label="Method">
      <div className="wrap">
        <h2 className="section-title">How WITNESS works</h2>
        <p className="section-intro">
          Five stages from raw execution to reviewable evidence
        </p>

        <div className="stages">
          {stages.map((stage, index) => (
            <div key={stage.number} className="stage">
              <div className="stage-number">{stage.number}</div>
              <div className="stage-content">
                <h3>{stage.title}</h3>
                <p>{stage.description}</p>
              </div>
              {index < stages.length - 1 && <div className="stage-connector" />}
            </div>
          ))}
        </div>
      </div>

      <style jsx>{`
        .how-it-works {
          padding: 8rem 2rem;
          background: #251a30;
          color: #f3efe7;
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
          color: #d4c8d8;
          font-size: 1.125rem;
          margin-bottom: 4rem;
        }
        .stages {
          max-width: 900px;
          margin: 0 auto;
        }
        .stage {
          display: flex;
          gap: 2rem;
          align-items: flex-start;
          margin-bottom: 3rem;
          position: relative;
        }
        .stage-number {
          font-family: "IBM Plex Mono", monospace;
          font-size: 2.5rem;
          font-weight: 700;
          color: #f18a67;
          flex-shrink: 0;
        }
        .stage-content h3 {
          font-size: 1.75rem;
          font-weight: 700;
          margin-bottom: 0.75rem;
        }
        .stage-content p {
          color: #d4c8d8;
          line-height: 1.6;
          margin: 0;
        }
        .stage-connector {
          position: absolute;
          left: 2.5rem;
          top: 4rem;
          width: 2px;
          height: 100%;
          background: linear-gradient(to bottom, rgba(241, 138, 103, 0.3), transparent);
        }
        @media (max-width: 768px) {
          .stage {
            flex-direction: column;
            gap: 1rem;
          }
          .stage-connector {
            display: none;
          }
        }
      `}</style>
    </section>
  );
}
