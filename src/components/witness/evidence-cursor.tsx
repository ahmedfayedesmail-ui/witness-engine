"use client";

// 📖 Docs: .claude/rules/motion.md — loops read useMotionOff
/**
 * Evidence cursor — a small orange point that follows the pointer with a
 * trailing dot, growing and warming on interactive elements. Desktop only
 * (hover-capable, fine pointer); the native cursor stays visible for
 * accessibility. Hidden entirely under reduced motion / robot form.
 */

import { useSpring, animated } from "@react-spring/web";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useMotionOff } from "@/hooks/use-motion-off";

const FINE_POINTER = "(hover: hover) and (pointer: fine)";

const subscribePointer = (cb: () => void) => {
  const mq = window.matchMedia(FINE_POINTER);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const getFinePointer = () => window.matchMedia(FINE_POINTER).matches;
const getServerSnapshot = () => false;

export const EvidenceCursor = () => {
  const motionOff = useMotionOff();
  const finePointer = useSyncExternalStore(subscribePointer, getFinePointer, getServerSnapshot);
  const [active, setActive] = useState(false);
  const activeRef = useRef(false);

  const [lead, leadApi] = useSpring(() => ({ x: -100, y: -100, scale: 1 }));
  const [trail, trailApi] = useSpring(() => ({ x: -100, y: -100, opacity: 0 }));

  useEffect(() => {
    if (motionOff || !finePointer) return;

    const onMove = (e: PointerEvent) => {
      leadApi.start({ x: e.clientX, y: e.clientY });
      trailApi.start({ x: e.clientX, y: e.clientY, opacity: 1 });
      const el = e.target as HTMLElement | null;
      const interactive = Boolean(
        el?.closest("a, button, [role='button'], input, textarea, select, label, [data-cursor-grow]"),
      );
      if (activeRef.current !== interactive) {
        activeRef.current = interactive;
        leadApi.start({ scale: interactive ? 2.4 : 1 });
        setActive(interactive);
      }
    };
    const onLeave = () => trailApi.start({ opacity: 0 });

    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, [leadApi, trailApi, motionOff, finePointer]);

  if (!finePointer || motionOff) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[120]" aria-hidden="true">
      {/* Trail — a soft, wide dot that lags behind */}
      <animated.div
        className="absolute h-1.5 w-1.5 rounded-full"
        style={{
          x: trail.x.to((v) => v - 3),
          y: trail.y.to((v) => v - 3),
          opacity: trail.opacity,
          background: "rgba(255,87,34,0.35)",
          filter: "blur(2px)",
        }}
      />
      {/* Lead — the evidence point, mixed-blend so it lights what it crosses */}
      <animated.div
        className="absolute h-3 w-3 rounded-full"
        style={{
          x: lead.x.to((v) => v - 6),
          y: lead.y.to((v) => v - 6),
          scale: lead.scale,
          background: active ? "rgba(255,87,34,0.95)" : "rgba(255,87,34,0.8)",
          boxShadow: "0 0 14px 2px rgba(255,87,34,0.5)",
        }}
      />
    </div>
  );
};
