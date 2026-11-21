/**
 * Footer — Dark theme with WITNESS branding
 */

import Link from "next/link";

export function Footer() {
  return (
    <footer className="bg-footer-bg text-footer-text py-[25px]">
      <div className="max-w-[1200px] mx-auto px-8">
        <div className="flex items-center justify-between max-md:flex-col max-md:gap-6">
          {/* Left: Branding */}
          <div className="flex items-center gap-2.5 text-footer-accent text-[13px] font-extrabold tracking-[-0.07em]">
            <svg
              width="50"
              height="42"
              viewBox="0 0 50 42"
              xmlns="http://www.w3.org/2000/svg"
              aria-label="WITNESS mark"
            >
              <path
                d="M2 21 L16 3 L25 15 L34 3 L48 21"
                stroke="currentColor"
                strokeWidth="2.5"
                fill="none"
              />
              <circle cx="25" cy="21" r="2.5" fill="var(--raw-color-terracotta)" />
            </svg>
            <span>WITNESS</span>
          </div>

          {/* Center: Tagline */}
          <div className="font-mono text-[7px] text-footer-muted tracking-[0.06em]">
            Behavioral evidence for production
          </div>

          {/* Right: Links */}
          <div className="flex gap-[18px] text-[8px] text-footer-link">
            <Link href="/terms" className="hover:text-footer-accent transition-colors">
              Terms
            </Link>
            <Link href="/privacy" className="hover:text-footer-accent transition-colors">
              Privacy
            </Link>
            <Link href="/contact" className="hover:text-footer-accent transition-colors">
              Contact
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}

export const FooterV3 = Footer;
