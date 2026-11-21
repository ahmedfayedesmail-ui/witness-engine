"use client";

import { useState } from "react";

/**
 * Interactive Workspace Preview
 * Tabs update metrics and evidence rows with different datasets
 */

type TabId = "journeys" | "evidence" | "contradictions";

interface Dataset {
  metrics: {
    total: string;
    label: string;
    change: string;
  }[];
  rows: {
    name: string;
    detail: string;
    metric: string;
    status: string;
    statusType: "complete" | "review";
  }[];
}

const DATASETS: Record<TabId, Dataset> = {
  journeys: {
    metrics: [
      { total: "47", label: "User journeys", change: "+3 since last scan" },
      { total: "12", label: "Personas identified", change: "3 primary, 9 secondary" },
      { total: "8.4s", label: "Avg journey time", change: "15% improvement" },
    ],
    rows: [
      {
        name: "Buyer checkout flow",
        detail: "/cart → /checkout → /payment → /confirm",
        metric: "47 instances",
        status: "Complete",
        statusType: "complete",
      },
      {
        name: "Guest browse",
        detail: "/products → /details → /cart",
        metric: "128 instances",
        status: "Complete",
        statusType: "complete",
      },
      {
        name: "Admin dashboard",
        detail: "/admin → /orders → /export",
        metric: "12 instances",
        status: "Complete",
        statusType: "complete",
      },
      {
        name: "Return flow",
        detail: "/orders/:id → /return/request → /return/confirm",
        metric: "9 instances",
        status: "Review",
        statusType: "review",
      },
    ],
  },
  evidence: {
    metrics: [
      { total: "247", label: "Evidence points", change: "Cryptographically signed" },
      { total: "3", label: "Bundles created", change: "Ready for export" },
      { total: "100%", label: "Hash chain intact", change: "No tampering detected" },
    ],
    rows: [
      {
        name: "checkout-047.jsonl",
        detail: "Buyer journey — shipping rule violation",
        metric: "1.2 MB",
        status: "Review",
        statusType: "review",
      },
      {
        name: "guest-browse-128.jsonl",
        detail: "Anonymous session — complete trace",
        metric: "847 KB",
        status: "Complete",
        statusType: "complete",
      },
      {
        name: "admin-export-012.jsonl",
        detail: "Privileged operation — audit trail",
        metric: "423 KB",
        status: "Complete",
        statusType: "complete",
      },
      {
        name: "return-009.jsonl",
        detail: "Return flow — state transitions",
        metric: "672 KB",
        status: "Review",
        statusType: "review",
      },
    ],
  },
  contradictions: {
    metrics: [
      { total: "1", label: "Contradictions", change: "High confidence" },
      { total: "0", label: "False positives", change: "After validation" },
      { total: "1", label: "Requires action", change: "Business rule violated" },
    ],
    rows: [
      {
        name: "Free shipping threshold",
        detail: "Expected free shipping > $100, observed $15 fee on $125 order",
        metric: "CHK-047",
        status: "Review",
        statusType: "review",
      },
    ],
  },
};

export function WorkspacePreviewV3() {
  const [activeTab, setActiveTab] = useState<TabId>("journeys");
  const dataset = DATASETS[activeTab];

  return (
    <section className="py-[100px] px-8 max-md:py-[70px]" id="workspace">
      <div className="mx-auto" style={{ maxWidth: "1200px" }}>
        <h2 className="font-serif text-[clamp(2rem,4vw,3rem)] text-center mb-4 font-normal">
          Investigate with evidence
        </h2>
        <p className="text-center text-workspace-dim-text text-[1.125rem] mb-16">
          Every finding connects to reproducible source evidence
        </p>

        {/* Demo window */}
        <div className="border border-[rgba(37,26,48,0.16)] shadow-[0_20px_55px_rgba(37,26,48,0.08)] bg-workspace-card-bg">
          {/* Top bar */}
          <div className="flex items-center justify-between px-[18px] py-[14px] bg-workspace-toolbar border-b border-[rgba(37,26,48,0.14)] text-[10px] font-extrabold">
            <span>WITNESS Investigation Dashboard</span>
            <small className="font-mono text-[7px] text-workspace-sidebar-label font-normal">
              Sample data for illustration
            </small>
          </div>

          {/* Body */}
          <div className="grid min-h-[380px] max-md:grid-cols-1" style={{ gridTemplateColumns: "175px 1fr" }}>
            {/* Sidebar with tabs */}
            <div className="p-[22px_13px] bg-workspace-sidebar-bg border-r border-[rgba(37,26,48,0.14)] max-md:hidden">
              <div className="font-mono text-[7px] tracking-[0.1em] text-workspace-sidebar-text mb-3 ml-2">
                VIEWS
              </div>
              <button
                onClick={() => setActiveTab("journeys")}
                className={`w-full text-left text-[9px] font-extrabold px-[9px] py-[9px] rounded-[3px] mb-[3px] border-0 cursor-pointer transition-colors ${
                  activeTab === "journeys"
                    ? "bg-workspace-sidebar-button-active-bg text-workspace-sidebar-button-active-text"
                    : "bg-transparent text-workspace-sidebar-button-text hover:bg-[rgba(37,26,48,0.05)]"
                }`}
              >
                Journeys
              </button>
              <button
                onClick={() => setActiveTab("evidence")}
                className={`w-full text-left text-[9px] font-extrabold px-[9px] py-[9px] rounded-[3px] mb-[3px] border-0 cursor-pointer transition-colors ${
                  activeTab === "evidence"
                    ? "bg-workspace-sidebar-button-active-bg text-workspace-sidebar-button-active-text"
                    : "bg-transparent text-workspace-sidebar-button-text hover:bg-[rgba(37,26,48,0.05)]"
                }`}
              >
                Evidence
              </button>
              <button
                onClick={() => setActiveTab("contradictions")}
                className={`w-full text-left text-[9px] font-extrabold px-[9px] py-[9px] rounded-[3px] mb-[3px] border-0 cursor-pointer transition-colors ${
                  activeTab === "contradictions"
                    ? "bg-workspace-sidebar-button-active-bg text-workspace-sidebar-button-active-text"
                    : "bg-transparent text-workspace-sidebar-button-text hover:bg-[rgba(37,26,48,0.05)]"
                }`}
              >
                Contradictions
              </button>
            </div>

            {/* Main content */}
            <div className="p-[25px_27px] max-md:p-[19px_13px]">
              {/* Mobile tab selector */}
              <div className="flex gap-[22px] border-b border-[rgba(37,26,48,0.14)] mb-[9px] md:hidden">
                <button
                  onClick={() => setActiveTab("journeys")}
                  className={`border-0 bg-none pb-[11px] text-[9px] font-extrabold cursor-pointer relative transition-colors ${
                    activeTab === "journeys" ? "text-workspace-tab-active" : "text-workspace-tab-inactive"
                  }`}
                >
                  Journeys
                  {activeTab === "journeys" && (
                    <span className="absolute bottom-[-1px] left-0 right-0 h-0.5 bg-hero-accent" />
                  )}
                </button>
                <button
                  onClick={() => setActiveTab("evidence")}
                  className={`border-0 bg-none pb-[11px] text-[9px] font-extrabold cursor-pointer relative transition-colors ${
                    activeTab === "evidence" ? "text-workspace-tab-active" : "text-workspace-tab-inactive"
                  }`}
                >
                  Evidence
                  {activeTab === "evidence" && (
                    <span className="absolute bottom-[-1px] left-0 right-0 h-0.5 bg-hero-accent" />
                  )}
                </button>
                <button
                  onClick={() => setActiveTab("contradictions")}
                  className={`border-0 bg-none pb-[11px] text-[9px] font-extrabold cursor-pointer relative transition-colors ${
                    activeTab === "contradictions" ? "text-workspace-tab-active" : "text-workspace-tab-inactive"
                  }`}
                >
                  Contradictions
                  {activeTab === "contradictions" && (
                    <span className="absolute bottom-[-1px] left-0 right-0 h-0.5 bg-hero-accent" />
                  )}
                </button>
              </div>

              {/* Heading */}
              <div className="flex justify-between gap-[18px] mb-[22px] max-md:flex-col max-md:gap-2">
                <div>
                  <h3 className="text-[18px] tracking-[-0.04em] m-0 mb-[5px] capitalize max-md:text-[15px]">
                    {activeTab}
                  </h3>
                  <p className="text-[9px] text-workspace-finding-text m-0">
                    {activeTab === "journeys" && "Real user paths through your system"}
                    {activeTab === "evidence" && "Cryptographically signed behavioral bundles"}
                    {activeTab === "contradictions" && "Business rules violated by observed behavior"}
                  </p>
                </div>
                <span className="font-mono text-[7px] text-workspace-finding-badge-text border border-workspace-finding-badge-border bg-workspace-finding-badge-bg px-[9px] py-[7px] h-max whitespace-nowrap max-md:text-[6px] max-md:px-[6px]">
                  ILLUSTRATIVE DATA
                </span>
              </div>

              {/* Metrics */}
              <div className="grid gap-[9px] mb-[22px] max-md:gap-[5px] max-md:mb-[17px]" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
                {dataset.metrics.map((metric) => (
                  <div key={metric.label} className="border border-[rgba(37,26,48,0.14)] p-3 bg-workspace-metric-bg max-md:p-2">
                    <small className="font-mono text-[7px] text-workspace-metric-text block max-md:text-[6px]">{metric.label}</small>
                    <strong className="block text-[22px] tracking-[-0.05em] my-[6px_0_1px] max-md:text-[17px]">
                      {metric.total}
                    </strong>
                    <span className="text-[8px] text-workspace-metric-text max-md:text-[7px]">{metric.change}</span>
                  </div>
                ))}
              </div>

              {/* Table header (desktop) */}
              <div className="grid gap-[10px] items-center px-[3px] py-[11px] border-b border-[rgba(37,26,48,0.08)] font-mono text-[7px] text-workspace-table-header uppercase max-md:hidden" style={{ gridTemplateColumns: "1fr 1.4fr 0.8fr 0.65fr" }}>
                <span>Name</span>
                <span>Detail</span>
                <span>Metric</span>
                <span>Status</span>
              </div>

              {/* Table rows */}
              <div className="pt-[9px]">
                {dataset.rows.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid gap-[10px] items-center px-[3px] py-[11px] border-b border-[rgba(37,26,48,0.08)] text-[8px] text-workspace-table-text max-md:grid-cols-[1fr_1.2fr_0.8fr] max-md:gap-[6px] max-md:text-[7px]"
                    style={{ gridTemplateColumns: "1fr 1.4fr 0.8fr 0.65fr" }}
                  >
                    <strong className="text-workspace-table-strong text-[8px] max-md:text-[8px]">{row.name}</strong>
                    <span className="max-md:col-span-3">{row.detail}</span>
                    <code className="font-mono text-[7px] text-workspace-table-code">{row.metric}</code>
                    <span className={`font-mono text-[7px] flex items-center gap-[5px] max-md:hidden`}>
                      <span
                        className={`inline-block w-[5px] h-[5px] rounded-full ${
                          row.statusType === "complete" ? "bg-workspace-status-complete" : "bg-hero-accent"
                        }`}
                      />
                      {row.status}
                    </span>
                  </div>
                ))}
              </div>

              {/* Footer */}
              <div className="flex justify-between gap-[10px] mt-[14px] font-mono text-[7px] text-workspace-footer-text max-md:text-[6px]">
                <span>Last updated: 2 minutes ago</span>
                <span>Scan ID: 2026-11-07-047</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
