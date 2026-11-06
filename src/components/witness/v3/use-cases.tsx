"use client";

/**
 * Use Cases Section
 */

export function UseCases() {
  const cases = [
    {
      title: "Checkout divergence analysis",
      description:
        "Trace where a buyer journey deviates from expected paths. Identify contradictions between business rules and observed behavior at transaction boundaries.",
    },
    {
      title: "Persona behavioral profiling",
      description:
        "Compare behavior across user types. Detect when specific personas encounter failures or contradictions others don't experience.",
    },
    {
      title: "Release gate integration",
      description:
        "Block releases when behavioral contradictions are detected. Integrate findings into CI workflows with SARIF-formatted outputs.",
    },
  ];

  return (
    <section className="use-cases" id="use-cases" aria-label="Use cases">
      <div className="wrap">
        <h2 className="section-title">Where WITNESS applies</h2>
        <div className="cases-grid">
          {cases.map((useCase) => (
            <div key={useCase.title} className="case-card">
              <h3>{useCase.title}</h3>
              <p>{useCase.description}</p>
            </div>
          ))}
        </div>
      </div>

      <style jsx>{`
        .use-cases {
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
        .cases-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
          gap: 2rem;
          max-width: 1200px;
          margin: 0 auto;
        }
        .case-card {
          background: rgba(243, 239, 231, 0.05);
          border: 1px solid rgba(243, 239, 231, 0.1);
          border-radius: 12px;
          padding: 2rem;
        }
        .case-card h3 {
          font-size: 1.5rem;
          font-weight: 700;
          margin-bottom: 1rem;
          color: #f18a67;
        }
        .case-card p {
          color: #d4c8d8;
          line-height: 1.6;
          margin: 0;
        }
      `}</style>
    </section>
  );
}
