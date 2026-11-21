"use client";

import { useEffect, useRef, useState } from "react";
import { useMotionOff } from "@/hooks/use-motion-off";

/**
 * Question Strip + Capability Marquee — Fully Compliant
 * Uses requestAnimationFrame for marquee (no keyframes)
 */

export function QuestionStripCompliant() {
  const marqueeRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const motionOff = useMotionOff();

  useEffect(() => {
    if (motionOff || !marqueeRef.current) return;

    let animationFrame: number;
    let lastTime = Date.now();

    const animate = () => {
      const now = Date.now();
      const delta = (now - lastTime) / 1000; // seconds
      lastTime = now;

      setOffset((prev) => {
        const speed = 20; // pixels per second
        const newOffset = prev + speed * delta;
        const resetPoint = marqueeRef.current ? marqueeRef.current.scrollWidth / 2 : 1000;
        return newOffset >= resetPoint ? 0 : newOffset;
      });

      animationFrame = requestAnimationFrame(animate);
    };

    animationFrame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationFrame);
  }, [motionOff]);

  return (
    <>
      {/* Question strip */}
      <section className="border-y border-[rgba(37,26,48,0.12)] py-[18px]">
        <div className="mx-auto px-7" style={{ width: "min(1200px, calc(100% - 56px))" }}>
          <div className="flex justify-between items-center gap-[18px] max-md:flex-wrap max-md:justify-start">
            <div className="font-mono text-[8px] tracking-[0.13em] text-question-strip-label max-md:w-full max-md:text-[7px]">
              WITNESS ANSWERS
            </div>
            <div className="text-[10px] font-extrabold text-question-strip-text max-md:text-[8px]">
              <span className="font-mono text-[9px] text-question-strip-number mr-2">01</span>
              What really happened
            </div>
            <div className="text-[10px] font-extrabold text-question-strip-text max-md:text-[8px]">
              <span className="font-mono text-[9px] text-question-strip-number mr-2">02</span>
              Where behavior diverged
            </div>
            <div className="text-[10px] font-extrabold text-question-strip-text max-md:text-[8px]">
              <span className="font-mono text-[9px] text-question-strip-number mr-2">03</span>
              What can be proven
            </div>
          </div>
        </div>
      </section>

      {/* Capability marquee */}
      <div className="overflow-hidden bg-marquee-bg border-b border-[rgba(37,26,48,0.1)] py-[14px]">
        <div
          ref={marqueeRef}
          className="whitespace-nowrap"
          style={{ transform: `translateX(-${offset}px)`, willChange: motionOff ? "auto" : "transform" }}
        >
          <div className="inline-flex gap-[38px] max-md:gap-[25px]">
            {/* Duplicate content twice for seamless loop */}
            {[...Array(2)].map((_, setIndex) => (
              <div key={setIndex} className="inline-flex gap-[38px] max-md:gap-[25px]">
                <span className="font-mono text-[8px] tracking-[0.13em] uppercase text-marquee-text max-md:text-[7px]">
                  ● Behavioral trace
                </span>
                <span className="font-mono text-[8px] tracking-[0.13em] uppercase text-marquee-text max-md:text-[7px]">
                  <span className="text-marquee-accent font-medium">↗</span> Causal investigation
                </span>
                <span className="font-mono text-[8px] tracking-[0.13em] uppercase text-marquee-text max-md:text-[7px]">
                  ● Evidence connected
                </span>
                <span className="font-mono text-[8px] tracking-[0.13em] uppercase text-marquee-text max-md:text-[7px]">
                  <span className="text-marquee-accent font-medium">↗</span> Journey intelligence
                </span>
                <span className="font-mono text-[8px] tracking-[0.13em] uppercase text-marquee-text max-md:text-[7px]">
                  ● Release governance
                </span>
                <span className="font-mono text-[8px] tracking-[0.13em] uppercase text-marquee-text max-md:text-[7px]">
                  <span className="text-marquee-accent font-medium">↗</span> Behavioral archaeology
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
