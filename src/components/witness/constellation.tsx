"use client";

// 📖 Docs: obsidian/frontend/webgl-scenes.md — frame clock, in-view loop
/**
 * WITNESS signature visual: a constellation of software events.
 *
 * A fibonacci-distributed sphere of fine star points, projected in 3D with
 * perspective and rotated slowly. The surface breathes through layered sine
 * displacement, so the shape keeps morphing like a living cluster rather than
 * a rigid globe. Colour runs violet (behavioral trace) at the rim to evidence
 * orange (the finding) at the surface, and a handful of bright evidence stars
 * pulse on the shell.
 *
 * Every step scales with dt (perFrame), the loop stops when off screen, and
 * motion-off renders one static frame.
 */

import { useEffect, useRef } from "react";
import { useLoopInView } from "@/hooks/animation/use-loop-in-view";
import { useMotionOff } from "@/hooks/use-motion-off";
import { createFrameClock } from "@/lib/scene/per-frame";

type Star = {
  // unit-sphere position
  ux: number;
  uy: number;
  uz: number;
  // per-star wave phase
  phase: number;
  // 0 = evidence star (bright, orange), 1 = normal star
  tier: 0 | 1;
};

const COUNT_DESKTOP = 2200;
const COUNT_MOBILE = 900;

const fibSphere = (count: number): Star[] => {
  const stars: Star[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    // Keep a hollow channel through the middle: push points outward on x/y so
    // the cluster reads as an open ring, not a solid ball.
    const shell = 0.72 + Math.random() * 0.28;
    stars.push({
      ux: Math.cos(theta) * radius * shell,
      uy: y * shell,
      uz: Math.sin(theta) * radius * shell,
      phase: Math.random() * Math.PI * 2,
      tier: Math.random() < 0.035 ? 0 : 1,
    });
  }
  return stars;
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const Constellation = ({ className }: { className?: string }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const motionOff = useMotionOff();
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const isMobile = window.matchMedia("(max-width: 768px)").matches;
    const stars = fibSphere(isMobile ? COUNT_MOBILE : COUNT_DESKTOP);
    // Ambient far-field stars for atmosphere.
    const ambient = Array.from({ length: isMobile ? 90 : 220 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.1 + 0.3,
      a: Math.random() * 0.5 + 0.12,
    }));

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      const prev = sizeRef.current;
      if (prev.w === w && prev.h === h && prev.dpr === dpr) return;
      sizeRef.current = { w, h, dpr };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();

    const clock = createFrameClock();
    // Smoothly-eased rotation state (radians) and drift.
    let rotY = 0.6;
    let rotX = -0.18;
    let drift = 0;

    const draw = (nowMs: number) => {
      const { dt, t } = clock.tick(nowMs);
      const { w, h } = sizeRef.current;
      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) * 0.34;

      if (!motionOff) {
        rotY += dt * 0.12;
        rotX = -0.18 + Math.sin(t * 0.18) * 0.07;
        drift = Math.sin(t * 0.32) * R * 0.018;
      }

      ctx.clearRect(0, 0, w, h);

      // Ambient field (fixed positions, gentle twinkle).
      for (const s of ambient) {
        const tw = motionOff ? s.a : s.a * (0.55 + 0.45 * Math.sin(t * 1.4 + s.x * 40));
        ctx.globalAlpha = tw;
        ctx.fillStyle = "#8f8f9a";
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);

      type P = { x: number; y: number; depth: number; star: Star; wobble: number };
      const projected: P[] = [];

      for (const star of stars) {
        // Organic surface wave — three layered sines per point.
        const wave = motionOff
          ? 0
          : Math.sin(t * 0.9 + star.phase) * 0.045 +
            Math.sin(t * 0.53 + star.phase * 1.7) * 0.03 +
            Math.cos(t * 0.37 + star.uy * 3.1) * 0.025;
        const s = 1 + wave;

        const x0 = star.ux * s;
        const y0 = star.uy * s;
        const z0 = star.uz * s;

        // Rotate around Y then X.
        const x1 = x0 * cosY - z0 * sinY;
        const z1 = x0 * sinY + z0 * cosY;
        const y1 = y0 * cosX - z1 * sinX;
        const z2 = y0 * sinX + z1 * cosX;

        // Perspective: nearer (z2 > 0 toward viewer) is bigger/brighter.
        const persp = 1 / (1.9 - z2 * 0.55);
        const px = cx + x1 * R * 1.9 * persp;
        const py = cy + y1 * R * 1.9 * persp + drift;
        projected.push({ x: px, y: py, depth: z2, star, wobble: wave });
      }

      // Sort back-to-front so nearer stars paint over farther ones.
      projected.sort((a, b) => a.depth - b.depth);

      // Faint link lines between close neighbors — the "trace mesh".
      ctx.lineWidth = 0.5;
      for (let i = 0; i < projected.length; i += 1) {
        const a = projected[i];
        if (a.star.tier === 0) continue;
        for (let j = i + 1; j < projected.length; j += 7) {
          const b = projected[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d2 = dx * dx + dy * dy;
          const limit = (R * 0.16) ** 2;
          if (d2 < limit) {
            const alpha = 0.05 * (1 - d2 / limit) * (0.5 + a.depth * 0.5);
            ctx.strokeStyle = `rgba(139,92,246,${Math.max(0, alpha)})`;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      // Stars.
      for (const p of projected) {
        // Depth 0..1 (clamped — perspective can push z slightly past ±1).
        const d = Math.min(1, Math.max(0.001, (p.depth + 1) / 2));
        // Vertical gradient: violet at the top, evidence orange at the bottom.
        const vy = Math.min(1, Math.max(0, (p.y - (cy - R)) / (R * 2)));
        const r = Math.round(lerp(139, 255, vy * 0.85));
        const g = Math.round(lerp(92, 87, vy));
        const bch = Math.round(lerp(246, 34, vy * 0.85));

        if (p.star.tier === 0) {
          // Evidence star — bright core, pulsing halo.
          const pulse = motionOff ? 0.8 : 0.55 + 0.45 * Math.sin(t * 2.1 + p.star.phase);
          const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 16 * d);
          halo.addColorStop(0, `rgba(255,87,34,${0.5 * pulse})`);
          halo.addColorStop(1, "rgba(255,87,34,0)");
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 16 * d, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#ff7a45";
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.7 + d * 1.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#fff1e8";
          ctx.beginPath();
          ctx.arc(p.x, p.y, 0.9, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }

        const alpha = 0.18 + d * 0.62;
        const size = 0.5 + d * 1.35;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = `rgb(${r},${g},${bch})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
        ctx.fill();
        // Bright near stars get a tiny glow.
        if (d > 0.82) {
          ctx.globalAlpha = alpha * 0.35;
          ctx.beginPath();
          ctx.arc(p.x, p.y, size * 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      // A single orbit path sweeping the shell — the "behavioral trace" arc.
      if (!motionOff) {
        ctx.strokeStyle = "rgba(255,87,34,0.16)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        const arcPhase = t * 0.35;
        for (let k = 0; k <= 60; k++) {
          const ang = arcPhase + (k / 60) * Math.PI * 1.4;
          const ox = Math.cos(ang) * 1.04;
          const oz = Math.sin(ang) * 1.04;
          const x1 = ox * cosY - oz * sinY;
          const z1 = ox * sinY + oz * cosY;
          const y1 = 0 * cosX - z1 * sinX;
          const z2 = 0 * sinX + z1 * cosX;
          const persp = 1 / (1.9 - z2 * 0.55);
          const px = cx + x1 * R * 1.9 * persp;
          const py = cy + y1 * R * 1.9 * persp + drift;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    };

    // Expose draw so the in-view loop calls it; keep a fallback single frame.
    drawRef.current = draw;
    draw(performance.now());
  }, [motionOff]);

  const drawRef = useRef<(nowMs: number) => void>(() => {});

  useLoopInView(wrapRef, (time) => {
    if (!motionOff) drawRef.current(time);
  });

  // While motion is off, paint a single static frame.
  useEffect(() => {
    if (motionOff) drawRef.current(performance.now());
  }, [motionOff]);

  return (
    <div ref={wrapRef} className={className} aria-hidden="true">
      <canvas ref={canvasRef} className="block size-full" />
    </div>
  );
};
