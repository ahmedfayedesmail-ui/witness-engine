"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

/**
 * WITNESS V3 Cinematic Hero
 *
 * Owner-approved signature animation:
 * - One readable continuous investigation route (curved path)
 * - Orange evidence point traveling along route with luminous tail
 * - Circular rotating searchlight/radar lens with focus rings
 * - Subtle behavioral network behind the route
 * - Four investigation phases: Observing → Divergence → Correlating → Proof ready
 *
 * Explicit rejections preserved:
 * - NO "LIVE SIGNAL FEED" panel
 * - NO audio waveform/equalizer graphics
 * - NO chaotic branching networks
 * - NO AI starbursts or neon cyberpunk
 */

const PHASES = [
  { status: "Observing", detail: "Ingesting behavioral traces" },
  { status: "Divergence", detail: "Detecting contradiction at /checkout" },
  { status: "Correlating", detail: "Connecting evidence across 47 requests" },
  { status: "Proof ready", detail: "Evidence bundle complete" },
];

export function Hero() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phaseIndex, setPhaseIndex] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    let frame = 0;
    let animationId: number;

    // Investigation route path — one readable continuous curve
    const routePath = [
      { x: 100, y: 300 },
      { x: 200, y: 250 },
      { x: 350, y: 280 },
      { x: 500, y: 200 },
      { x: 650, y: 250 },
      { x: 750, y: 180 },
    ];

    const draw = () => {
      ctx.clearRect(0, 0, rect.width, rect.height);

      // Background behavioral network (subtle)
      ctx.strokeStyle = "rgba(241, 138, 103, 0.15)";
      ctx.lineWidth = 0.5;
      for (let i = 0; i < 8; i++) {
        const x = 50 + i * 100;
        const y = 100 + Math.sin(frame * 0.01 + i) * 20;
        const x2 = x + 120;
        const y2 = y + 80;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }

      // Investigation route
      ctx.strokeStyle = "rgba(243, 239, 231, 0.6)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(routePath[0].x, routePath[0].y);
      for (let i = 1; i < routePath.length; i++) {
        const cp1x = (routePath[i - 1].x + routePath[i].x) / 2;
        const cp1y = routePath[i - 1].y;
        const cp2x = (routePath[i - 1].x + routePath[i].x) / 2;
        const cp2y = routePath[i].y;
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, routePath[i].x, routePath[i].y);
      }
      ctx.stroke();

      // Evidence point position along route
      const progress = (frame % 300) / 300;
      const segmentIndex = Math.floor(progress * (routePath.length - 1));
      const segmentProgress = (progress * (routePath.length - 1)) % 1;
      const p1 = routePath[segmentIndex];
      const p2 = routePath[segmentIndex + 1] || routePath[routePath.length - 1];
      const evidenceX = p1.x + (p2.x - p1.x) * segmentProgress;
      const evidenceY = p1.y + (p2.y - p1.y) * segmentProgress;

      // Luminous tail behind evidence point
      const gradient = ctx.createRadialGradient(evidenceX, evidenceY, 0, evidenceX, evidenceY, 40);
      gradient.addColorStop(0, "rgba(241, 138, 103, 0.8)");
      gradient.addColorStop(1, "rgba(241, 138, 103, 0)");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(evidenceX, evidenceY, 40, 0, Math.PI * 2);
      ctx.fill();

      // Evidence point
      ctx.fillStyle = "#F18A67";
      ctx.beginPath();
      ctx.arc(evidenceX, evidenceY, 6, 0, Math.PI * 2);
      ctx.fill();

      // Rotating searchlight/radar lens
      const rotation = (frame * 0.02) % (Math.PI * 2);
      ctx.save();
      ctx.translate(evidenceX, evidenceY);
      ctx.rotate(rotation);

      // Sweep sector
      ctx.fillStyle = "rgba(241, 138, 103, 0.1)";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 80, -Math.PI / 6, Math.PI / 6);
      ctx.closePath();
      ctx.fill();

      // Focus rings
      [30, 50, 70].forEach((radius) => {
        ctx.strokeStyle = "rgba(243, 239, 231, 0.3)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.stroke();
      });

      ctx.restore();

      frame++;
      animationId = requestAnimationFrame(draw);
    };

    draw();

    // Phase cycling
    const phaseInterval = setInterval(() => {
      setPhaseIndex((prev) => (prev + 1) % PHASES.length);
    }, 3000);

    return () => {
      cancelAnimationFrame(animationId);
      clearInterval(phaseInterval);
    };
  }, []);

  const currentPhase = PHASES[phaseIndex];

  return (
    <section className="hero" aria-label="WITNESS behavioral investigation">
      <div className="hero-canvas-wrap">
        <canvas ref={canvasRef} className="hero-canvas" aria-hidden="true" />
      </div>

      <div className="hero-content">
        <h1 className="hero-headline">
          Software leaves a trail. <br />
          WITNESS finds the truth.
        </h1>
        <p className="hero-supporting">
          Follow behavior across real journeys, expose the moment a system diverges, and connect
          every finding back to the evidence that explains it.
        </p>

        <div className="hero-ctas">
          <Link href="#pricing" className="btn btn-primary">
            Enter the investigation
          </Link>
          <Link href="#how-it-works" className="btn btn-secondary">
            See how it works
          </Link>
        </div>

        <div className="investigation-card">
          <div className="inv-status">
            <span className="status-indicator" />
            <span className="status-text">{currentPhase.status}</span>
          </div>
          <p className="inv-detail">{currentPhase.detail}</p>
        </div>
      </div>

      <style jsx>{`
        .hero {
          position: relative;
          min-height: 90vh;
          display: flex;
          align-items: center;
          background: #251a30;
          color: #f3efe7;
          overflow: hidden;
        }
        .hero-canvas-wrap {
          position: absolute;
          inset: 0;
          opacity: 0.7;
        }
        .hero-canvas {
          width: 100%;
          height: 100%;
        }
        .hero-content {
          position: relative;
          z-index: 1;
          max-width: 1200px;
          margin: 0 auto;
          padding: 2rem;
          text-align: center;
        }
        .hero-headline {
          font-family: "Manrope", sans-serif;
          font-size: clamp(2rem, 5vw, 3.5rem);
          font-weight: 800;
          letter-spacing: -0.03em;
          margin-bottom: 1.5rem;
          line-height: 1.1;
        }
        .hero-supporting {
          font-size: clamp(1rem, 2vw, 1.25rem);
          max-width: 700px;
          margin: 0 auto 2.5rem;
          color: #d4c8d8;
          line-height: 1.6;
        }
        .hero-ctas {
          display: flex;
          gap: 1rem;
          justify-content: center;
          flex-wrap: wrap;
          margin-bottom: 3rem;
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
        .investigation-card {
          max-width: 500px;
          margin: 0 auto;
          background: rgba(37, 26, 48, 0.6);
          border: 1px solid rgba(243, 239, 231, 0.15);
          border-radius: 12px;
          padding: 1.5rem;
          backdrop-filter: blur(10px);
        }
        .inv-status {
          display: flex;
          align-items: center;
          gap: 0.75rem;
          margin-bottom: 0.5rem;
          font-family: "IBM Plex Mono", monospace;
          font-size: 0.875rem;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.05em;
        }
        .status-indicator {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #f18a67;
          animation: pulse 2s infinite;
        }
        .inv-detail {
          color: #d4c8d8;
          font-size: 0.95rem;
          margin: 0;
        }
        @keyframes pulse {
          0%,
          100% {
            opacity: 1;
          }
          50% {
            opacity: 0.4;
          }
        }
        @media (max-width: 768px) {
          .hero {
            min-height: 70vh;
          }
          .hero-content {
            padding: 1.5rem;
          }
          .hero-ctas {
            flex-direction: column;
            align-items: stretch;
          }
        }
      `}</style>
    </section>
  );
}
