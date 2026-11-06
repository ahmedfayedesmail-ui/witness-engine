"use client";

/**
 * Interactive Workspace Preview
 * Shows CLI output preview with syntax highlighting
 */

export function WorkspacePreview() {
  return (
    <section className="workspace-preview" id="workspace" aria-label="Workspace">
      <div className="wrap">
        <h2 className="section-title">See it in action</h2>
        <p className="section-intro">
          WITNESS runs as a CLI tool, integrating directly into your development workflow
        </p>

        <div className="terminal-wrapper">
          <div className="terminal">
            <div className="terminal-header">
              <span className="terminal-dot" />
              <span className="terminal-dot" />
              <span className="terminal-dot" />
              <span className="terminal-title">witness-cli</span>
            </div>
            <div className="terminal-body">
              <pre>
                {`$ witness scan --mode focused --persona buyer

🔍 Starting behavioral scan...
📊 Persona: buyer (authenticated)
🎯 Scope: /checkout /cart /payment

━━━ Behavioral Graph ━━━
  ✓ Mapped 47 requests across 3 routes
  ✓ Identified 2 state transitions
  ✓ Detected 1 contradiction

⚠️  CONTRADICTION at /checkout
  Expected: Free shipping for orders > $100
  Observed: $15 shipping applied to $125 order
  Evidence: bundle/checkout-047.jsonl

━━━ Evidence Bundle ━━━
  📦 Created: witness-evidence-2026-11-06.tar.gz
  🔒 Signed: Ed25519 (kid: prod-authority-1)
  ✓ SHA-256: a3f7...82d4

✅ Scan complete. 1 finding ready for review.`}
              </pre>
            </div>
          </div>
        </div>
      </div>

      <style jsx>{`
        .workspace-preview {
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
        .terminal-wrapper {
          max-width: 900px;
          margin: 0 auto;
        }
        .terminal {
          background: #1a1420;
          border: 1px solid rgba(243, 239, 231, 0.1);
          border-radius: 12px;
          overflow: hidden;
          box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4);
        }
        .terminal-header {
          padding: 1rem;
          background: rgba(243, 239, 231, 0.05);
          display: flex;
          align-items: center;
          gap: 0.5rem;
        }
        .terminal-dot {
          width: 12px;
          height: 12px;
          border-radius: 50%;
          background: rgba(243, 239, 231, 0.3);
        }
        .terminal-title {
          margin-left: auto;
          font-family: "IBM Plex Mono", monospace;
          font-size: 0.875rem;
          color: #d4c8d8;
        }
        .terminal-body {
          padding: 2rem;
          font-family: "IBM Plex Mono", monospace;
          font-size: 0.875rem;
          line-height: 1.6;
          color: #d4c8d8;
          overflow-x: auto;
        }
        .terminal-body pre {
          margin: 0;
        }
        @media (max-width: 768px) {
          .terminal-body {
            font-size: 0.75rem;
            padding: 1.5rem;
          }
        }
      `}</style>
    </section>
  );
}
