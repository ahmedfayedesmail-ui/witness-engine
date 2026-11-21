"use client";

/**
 * WITNESS V3 Hero — Spring-Compliant Version
 * Two-column grid with behavioral investigation visualization
 * All motion uses approved springs or simple CSS transitions
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSpring, animated } from "@react-spring/web";
import { useMotionOff } from "@/hooks/use-motion-off";

export function HeroV3() {
  const motionOff = useMotionOff();

  // Evidence point position (0 to 1 along path)
  const [pathProgress, setPathProgress] = useState(0);

  // Continuous loop for evidence point
  useEffect(() => {
    if (motionOff) return;

    let animationFrame: number;
    const startTime = Date.now();

    const animate = () => {
      const elapsed = Date.now() - startTime;
      const progress = (elapsed % 5000) / 5000; // 5 second loop
      setPathProgress(progress);
      animationFrame = requestAnimationFrame(animate);
    };

    animationFrame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationFrame);
  }, [motionOff]);

  // Calculate evidence point position along path
  const getPathPoint = (t: number) => {
    // Approximate the path with bezier curve points
    const x = 80 + (520 - 80) * t;
    const y = 450 - Math.sin(t * Math.PI) * 100 - t * 170;
    return { x, y };
  };

  const evidencePos = getPathPoint(pathProgress);

  // Float animation for evidence card
  const floatSpring = useSpring({
    from: { transform: "translateY(0px)" },
    to: { transform: "translateY(-7px)" },
    loop: !motionOff,
    config: { duration: 2750 },
    reverse: true,
  });

  return (
    <section className="relative isolate overflow-hidden bg-hero-bg text-hero-text pt-[65px] pb-0 min-h-[745px] max-md:pt-[43px] max-md:min-h-0">
      {/* Decorative orbits - static circles when motion is off */}
      <div
        className="absolute w-[760px] h-[760px] -right-[245px] -top-[285px] border border-[rgba(255,255,255,0.07)] rounded-full pointer-events-none -z-10 max-md:hidden"
        aria-hidden="true"
      />
      <div
        className="absolute w-[520px] h-[520px] -right-[126px] -top-[160px] border border-dashed border-[rgba(255,255,255,0.07)] rounded-full pointer-events-none -z-10 max-md:hidden"
        aria-hidden="true"
      />

      <div className="mx-auto px-7 max-md:px-[18px]" style={{ width: "min(1200px, calc(100% - 56px))" }}>
        {/* Two-column grid */}
        <div className="grid items-center gap-[30px] min-h-[600px] relative z-[2] max-md:grid-cols-1 max-md:gap-0 max-md:min-h-0" style={{ gridTemplateColumns: ".92fr 1.08fr" }}>
          {/* Left: Copy */}
          <div className="py-1 pb-[82px] max-w-[600px] max-md:py-0 max-md:pb-0 max-md:max-w-[680px]">
            {/* Eyebrow */}
            <div className="flex items-center gap-2.5 font-mono text-[9px] font-semibold tracking-[0.14em] uppercase text-hero-label max-md:text-[7px]">
              <span className="w-[7px] h-[7px] bg-hero-accent rounded-full shadow-[0_0_0_4px_rgba(241,138,103,0.13)]" />
              The behavioral truth layer for software
            </div>

            {/* Headline */}
            <h1 className="text-[clamp(57px,6.1vw,88px)] leading-[0.99] tracking-[-0.085em] my-[25px] text-hero-title max-w-[650px] max-md:text-[clamp(46px,11.5vw,60px)] max-md:leading-[1.02] max-md:my-[19px] max-md:mb-[15px]">
              Software leaves a trail. WITNESS finds the <em className="font-serif text-hero-accent not-italic font-normal tracking-[-0.05em]">truth</em>.
            </h1>

            <p className="max-w-[470px] text-hero-description text-[13px] leading-[1.95] m-0 max-md:text-[11px] max-md:leading-[1.8]">
              Follow behavior across real journeys, expose the moment a system diverges, and connect every finding back to the evidence that explains it.
            </p>

            <div className="flex gap-3 flex-wrap mt-[30px] max-md:mt-[21px] max-md:gap-2">
              <Link
                href="/contact"
                className="inline-flex items-center justify-center gap-3 bg-hero-accent text-hero-cta-text border border-hero-accent rounded-[4px] px-[18px] py-[14px] text-[11px] font-extrabold transition-all duration-200 hover:bg-hero-cta-bg-hover hover:-translate-y-0.5 max-md:text-[9px] max-md:px-3 max-md:py-3"
              >
                Enter the investigation <span className="text-base">↗</span>
              </Link>
              <Link
                href="#how-it-works"
                className="inline-flex items-center justify-center gap-3 bg-transparent text-hero-secondary-button-text border border-[rgba(255,255,255,0.28)] rounded-[4px] px-[18px] py-[14px] text-[11px] font-extrabold transition-all duration-200 hover:bg-[rgba(255,255,255,0.06)] hover:-translate-y-0.5 max-md:text-[9px] max-md:px-3 max-md:py-3"
              >
                See how it works
              </Link>
            </div>

            <div className="font-mono text-[8px] tracking-[0.13em] text-hero-disclaimer mt-[30px] max-md:text-[6px] max-md:mt-[18px]">
              Authorization-first: <span className="text-hero-accent font-medium">only targets you own or are authorized to assess</span>
            </div>
          </div>

          {/* Right: Scene */}
          <div className="h-[545px] relative min-w-0 overflow-hidden max-md:h-[315px] max-md:mt-0">
            <div
              className="absolute border border-[rgba(255,255,255,0.12)] pointer-events-none max-md:inset-[2%_-4%_4%]"
              style={{
                inset: "6% 0 5% 0",
                clipPath: "polygon(0 0, 100% 7%, 100% 91%, 0 100%)"
              }}
              aria-hidden="true"
            />

            <div className="absolute top-[4%] left-[5%] right-[2%] flex justify-between gap-2 font-mono text-[8px] tracking-[0.12em] text-hero-scene-meta uppercase max-md:top-[1%] max-md:left-0 max-md:right-0 max-md:text-[6px]">
              <span>Live investigation</span>
              <span><span className="text-hero-scene-highlight font-medium">4/4</span> phases complete</span>
            </div>

            <div className="absolute top-[14%] left-[5%] grid gap-[7px] font-mono text-[7px] tracking-[0.1em] text-hero-scene-detail z-[2] max-md:top-[10%] max-md:left-0 max-md:text-[6px]">
              <div><strong className="text-hero-scene-label font-normal">Session:</strong> buyer-checkout-047</div>
              <div><strong className="text-hero-scene-label font-normal">Route:</strong> /cart → /checkout → /payment</div>
              <div><strong className="text-hero-scene-label font-normal">Persona:</strong> Authenticated buyer</div>
            </div>

            {/* Background network */}
            <svg className="absolute inset-0 w-full h-full opacity-[0.44]" viewBox="0 0 600 545" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <path d="M50,100 Q150,80 200,120 T350,150 Q450,180 550,140" stroke="rgba(222,209,228,0.34)" strokeWidth="1" strokeDasharray="2 8" fill="none" />
              <path d="M80,200 Q180,220 280,190 T480,210" stroke="rgba(222,209,228,0.34)" strokeWidth="1" strokeDasharray="2 8" fill="none" />
              <circle cx="200" cy="120" r="2.5" fill="#d8cbdc" />
              <circle cx="350" cy="150" r="2.5" fill="#d8cbdc" />
            </svg>

            {/* Main route path */}
            <svg className="absolute inset-0 w-full h-full overflow-visible z-[2]" viewBox="0 0 600 545" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path
                d="M80,450 Q150,400 200,350 T300,250 Q350,200 400,220 T520,280"
                stroke="rgba(238,223,237,0.34)"
                strokeWidth="2.4"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M80,450 Q150,400 200,350 T300,250 Q350,200 400,220 T520,280"
                stroke="rgba(241,138,103,0.34)"
                strokeWidth="9"
                strokeLinecap="round"
                fill="none"
                style={{ filter: "blur(6px)" }}
              />
              <path
                d="M80,450 Q150,400 200,350 T300,250 Q350,200 400,220 T520,280"
                stroke="currentColor"
                className="text-hero-accent"
                strokeWidth="2.3"
                strokeLinecap="round"
                fill="none"
              />

              {/* Evidence point (animated position) */}
              <circle
                cx={evidencePos.x}
                cy={evidencePos.y}
                r="6"
                fill="#ffe2d2"
                stroke="currentColor"
                className="text-hero-accent"
                strokeWidth="2"
                style={{ filter: "drop-shadow(0 0 8px rgba(241,138,103,0.9))" }}
              />
            </svg>

            {/* Focus lens */}
            <div className="absolute w-[220px] h-[220px] left-[58%] top-[51%] -translate-x-1/2 -translate-y-1/2 border border-[rgba(255,239,235,0.42)] rounded-full z-[3] pointer-events-none shadow-[0_0_42px_rgba(241,138,103,0.10),inset_0_0_34px_rgba(241,138,103,0.06)] max-md:w-[150px] max-md:h-[150px] max-md:left-[38%]">
              <div className="absolute border border-[rgba(255,240,235,0.20)] rounded-full max-md:inset-[9px]" style={{ inset: "15px" }} />
              <div className="absolute border border-dashed border-[rgba(255,225,215,0.28)] rounded-full max-md:inset-[29px]" style={{ inset: "43px" }} />
              <div className="absolute left-0 right-0 top-1/2 h-px bg-[rgba(255,240,235,0.16)]" />
              <div className="absolute top-0 bottom-0 left-1/2 w-px bg-[rgba(255,240,235,0.16)]" />
              <div className="absolute left-1/2 top-1/2 w-[15px] h-[15px] -translate-x-1/2 -translate-y-1/2 border-[3px] border-[var(--raw-color-terracotta-border)] bg-hero-accent rounded-full shadow-[0_0_0_8px_rgba(241,138,103,0.17),0_0_30px_rgba(241,138,103,0.8)] max-md:w-[13px] max-md:h-[13px]" />
              <div className="absolute left-[calc(50%+24px)] top-[calc(50%-19px)] whitespace-nowrap font-mono text-[7px] tracking-[0.13em] text-hero-scene-focus-label max-md:text-[6px] max-md:left-[calc(50%+18px)]">
                ACTIVE SCAN
              </div>
            </div>

            {/* Readout panel */}
            <div className="absolute top-[14%] right-0 w-[185px] p-[14px] bg-[rgba(38,28,48,0.9)] border border-[rgba(239,222,239,0.22)] z-[4] backdrop-blur-[12px] shadow-[0_18px_40px_rgba(0,0,0,0.16)] max-md:top-[9%] max-md:right-0 max-md:w-[128px] max-md:p-[9px]">
              <div className="flex justify-between font-mono text-[7px] tracking-[0.1em] text-hero-scene-finding max-md:text-[6px]">
                <span>Investigation</span>
                <i className="w-1.5 h-1.5 bg-hero-accent rounded-full opacity-80" />
              </div>
              <div className="font-mono text-[34px] tracking-[-0.08em] my-[10px] leading-none max-md:text-[24px] max-md:my-[7px]">047</div>
              <div className="text-[10px] font-extrabold max-md:text-[8px]">Correlating</div>
              <div className="font-mono text-[7px] leading-[1.7] text-hero-scene-description mt-[7px] max-md:text-[6px] max-md:mt-1">
                Trace complete. Evidence ready for review. Contradiction detected at checkout boundary.
              </div>
              <div className="h-0.5 mt-3 bg-[rgba(255,255,255,0.12)] max-md:mt-2">
                <i className="block h-full w-[32%] bg-hero-progress-bar" />
              </div>
            </div>

            {/* Evidence card with spring float */}
            <animated.div
              className="absolute right-0 bottom-[7%] w-[252px] bg-hero-evidence-bg text-hero-evidence-text p-[15px_16px] border-l-4 border-hero-progress-bar z-[5] shadow-[0_24px_52px_rgba(0,0,0,0.3)] max-md:w-[185px] max-md:right-0 max-md:bottom-[1%] max-md:p-[10px_11px]"
              style={motionOff ? {} : floatSpring}
            >
              <small className="flex justify-between gap-2 font-mono text-[7px] tracking-[0.1em] text-hero-evidence-contradiction max-md:text-[6px]">
                <span>CONTRADICTION</span>
                <span>CHK-047</span>
              </small>
              <strong className="block text-[11px] my-[9px_0_5px] font-bold max-md:text-[9px] max-md:my-[6px_0_4px]">
                Free shipping rule violated
              </strong>
              <p className="text-[8px] leading-[1.65] text-hero-evidence-muted m-0 max-md:text-[7px]">
                Expected: Free shipping for orders &gt; $100. Observed: $15 shipping applied to $125 order.
              </p>
              <div className="border-t border-hero-evidence-border pt-[9px] mt-[10px] flex justify-between font-mono text-[7px] text-hero-evidence-meta max-md:text-[6px] max-md:mt-[7px] max-md:pt-[7px]">
                <span>Evidence bundle</span>
                <span>checkout-047.jsonl</span>
              </div>
            </animated.div>
          </div>
        </div>
      </div>

      {/* Hero bottom strip */}
      <div className="relative z-[5] border-t border-hero-strip-border py-[17px_0_19px] bg-hero-strip-bg max-md:py-[12px_0]">
        <div className="mx-auto px-7" style={{ width: "min(1200px, calc(100% - 56px))" }}>
          <div className="flex items-center justify-between gap-[15px] max-md:flex-wrap max-md:gap-2">
            <div className="font-mono text-[7px] tracking-[0.13em] text-hero-sequence-label max-md:text-[6px] max-md:w-full">
              INVESTIGATION SEQUENCE
            </div>
            <div className="flex items-center gap-3 font-mono text-[8px] text-hero-sequence-text tracking-[0.1em] max-md:gap-[6px] max-md:text-[6px]">
              <span>Source</span>
              <i className="h-px w-[23px] bg-hero-progress-bar max-md:w-[10px]" />
              <span>State</span>
              <i className="h-px w-[23px] bg-hero-progress-bar max-md:w-[10px]" />
              <span>Journey</span>
              <i className="h-px w-[23px] bg-hero-progress-bar max-md:w-[10px]" />
              <span>Evidence</span>
            </div>
            <div className="font-mono text-[7px] tracking-[0.13em] text-hero-sequence-label max-md:text-[6px]">
              Scroll to explore
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
