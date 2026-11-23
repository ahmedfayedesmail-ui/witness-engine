"use client";

// 📖 Docs: .claude/rules/motion.md → SpringTrigger mode="scrub"
/**
 * Trace spine — a vertical SVG path that draws itself as the page scrolls,
 * with evidence nodes lighting up as the stroke passes them. This is the
 * through-line of the investigation narrative: the reader literally traces
 * the path from observed event to signed evidence.
 *
 * Uses <SpringTrigger mode="scrub"> so progress is bound to scroll position
 * (no keyframes); motion-off renders the full, already-drawn path.
 */

import { animated, useSpring } from "@react-spring/web";
import { useEffect, useRef } from "react";
import { useMotionOff } from "@/hooks/use-motion-off";

type Node = { at: number; label: string };

/** A dependency-free min-clamp. */
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export const TraceSpine = ({ nodes }: { nodes: Node[] }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const motionOff = useMotionOff();

  const [{ dash }, dashApi] = useSpring(() => ({ dash: 0 }));

  useEffect(() => {
    const paint = (p: number) => {
      dashApi.start({ dash: p, immediate: motionOff });
      nodes.forEach((n, i) => {
        const lit = p >= n.at - 0.04;
        const dot = nodeRefs.current[i];
        if (!dot) return;
        dot.style.opacity = lit ? "1" : "0.25";
        dot.style.background = lit ? "#ff5722" : "rgba(255,255,255,0.25)";
        dot.style.boxShadow = lit ? "0 0 16px 4px rgba(255,87,34,0.45)" : "none";
      });
    };

    if (motionOff) {
      paint(1);
      return;
    }

    const onScroll = () => {
      const el = wrapRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const start = vh * 0.85;
      const end = -rect.height + vh * 0.25;
      paint(clamp01((start - rect.top) / (start - end)));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [dashApi, motionOff, nodes]);

  return (
    <div ref={wrapRef} className="pointer-events-none absolute inset-y-0 left-0 w-full" aria-hidden="true">
      <svg
        className="h-full w-full"
        viewBox="0 0 100 1000"
        preserveAspectRatio="none"
        fill="none"
      >
        <defs>
          <linearGradient id="trace-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8b5cf6" />
            <stop offset="60%" stopColor="#a855f7" />
            <stop offset="100%" stopColor="#ff5722" />
          </linearGradient>
        </defs>
        {/* Ghost spine (un-drawn remainder) */}
        <path
          d="M 14 0 C 22 140, 6 260, 18 400 S 10 620, 24 780 S 12 940, 20 1000"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="0.6"
          strokeLinecap="round"
        />
        {/* Drawn spine */}
        <animated.path
          d="M 14 0 C 22 140, 6 260, 18 400 S 10 620, 24 780 S 12 940, 20 1000"
          stroke="url(#trace-grad)"
          strokeWidth="0.8"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={dash.to((v) => 1 - v)}
        />
      </svg>

      {/* Evidence nodes — light up as the trace passes them */}
      {nodes.map((n, i) => (
        <div
          key={n.label}
          className="absolute left-[14%] -translate-x-1/2"
          style={{ top: `${n.at * 100}%` }}
        >
          <span
            ref={(el) => {
              nodeRefs.current[i] = el;
            }}
            className="block h-1.5 w-1.5 rounded-full"
            style={{ background: "rgba(255,255,255,0.25)", transition: "background var(--duration-normal) var(--ease-entrance), box-shadow var(--duration-slow) var(--ease-entrance)" }}
          />
        </div>
      ))}
    </div>
  );
};
