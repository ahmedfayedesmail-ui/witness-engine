import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Owner Dashboard | WITNESS",
  description: "Manage your WITNESS licenses and activations",
  robots: {
    index: false,
    follow: false,
  },
};

export default function OwnerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-slate-100">
      <nav className="border-b border-slate-200 bg-white shadow-sm">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 justify-between items-center">
            <div className="flex items-center gap-8">
              <Link href="/owner" className="font-semibold text-lg text-slate-900">
                WITNESS Owner
              </Link>
              <div className="hidden md:flex gap-6">
                <Link
                  href="/owner"
                  className="text-sm text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Overview
                </Link>
                <Link
                  href="/owner/licenses"
                  className="text-sm text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Licenses
                </Link>
                <Link
                  href="/owner/activations"
                  className="text-sm text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Activations
                </Link>
                <Link
                  href="/owner/checkout"
                  className="text-sm text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Checkout
                </Link>
                <Link
                  href="/owner/audit"
                  className="text-sm text-slate-600 hover:text-slate-900 transition-colors"
                >
                  Audit Trail
                </Link>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-sm text-slate-600">Owner Portal</span>
              <button className="text-sm text-slate-600 hover:text-slate-900 transition-colors">
                Logout
              </button>
            </div>
          </div>
        </div>
      </nav>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {children}
      </main>
    </div>
  );
}
