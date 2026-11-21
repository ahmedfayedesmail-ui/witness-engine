"use client";

import { useState } from "react";
import Link from "next/link";

/**
 * WITNESS V3 Header
 * Sticky header with logo, navigation, and mobile hamburger menu
 */

export function Header() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const toggleMenu = () => {
    setMobileMenuOpen(!mobileMenuOpen);
  };

  return (
    <>
      <header className="fixed top-0 left-0 right-0 z-50 h-[78px] bg-[rgba(243,239,231,0.94)] backdrop-blur-[15px] border-b border-[rgba(37,26,48,0.1)]">
        <div className="h-full mx-auto px-7" style={{ width: "min(1200px, calc(100% - 56px))" }}>
          <nav className="h-full flex items-center justify-between gap-7">
            {/* Logo */}
            <Link href="/" className="flex items-center gap-2.5 text-[19px] font-extrabold tracking-[-0.07em] whitespace-nowrap">
              <svg
                width="29"
                height="29"
                viewBox="0 0 29 29"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <path
                  d="M4 14.5C4 12 6 8 8 6C10 4 13 3 15 4C17 5 18 7 19 10C20 13 21 16 23 18C25 20 27 20 28 19"
                  stroke="#251b2f"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="25" cy="21" r="2.5" fill="#f18a67" />
              </svg>
              <span>WITNESS</span>
            </Link>

            {/* Desktop nav links */}
            <div
              className={`flex items-center gap-[26px] text-[11px] font-extrabold text-nav-text max-md:${
                mobileMenuOpen ? "flex" : "hidden"
              } max-md:absolute max-md:top-[66px] max-md:left-0 max-md:right-0 max-md:flex-col max-md:items-start max-md:gap-0 max-md:px-[22px] max-md:py-[10px] max-md:pb-[19px] max-md:bg-nav-bg-mobile max-md:border-b max-md:border-[rgba(37,26,48,0.12)]`}
            >
              <Link
                href="#why-witness"
                className="hover:text-nav-text-hover transition-colors duration-200 max-md:w-full max-md:py-3 max-md:border-b max-md:border-[rgba(37,26,48,0.08)] max-md:text-[11px]"
              >
                Why WITNESS
              </Link>
              <Link
                href="#capabilities"
                className="hover:text-nav-text-hover transition-colors duration-200 max-md:w-full max-md:py-3 max-md:border-b max-md:border-[rgba(37,26,48,0.08)] max-md:text-[11px]"
              >
                Capabilities
              </Link>
              <Link
                href="#how-it-works"
                className="hover:text-nav-text-hover transition-colors duration-200 max-md:w-full max-md:py-3 max-md:border-b max-md:border-[rgba(37,26,48,0.08)] max-md:text-[11px]"
              >
                How it works
              </Link>
              <Link
                href="#workspace"
                className="hover:text-nav-text-hover transition-colors duration-200 max-md:w-full max-md:py-3 max-md:border-b max-md:border-[rgba(37,26,48,0.08)] max-md:text-[11px]"
              >
                Product view
              </Link>
              <Link
                href="#pricing"
                className="hover:text-nav-text-hover transition-colors duration-200 max-md:w-full max-md:py-3 max-md:border-b max-md:border-[rgba(37,26,48,0.08)] max-md:text-[11px]"
              >
                Pricing
              </Link>
              <Link
                href="#faq"
                className="hover:text-nav-text-hover transition-colors duration-200 max-md:w-full max-md:py-3 max-md:border-b max-md:border-[rgba(37,26,48,0.08)] max-md:text-[11px]"
              >
                FAQ
              </Link>
            </div>

            {/* Desktop CTA */}
            <div className="flex items-center gap-[17px] max-md:hidden">
              <Link href="#workspace" className="text-[11px] font-extrabold text-nav-text-secondary hover:text-nav-text-hover transition-colors">
                Explore product
              </Link>
              <Link
                href="/contact"
                className="inline-flex items-center justify-center gap-3 bg-nav-button-bg text-nav-button-text border border-nav-button-bg rounded-[4px] px-[18px] py-[14px] text-[11px] font-extrabold hover:bg-nav-button-bg-hover hover:-translate-y-0.5 transition-all duration-200"
              >
                Request access <span className="text-base">↗</span>
              </Link>
            </div>

            {/* Mobile hamburger */}
            <button
              onClick={toggleMenu}
              className="hidden max-md:block bg-transparent border-0 text-[25px] text-nav-text-hover cursor-pointer"
              aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? "✕" : "☰"}
            </button>
          </nav>
        </div>
      </header>

      {/* Spacer to prevent content from hiding under fixed header */}
      <div className="h-[78px] max-md:h-[66px]" aria-hidden="true" />
    </>
  );
}
