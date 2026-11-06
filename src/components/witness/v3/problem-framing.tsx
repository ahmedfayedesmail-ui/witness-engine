"use client";

/**
 * Problem Framing Section
 * Establishes the challenges WITNESS solves without fabricated metrics
 */

export function ProblemFraming() {
  const problems = [
    {
      title: "Fragmented signals",
      description:
        "Logs, metrics, and traces each tell part of the story. Connecting them requires manual correlation across systems.",
    },
    {
      title: "Hidden behavior",
      description:
        "Tests pass, monitoring is green, but users report failures. The divergence exists somewhere between instrumentation points.",
    },
    {
      title: "False confidence",
      description:
        "Assertions check the happy path. Real behavior explores branches tests never exercise, finding contradictions no synthetic test detects.",
    },
  ];

  return (
    <section className="problem-framing" id="problem" aria-label="Challenges">
      <div className="wrap">
        <h2 className="section-title">The investigation starts with a question</h2>
        <div className="problems-grid">
          {problems.map((problem) => (
            <div key={problem.title} className="problem-card">
              <h3>{problem.title}</h3>
              <p>{problem.description}</p>
            </div>
          ))}
        </div>
      </div>

      <style jsx>{`
        .problem-framing {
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
        .problems-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
          gap: 2rem;
          max-width: 1200px;
          margin: 0 auto;
        }
        .problem-card {
          background: #fff;
          border: 1px solid rgba(37, 26, 48, 0.1);
          border-radius: 12px;
          padding: 2rem;
        }
        .problem-card h3 {
          font-size: 1.5rem;
          font-weight: 700;
          margin-bottom: 1rem;
          color: #251a30;
        }
        .problem-card p {
          color: #5a4a5a;
          line-height: 1.6;
          margin: 0;
        }
      `}</style>
    </section>
  );
}
