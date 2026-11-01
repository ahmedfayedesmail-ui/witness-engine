import Link from "next/link";
import { RobotProvider, RobotView } from "@/components/common/robot-view";
import { Constellation } from "@/components/witness/constellation";
import { EvidenceCursor } from "@/components/witness/evidence-cursor";
import { InvestigateTerminal } from "@/components/witness/investigate-terminal";
import { TraceSpine } from "@/components/witness/trace-spine";
import { Inview } from "@/components/animation/springs/in-view";

/**
 * WITNESS homepage — behavioural investigation platform.
 *
 * Art direction: a forensic night sky. A living constellation of software
 * events (violet rim → evidence-orange surface) opens the page; the reader
 * then traces an investigation down a scroll-drawn spine, and a single
 * editorial light section breaks the dark rhythm for the product explanation.
 */

const CLAIMS = [
  { value: "0", label: "writes outside the guard" },
  { value: "SHA-256", label: "digest on every finding" },
  { value: "Ed25519", label: "publisher signature" },
];

const CAPABILITIES = [
  {
    title: "Behavioural trace",
    body: "Every request, state transition and side effect in the run is captured under a write guard and chained with a hash.",
  },
  {
    title: "Causal replay",
    body: "Re-run one BUSINESS-TRUTH finding from its bundle. A contradiction is only reported if it reproduces — exit 0 reproduced, 22 refused.",
  },
  {
    title: "Claims report",
    body: "Each declared claim becomes CONSISTENT, CONTRADICTION or NOT DECIDED. CI fails the build with --fail-on contradiction.",
  },
  {
    title: "Signed evidence",
    body: "The signed manifest names result.json's digest. The gate reads result.json only from a publisher-authenticated bundle.",
  },
  {
    title: "Release gate",
    body: "Reporting Only by default. --strict is the Enterprise Shield blocking mode — it refuses a bundle whose signature does not verify.",
  },
  {
    title: "Read-only boundary",
    body: "Only GET and HEAD reach the target unless a write is explicitly allowlisted. Restricted addresses are denied by default.",
  },
];

const STEPS = [
  {
    n: "01",
    title: "Authorize the target",
    body: "Prove you control the target before any observation. A grant binds the URL to your repository.",
    cmd: "witness target authorize-local --url https://app.example.com --repo .",
  },
  {
    n: "02",
    title: "Observe under the guard",
    body: "A bounded scan records the behavioural trace. Writes are blocked; every request is hashed into a chain.",
    cmd: "witness scan --url https://app.example.com --grant grant.json",
  },
  {
    n: "03",
    title: "Replay the finding",
    body: "Re-run the one finding that matters. It is reported only if the trace reproduces it.",
    cmd: "witness replay --bundle ./witness-run --grant grant.json --check BUSINESS-TRUTH-001",
  },
  {
    n: "04",
    title: "Verify the evidence",
    body: "The gate reads result.json only from the signed manifest, and checks the Ed25519 publisher signature.",
    cmd: "witness gate --bundle ./witness-run --evidence-public-key publisher.pem",
  },
];

export const HomeView = ({ robot = false }: { robot?: boolean }) => {
  return (
    <RobotProvider robot={robot}>
      {robot && <RobotView />}
      <EvidenceCursor />

      <header className="fixed inset-x-0 top-0 z-50 border-b border-white/[0.06] bg-[color-mix(in_oklab,var(--background)_82%,transparent)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[88rem] items-center justify-between px-5 py-4 sm:px-8">
          <Link href="/" className="flex items-center gap-2.5 no-underline">
            <svg width="22" height="22" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <path d="M 4 28 L 12 16 L 20 20 L 28 4" stroke="#8b5cf6" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="20" cy="20" r="3" fill="#ff5722" />
            </svg>
            <span className="text-[15px] font-medium tracking-[0.14em] text-foreground">WITNESS</span>
          </Link>
          <nav className="hidden items-center gap-8 md:flex">
            <a href="#investigate" className="text-[13px] tracking-wide text-foreground-secondary transition-colors duration-[var(--duration-fast)] hover:text-foreground">
              How it works
            </a>
            <a href="#pricing" className="text-[13px] tracking-wide text-foreground-secondary transition-colors duration-[var(--duration-fast)] hover:text-foreground">
              Pricing
            </a>
            <a
              href="mailto:support@witness-engine.com?subject=WITNESS%20access%20request"
              className="rounded-full border border-white/15 px-5 py-2 text-[13px] font-medium text-foreground transition-colors duration-[var(--duration-fast)] hover:border-action-primary hover:bg-action-primary/10"
            >
              Request access
            </a>
          </nav>
          <a
            href="mailto:support@witness-engine.com?subject=WITNESS%20access%20request"
            className="rounded-full bg-action-primary px-5 py-2 text-[13px] font-medium text-white md:hidden"
          >
            Access
          </a>
        </div>
      </header>

      <main className="relative">
        {/* HERO — forensic night sky */}
        <section className="relative flex min-h-lvh flex-col justify-center overflow-hidden px-5 pt-28 sm:px-8">
          {/* Constellation sits behind, inset to the right on desktop */}
          <div className="pointer-events-none absolute inset-0">
            <Constellation className="absolute right-0 top-0 h-full w-full opacity-90 lg:left-auto lg:w-[62%]" />
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_30%_40%,transparent_0%,var(--background)_72%)]" />
          </div>

          <div className="relative z-10 mx-auto w-full max-w-[88rem] py-16">
            <div className="max-w-[46rem]">
              <Inview from={{ opacity: 0, transform: "translateY(18px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once">
                <p className="mb-7 font-mono text-[11px] tracking-[0.32em] text-action-primary">
                  BEHAVIOURAL INVESTIGATION
                </p>
              </Inview>
              <Inview from={{ opacity: 0, transform: "translateY(22px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once" delayIn={120}>
                <h1 className="text-[clamp(2.9rem,7.4vw,6.6rem)] font-light leading-[0.98] tracking-[-0.035em] text-foreground">
                  What your software
                  <br />
                  <span className="text-action-primary">actually did</span>
                </h1>
              </Inview>
              <Inview from={{ opacity: 0, transform: "translateY(22px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once" delayIn={240}>
                <p className="mt-8 max-w-[34rem] text-[clamp(1rem,1.6vw,1.2rem)] font-extralight leading-relaxed text-foreground-secondary">
                  WITNESS traces software behaviour, reproduces contradictions, and hands you crypto­graphically signed evidence
                  for what happened in production. Not logs. Not spans. A trace you can defend.
                </p>
              </Inview>

              <Inview from={{ opacity: 0, transform: "translateY(22px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once" delayIn={360}>
                <div className="mt-10 flex flex-wrap items-center gap-4">
                  <a
                    href="mailto:support@witness-engine.com?subject=WITNESS%20access%20request"
                    className="rounded-full bg-action-primary px-7 py-3.5 text-sm font-medium text-white transition-colors duration-[var(--duration-fast)] hover:bg-action-primary-hover"
                  >
                    Request access
                  </a>
                  <a
                    href="#investigate"
                    className="rounded-full border border-white/15 px-7 py-3.5 text-sm font-medium text-foreground transition-colors duration-[var(--duration-fast)] hover:border-action-primary"
                  >
                    Trace an investigation ↓
                  </a>
                </div>
              </Inview>
            </div>
          </div>

          {/* Claim strip */}
          <div className="relative z-10 mx-auto w-full max-w-[88rem] pb-10">
            <Inview from={{ opacity: 0 }} to={{ opacity: 1 }} mode="once" delayIn={520}>
              <dl className="grid max-w-[42rem] grid-cols-3 gap-6 border-t border-white/10 pt-6">
                {CLAIMS.map((c) => (
                  <div key={c.label}>
                    <dt className="font-mono text-[clamp(1.1rem,2vw,1.5rem)] text-foreground">{c.value}</dt>
                    <dd className="mt-1 text-xs leading-snug text-foreground-tertiary">{c.label}</dd>
                  </div>
                ))}
              </dl>
            </Inview>
          </div>
        </section>

        {/* INVESTIGATION — dark, spine-traced */}
        <section id="investigate" className="relative overflow-hidden px-5 py-[clamp(6rem,14vh,11rem)] sm:px-8">
          <div className="relative mx-auto max-w-[88rem]">
            <div className="relative pl-10 sm:pl-16 lg:pl-24">
              <div className="pointer-events-none absolute inset-y-0 left-0 hidden sm:block">
                <div className="relative h-full">
                  <TraceSpine
                    nodes={[
                      { at: 0.12, label: "authorize" },
                      { at: 0.37, label: "observe" },
                      { at: 0.62, label: "replay" },
                      { at: 0.86, label: "verify" },
                    ]}
                  />
                </div>
              </div>

              <div className="max-w-[52rem]">
                <Inview from={{ opacity: 0, transform: "translateY(20px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once">
                  <h2 className="text-[clamp(2.2rem,4.5vw,3.6rem)] font-light leading-[1.02] tracking-[-0.03em] text-foreground">
                    Trace one investigation,
                    <br />
                    end to end
                  </h2>
                  <p className="mt-6 max-w-[38rem] text-base font-extralight leading-relaxed text-foreground-secondary">
                    Four real commands take a declared claim from authorization to a signed verdict. Each is the actual
                    v0.9.1 surface — nothing here is a mock-up of a feature that does not ship.
                  </p>
                </Inview>

                <div className="mt-16 space-y-20">
                  {STEPS.map((s, i) => (
                    <Inview key={s.n} from={{ opacity: 0, transform: "translateY(24px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once" delayIn={i * 60}>
                      <div className="grid gap-5 md:grid-cols-[auto_1fr] md:gap-10">
                        <div className="font-mono text-sm text-action-primary md:pt-1">{s.n}</div>
                        <div>
                          <h3 className="text-[clamp(1.35rem,2.4vw,1.75rem)] font-light tracking-tight text-foreground">{s.title}</h3>
                          <p className="mt-3 max-w-[36rem] text-[0.95rem] font-extralight leading-relaxed text-foreground-secondary">{s.body}</p>
                          <pre className="mt-5 overflow-x-auto rounded-md border border-white/10 bg-[#0b0b10] px-4 py-3 font-mono text-[12.5px] text-foreground-secondary">
                            <code><span className="text-action-primary">$ </span>{s.cmd}</code>
                          </pre>
                        </div>
                      </div>
                    </Inview>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* EDITORIAL LIGHT BREAK — the product explanation */}
        <section className="bg-[#f3f0e7] px-5 py-[clamp(6rem,14vh,11rem)] text-[#16130e] sm:px-8">
          <div className="mx-auto max-w-[88rem]">
            <div className="grid gap-14 lg:grid-cols-[0.85fr_1.15fr] lg:gap-24">
              <div>
                <p className="mb-6 font-mono text-[11px] tracking-[0.3em] text-[#b45309]">THE PROBLEM</p>
                <h2 className="text-[clamp(2.1rem,4.2vw,3.4rem)] font-light leading-[1.04] tracking-[-0.03em]">
                  Tests pass. Production disagrees.
                </h2>
              </div>
              <div className="space-y-6 text-[1.02rem] font-light leading-relaxed text-[#4b463c]">
                <p>
                  A page claims a balance, a plan, a limit. The application&apos;s own state says something else, and nobody can
                  prove which happened. WITNESS reads both under a write guard and reports each claim as CONSISTENT,
                  CONTRADICTION or NOT DECIDED — and a contradiction only counts once it reproduces.
                </p>
                <p className="text-[#16130e]">
                  The evidence is a signed bundle: the behavioural trace, the replay, and a manifest that names the digest of
                  result.json. The gate reads nothing that the publisher&apos;s key did not sign.
                </p>
              </div>
            </div>

            {/* Bento — deliberately uneven */}
            <div className="mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {CAPABILITIES.map((c, i) => (
                <Inview key={c.title} from={{ opacity: 0, transform: "translateY(16px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once" delayIn={i * 50}>
                  <article
                    className={`h-full rounded-xl border border-[#16130e]/10 bg-[#faf8f2] p-6 ${
                      i === 0 ? "lg:col-span-2" : ""
                    }`}
                  >
                    <h3 className="text-[1.05rem] font-medium tracking-tight">{c.title}</h3>
                    <p className="mt-2.5 text-[0.92rem] font-light leading-relaxed text-[#4b463c]">{c.body}</p>
                  </article>
                </Inview>
              ))}
            </div>
          </div>
        </section>

        {/* TERMINAL — dark again, interactive */}
        <section className="px-5 py-[clamp(6rem,14vh,11rem)] sm:px-8">
          <div className="mx-auto grid max-w-[88rem] gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:items-start">
            <Inview from={{ opacity: 0, transform: "translateY(20px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once">
              <div className="lg:sticky lg:top-28">
                <p className="mb-6 font-mono text-[11px] tracking-[0.3em] text-action-primary">IN PRACTICE</p>
                <h2 className="text-[clamp(2.1rem,4.2vw,3.4rem)] font-light leading-[1.04] tracking-[-0.03em] text-foreground">
                  Read the trace yourself
                </h2>
                <p className="mt-6 max-w-[30rem] text-base font-extralight leading-relaxed text-foreground-secondary">
                  Pick a step of an investigation. These are the real commands and the shape of their real output — the same
                  exit codes CI reads.
                </p>
              </div>
            </Inview>
            <Inview from={{ opacity: 0, transform: "translateY(20px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once">
              <InvestigateTerminal />
            </Inview>
          </div>
        </section>

        {/* PRICING — honest, deferred tier marked */}
        <section id="pricing" className="px-5 py-[clamp(6rem,14vh,11rem)] sm:px-8">
          <div className="mx-auto max-w-[88rem]">
            <div className="max-w-[44rem]">
              <p className="mb-6 font-mono text-[11px] tracking-[0.3em] text-action-primary">PRICING</p>
              <h2 className="text-[clamp(2.1rem,4.2vw,3.4rem)] font-light leading-[1.04] tracking-[-0.03em] text-foreground">
                Start with one repository
              </h2>
              <p className="mt-6 rounded-lg border-l-2 border-action-primary bg-action-primary/[0.06] px-5 py-4 text-sm font-light leading-relaxed text-foreground-secondary">
                Nothing here can be bought yet: there is no checkout. Pro starts with a request by email. Enterprise Shield is
                not on sale — what only it includes has not been shown end to end on a third-party application.
              </p>
            </div>

            <div className="mt-12 grid gap-4 lg:grid-cols-3">
              <Inview from={{ opacity: 0, transform: "translateY(16px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once">
                <article className="flex h-full flex-col rounded-xl border border-white/10 bg-white/[0.02] p-8">
                  <h3 className="text-lg font-medium text-foreground">Free</h3>
                  <p className="mt-1 text-sm font-extralight text-foreground-tertiary">Signed-out personas, one repository</p>
                  <div className="mt-6 flex items-baseline gap-1.5">
                    <span className="text-[3.2rem] font-light leading-none text-foreground">$0</span>
                    <span className="text-sm text-foreground-tertiary">/ mo</span>
                  </div>
                  <ul className="mt-7 space-y-2.5 text-sm font-light text-foreground-secondary">
                    <li>Full behavioural scan</li>
                    <li>Auto-generated scenarios</li>
                    <li>One repository per licence</li>
                    <li>Signed licence on request</li>
                  </ul>
                  <a href="mailto:support@witness-engine.com?subject=WITNESS%20Free%20licence" className="mt-auto inline-flex justify-center rounded-full border border-white/15 px-6 py-3 text-sm font-medium text-foreground transition-colors duration-[var(--duration-fast)] hover:border-action-primary">
                    Request Free licence
                  </a>
                </article>
              </Inview>

              <Inview from={{ opacity: 0, transform: "translateY(16px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once" delayIn={90}>
                <article className="relative flex h-full flex-col rounded-xl border border-action-primary/50 bg-action-primary/[0.04] p-8">
                  <span className="absolute right-6 top-6 rounded-full bg-action-primary px-3 py-1 font-mono text-[10px] tracking-wider text-white">POPULAR</span>
                  <h3 className="text-lg font-medium text-foreground">Pro</h3>
                  <p className="mt-1 text-sm font-extralight text-foreground-tertiary">Signed-in personas, causal proof</p>
                  <div className="mt-6 flex items-baseline gap-1.5">
                    <span className="text-[3.2rem] font-light leading-none text-foreground">$99</span>
                    <span className="text-sm text-foreground-tertiary">/ repo · mo</span>
                  </div>
                  <ul className="mt-7 space-y-2.5 text-sm font-light text-foreground-secondary">
                    <li>Everything in Free</li>
                    <li>Signed-in personas</li>
                    <li>Claims report &amp; replay</li>
                    <li>Causal proof chains</li>
                  </ul>
                  <a href="mailto:support@witness-engine.com?subject=WITNESS%20Pro%20access&body=I%20would%20like%20access%20to%20WITNESS%20Pro." className="mt-auto inline-flex justify-center rounded-full bg-action-primary px-6 py-3 text-sm font-medium text-white transition-colors duration-[var(--duration-fast)] hover:bg-action-primary-hover">
                    Request Pro access
                  </a>
                </article>
              </Inview>

              <Inview from={{ opacity: 0, transform: "translateY(16px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once" delayIn={180}>
                <article className="flex h-full flex-col rounded-xl border border-white/10 bg-white/[0.02] p-8 opacity-80">
                  <h3 className="text-lg font-medium text-foreground">Enterprise Shield</h3>
                  <p className="mt-1 text-sm font-extralight text-foreground-tertiary">Not on sale yet</p>
                  <div className="mt-6 flex items-baseline gap-1.5">
                    <span className="text-[2.4rem] font-light leading-none text-foreground">$499</span>
                    <span className="text-sm text-foreground-tertiary">/ repo · mo</span>
                  </div>
                  <ul className="mt-7 space-y-2.5 text-sm font-light text-foreground-secondary">
                    <li>Everything in Pro</li>
                    <li>Multi-persona collision</li>
                    <li>Cross-origin observation</li>
                    <li>Strict release gate</li>
                  </ul>
                  <a href="mailto:support@witness-engine.com?subject=WITNESS%20Enterprise%20Shield" className="mt-auto inline-flex justify-center rounded-full border border-white/15 px-6 py-3 text-sm font-medium text-foreground-secondary transition-colors duration-[var(--duration-fast)] hover:border-action-primary hover:text-foreground">
                    Talk to us
                  </a>
                </article>
              </Inview>
            </div>
          </div>
        </section>

        {/* CLOSING CTA */}
        <section className="relative overflow-hidden border-t border-white/[0.06] px-5 py-[clamp(6rem,16vh,12rem)] sm:px-8">
          <div className="pointer-events-none absolute inset-0 opacity-40">
            <Constellation className="absolute inset-0 h-full w-full" />
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,var(--background)_70%)]" />
          </div>
          <div className="relative z-10 mx-auto max-w-[52rem] text-center">
            <Inview from={{ opacity: 0, transform: "translateY(20px)" }} to={{ opacity: 1, transform: "translateY(0px)" }} mode="once">
              <h2 className="text-[clamp(2.3rem,5vw,4rem)] font-light leading-[1.02] tracking-[-0.03em] text-foreground">
                Evidence for what actually happened
              </h2>
              <p className="mx-auto mt-7 max-w-[36rem] text-base font-extralight leading-relaxed text-foreground-secondary">
                When a production incident becomes a forensic question, WITNESS gives you the trace, the reproduction, and the
                signed record.
              </p>
              <a href="mailto:support@witness-engine.com?subject=WITNESS%20access%20request" className="mt-10 inline-flex rounded-full bg-action-primary px-8 py-4 text-sm font-medium text-white transition-colors duration-[var(--duration-fast)] hover:bg-action-primary-hover">
                Request access
              </a>
            </Inview>
          </div>
        </section>

        {/* FOOTER */}
        <footer className="border-t border-white/[0.06] px-5 py-16 sm:px-8">
          <div className="mx-auto max-w-[88rem]">
            <div className="grid gap-12 md:grid-cols-[1.4fr_1fr_1fr]">
              <div>
                <div className="flex items-center gap-2.5">
                  <svg width="20" height="20" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                    <path d="M 4 28 L 12 16 L 20 20 L 28 4" stroke="#8b5cf6" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                    <circle cx="20" cy="20" r="3" fill="#ff5722" />
                  </svg>
                  <span className="text-sm font-medium tracking-[0.14em] text-foreground">WITNESS</span>
                </div>
                <p className="mt-4 max-w-[24rem] text-sm font-extralight leading-relaxed text-foreground-tertiary">
                  Behavioural verification and evidence-first investigation for production software.
                </p>
                <p className="mt-3 max-w-[24rem] text-xs leading-relaxed text-foreground-tertiary/70">
                  Source and history are available to visitors with repository permission.
                </p>
              </div>
              <div>
                <h4 className="text-xs font-medium tracking-wider text-foreground-secondary">PRODUCT</h4>
                <ul className="mt-4 space-y-2.5 text-sm text-foreground-tertiary">
                  <li><a href="#investigate" className="transition-colors duration-[var(--duration-fast)] hover:text-foreground">How it works</a></li>
                  <li><a href="#pricing" className="transition-colors duration-[var(--duration-fast)] hover:text-foreground">Pricing</a></li>
                  <li><a href="mailto:support@witness-engine.com" className="transition-colors duration-[var(--duration-fast)] hover:text-foreground">Support</a></li>
                </ul>
              </div>
              <div>
                <h4 className="text-xs font-medium tracking-wider text-foreground-secondary">LEGAL</h4>
                <ul className="mt-4 space-y-2.5 text-sm text-foreground-tertiary">
                  <li><Link href="/privacy-policy" className="transition-colors duration-[var(--duration-fast)] hover:text-foreground">Privacy</Link></li>
                  <li><Link href="/privacy-policy" className="transition-colors duration-[var(--duration-fast)] hover:text-foreground">Terms</Link></li>
                  <li><Link href="/privacy-policy" className="transition-colors duration-[var(--duration-fast)] hover:text-foreground">Refunds</Link></li>
                </ul>
              </div>
            </div>
            <div className="mt-14 flex flex-col justify-between gap-3 border-t border-white/[0.06] pt-8 text-xs text-foreground-tertiary sm:flex-row">
              <p>© 2026 WITNESS Engine. Behavioural Trace.</p>
              <p className="font-mono tracking-wider">v0.9.1</p>
            </div>
          </div>
        </footer>
      </main>
    </RobotProvider>
  );
};
