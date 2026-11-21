"use client";

import { useState, useEffect } from "react";
import Link from "next/link";

interface OverviewData {
  _limited: {
    licensesSample: number;
    activationsSample: number;
    note: string;
  };
  licenses: {
    total: number;
    byState: Record<string, number>;
    byPlan: Record<string, number>;
  };
  activations: {
    total: number;
    byStatus: Record<string, number>;
    delivery: Record<string, number>;
  };
  summary: {
    activeLicenses: number;
    cancelledLicenses: number;
    deliveredActivations: number;
    failedDeliveries: number;
  };
}

type LoadState = "loading" | "success" | "error" | "unauthorized" | "unavailable";

export default function OverviewView() {
  const [state, setState] = useState<LoadState>("loading");
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    async function loadOverview() {
      try {
        setState("loading");
        const res = await fetch("/api/owner/overview", {
          credentials: "include",
        });

        if (res.status === 401) {
          setState("unauthorized");
          setError("Not authenticated");
          return;
        }

        if (res.status === 403) {
          setState("unauthorized");
          setError("Insufficient permissions (requires owner:read scope)");
          return;
        }

        if (res.status === 503) {
          setState("unavailable");
          setError("Backend services unavailable");
          return;
        }

        if (!res.ok) {
          setState("error");
          setError(`Failed to load overview (${res.status})`);
          return;
        }

        const json = await res.json();
        setData(json);
        setState("success");
      } catch (err) {
        setState("error");
        setError(err instanceof Error ? err.message : "Unknown error");
      }
    }

    loadOverview();
  }, []);

  if (state === "loading") {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-blue-600 mx-auto mb-4"></div>
          <p className="text-slate-600">Loading overview...</p>
        </div>
      </div>
    );
  }

  if (state === "unauthorized") {
    return (
      <div className="rounded-lg border-l-4 border-amber-500 bg-amber-50 p-4">
        <p className="text-sm text-amber-800">
          <span className="font-semibold">Not authenticated:</span> {error}
        </p>
      </div>
    );
  }

  if (state === "unavailable") {
    return (
      <div className="rounded-lg border-l-4 border-red-500 bg-red-50 p-4">
        <p className="text-sm text-red-800">
          <span className="font-semibold">Service unavailable:</span> {error}
        </p>
      </div>
    );
  }

  if (state === "error") {
    return (
      <div className="rounded-lg border-l-4 border-red-500 bg-red-50 p-4">
        <p className="text-sm text-red-800">
          <span className="font-semibold">Error:</span> {error}
        </p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center">
        <p className="text-slate-600">No data available</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-slate-900">Dashboard Overview</h1>
        <p className="mt-2 text-sm text-slate-600">
          Limited metrics from sample data (license limit: {data._limited.licensesSample},
          activation limit: {data._limited.activationsSample})
        </p>
        <div className="mt-1 rounded bg-blue-50 p-3 text-xs text-blue-900">
          <strong>Note:</strong> {data._limited.note}
        </div>
      </div>

      {/* License Metrics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <p className="text-sm font-medium text-slate-600">Total Licenses</p>
          <p className="mt-2 text-3xl font-bold text-slate-900">
            {data.licenses.total}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <p className="text-sm font-medium text-slate-600">Active Licenses</p>
          <p className="mt-2 text-3xl font-bold text-green-600">
            {data.summary.activeLicenses}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <p className="text-sm font-medium text-slate-600">Cancelled Licenses</p>
          <p className="mt-2 text-3xl font-bold text-slate-600">
            {data.summary.cancelledLicenses}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <p className="text-sm font-medium text-slate-600">Licenses by Plan</p>
          <div className="mt-2 space-y-1">
            {Object.entries(data.licenses.byPlan).map(([plan, count]) => (
              <div key={plan} className="flex justify-between text-sm">
                <span className="text-slate-600">{plan}:</span>
                <span className="font-semibold text-slate-900">{count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Activation Metrics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <p className="text-sm font-medium text-slate-600">Total Activations</p>
          <p className="mt-2 text-3xl font-bold text-slate-900">
            {data.activations.total}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <p className="text-sm font-medium text-slate-600">Delivered</p>
          <p className="mt-2 text-3xl font-bold text-green-600">
            {data.summary.deliveredActivations}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <p className="text-sm font-medium text-slate-600">Failed Deliveries</p>
          <p className="mt-2 text-3xl font-bold text-red-600">
            {data.summary.failedDeliveries}
          </p>
        </div>
      </div>

      {/* Activation Status Distribution */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <h3 className="text-sm font-semibold text-slate-900">Activation Status</h3>
          <div className="mt-4 space-y-2">
            {Object.entries(data.activations.byStatus).map(([status, count]) => (
              <div key={status} className="flex justify-between">
                <span className="text-sm text-slate-600">{status}</span>
                <span className="text-sm font-semibold text-slate-900">{count}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <h3 className="text-sm font-semibold text-slate-900">Delivery Status</h3>
          <div className="mt-4 space-y-2">
            {Object.entries(data.activations.delivery).map(([status, count]) => (
              <div key={status} className="flex justify-between">
                <span className="text-sm text-slate-600">{status}</span>
                <span className="text-sm font-semibold text-slate-900">{count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Quick Links */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h3 className="text-sm font-semibold text-slate-900">Quick Actions</h3>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            href="/owner/licenses"
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors"
          >
            View All Licenses
          </Link>
          <Link
            href="/owner/licenses?action=issue"
            className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 transition-colors"
          >
            Issue License
          </Link>
          <Link
            href="/owner/activations"
            className="inline-flex items-center gap-2 rounded-lg bg-slate-200 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-300 transition-colors"
          >
            View Activations
          </Link>
          <Link
            href="/owner/checkout"
            className="inline-flex items-center gap-2 rounded-lg bg-slate-200 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-300 transition-colors"
          >
            Create Checkout
          </Link>
        </div>
      </div>
    </div>
  );
}
