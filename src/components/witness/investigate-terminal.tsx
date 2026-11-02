"use client";

// 📖 Docs: .claude/rules/motion.md — discrete transitions only for hover state
/**
 * Investigate terminal — a small, honest CLI demo.
 *
 * The visitor picks one of the real WITNESS investigations from the tab strip;
 * the terminal types that command's output. Every command, flag and output
 * line below is taken from the real `witness --help` surface (v0.9.1) and the
 * documented behaviour — no invented subcommands.
 *
 * Micro-interaction: the "copy command" button reports Copying… then Copied,
 * the pattern measured on the reference sites.
 */

import { useEffect, useRef, useState } from "react";
import { useMotionOff } from "@/hooks/use-motion-off";
export type TerminalStep = {
  id: string;
  tab: string;
  command: string;
  lines: { text: string; tone?: "muted" | "evidence" | "ok" }[];
};

const STEPS: TerminalStep[] = [
  {
    id: "scan",
    tab: "Scan",
    command: "witness scan --url https://app.example.com --grant grant.json",
    lines: [
      { text: "Observing runtime behaviour under the write guard…", tone: "muted" },
      { text: "  GET  /checkout            200", tone: "muted" },
      { text: "  POST /api/orders          201", tone: "muted" },
      { text: "  → payment.confirmed(149.99) — inventory.unreserved", tone: "evidence" },
      { text: "Evidence chain written to ./witness-run", tone: "ok" },
    ],
  },
  {
    id: "replay",
    tab: "Replay",
    command: "witness replay --bundle ./witness-run --grant grant.json --check BUSINESS-TRUTH-001",
    lines: [
      { text: "Re-running BUSINESS-TRUTH-001 under the write guard…", tone: "muted" },
      { text: "  claim   ORDER-4221 says \"completed\"", tone: "muted" },
      { text: "  state   order.status = pending", tone: "evidence" },
      { text: "  verdict CONTRADICTION (reproduced)", tone: "evidence" },
      { text: "exit 0 — reproduced", tone: "ok" },
    ],
  },
  {
    id: "claims",
    tab: "Claims",
    command: "witness claims report --bundle ./witness-run --replay ./replay-run --fail-on contradiction",
    lines: [
      { text: "Reading verified evidence chains only…", tone: "muted" },
      { text: "  CONSISTENT    balance-on-account", tone: "muted" },
      { text: "  CONTRADICTION order-4221-status", tone: "evidence" },
      { text: "Report written: claims-report.md", tone: "ok" },
      { text: "exit 10 — a claim is CONTRADICTION", tone: "evidence" },
    ],
  },
  {
    id: "verify",
    tab: "Verify",
    command: "witness gate --bundle ./witness-run --evidence-public-key publisher.pem",
    lines: [
      { text: "Verifying publisher signature on the signed manifest…", tone: "muted" },
      { text: "  result.json bound to manifest  ✓", tone: "muted" },
      { text: "  evidence digest SHA-256        ✓", tone: "muted" },
      { text: "  Ed25519 signature              ✓", tone: "ok" },
      { text: "Gate: Reporting Only — not blocking", tone: "muted" },
    ],
  },
];

const TONE_CLASS: Record<NonNullable<TerminalStep["lines"][number]["tone"]>, string> = {
  muted: "text-foreground-secondary",
  evidence: "text-action-primary",
  ok: "text-emerald-400",
};

export const InvestigateTerminal = () => {
  const [active, setActive] = useState(0);
  const [shown, setShown] = useState(STEPS[0].lines.length);
  const [copied, setCopied] = useState<"idle" | "copying" | "done">("idle");
  const motionOff = useMotionOff();
  const timers = useRef<number[]>([]);

  const step = STEPS[active];

  // On tab change, reveal lines one by one. Off (reduced motion / robot) → all at once.
  // setState runs inside the timeout callbacks, never synchronously in the effect body.
  useEffect(() => {
    if (motionOff) return;
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    step.lines.forEach((_, i) => {
      const id = window.setTimeout(() => setShown((s) => (i + 1 > s ? i + 1 : s)), 260 + i * 380);
      timers.current.push(id);
    });
    return () => timers.current.forEach((t) => window.clearTimeout(t));
  }, [active, motionOff, step.lines]);

  const selectStep = (i: number) => {
    if (i === active) return;
    setShown(motionOff ? STEPS[i].lines.length : 0);
    setActive(i);
  };

  const copy = async () => {
    try {
      setCopied("copying");
      await navigator.clipboard.writeText(step.command);
      setCopied("done");
      window.setTimeout(() => setCopied("idle"), 1600);
    } catch {
      setCopied("idle");
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-white/10 bg-surface-terminal">
      {/* Tab strip */}
      <div className="flex flex-wrap items-center gap-1 border-b border-white/10 px-3 py-2">
        {STEPS.map((s, i) => (
          <button
            key={s.id}
            type="button"
            onClick={() => selectStep(i)}
            aria-pressed={i === active}
            className={`rounded-md px-3 py-1.5 font-mono text-xs transition-colors duration-[var(--duration-fast)] ${
              i === active
                ? "bg-action-primary/15 text-action-primary"
                : "text-foreground-secondary hover:bg-white/5 hover:text-foreground"
            }`}
          >
            {s.tab}
          </button>
        ))}
        <button
          type="button"
          onClick={copy}
          className="ml-auto rounded-md border border-white/10 px-3 py-1.5 font-mono text-xs text-foreground-secondary transition-colors duration-[var(--duration-fast)] hover:border-action-primary/40 hover:text-foreground"
        >
          {copied === "copying" ? "Copying…" : copied === "done" ? "Copied" : "Copy command"}
        </button>
      </div>

      {/* Terminal body */}
      <div className="px-5 py-5 font-mono text-[13px] leading-relaxed sm:text-sm">
        <div className="flex gap-2">
          <span className="select-none text-action-primary">$</span>
          <span className="break-all text-foreground">{step.command}</span>
        </div>
        <div className="mt-3 space-y-1.5">
          {step.lines.slice(0, shown).map((line, i) => (
            <div key={i} className={`pl-4 ${TONE_CLASS[line.tone ?? "muted"]}`}>
              {line.text}
            </div>
          ))}
          {shown < step.lines.length && (
            <span className="inline-block h-4 w-2 animate-pulse bg-action-primary/70" />
          )}
        </div>
      </div>
    </div>
  );
};
