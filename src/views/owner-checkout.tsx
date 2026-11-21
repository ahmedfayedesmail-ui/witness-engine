"use client";

import { useState } from "react";

interface CheckoutResponse {
  status: string;
  checkoutUrl?: string;
  checkoutId?: string;
  error?: string;
  message?: string;
}

type LoadState = "idle" | "loading" | "success" | "error" | "unauthorized" | "unavailable";

export default function CheckoutView() {
  const [state, setState] = useState<LoadState>("idle");
  const [error, setError] = useState<string>("");
  const [result, setResult] = useState<CheckoutResponse | null>(null);

  async function handleCreateCheckout(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState("loading");
    setError("");
    setResult(null);

    try {
      const formData = new FormData(e.currentTarget);
      const res = await fetch("/api/owner/checkout", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: formData.get("email"),
          plan: formData.get("plan"),
          repoUrl: formData.get("repoUrl"),
          customerId: formData.get("customerId") || undefined,
        }),
      });

      if (res.status === 401) {
        setState("unauthorized");
        setError("Not authenticated");
        return;
      }

      if (res.status === 403) {
        setState("error");
        setError("Insufficient permissions (requires checkout:create scope)");
        return;
      }

      if (res.status === 503) {
        setState("unavailable");
        const json = await res.json().catch(() => ({}));
        setError(
          json.message || "Checkout service not configured"
        );
        return;
      }

      if (!res.ok) {
        setState("error");
        const json = await res.json().catch(() => ({}));
        setError(
          json.error ? `${json.error}: ${json.message}` : `Failed to create checkout (${res.status})`
        );
        return;
      }

      const json = await res.json();
      setResult(json);
      setState("success");
    } catch (err) {
      setState("error");
      setError(err instanceof Error ? err.message : "Unknown error");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-slate-900">Create Checkout</h1>
        <p className="mt-1 text-sm text-slate-600">
          Generate a checkout link for a customer to purchase a license
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Form */}
        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900 mb-4">
            New Checkout
          </h2>

          <form onSubmit={handleCreateCheckout} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Buyer Email <span className="text-red-500">*</span>
              </label>
              <input
                type="email"
                name="email"
                required
                placeholder="buyer@example.com"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                Required by payment processor
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Plan <span className="text-red-500">*</span>
              </label>
              <select
                name="plan"
                required
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                <option value="">Select a plan</option>
                <option value="pro">Pro</option>
                <option value="enterprise-shield">Enterprise Shield</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Repository URL <span className="text-red-500">*</span>
              </label>
              <input
                type="url"
                name="repoUrl"
                required
                placeholder="https://github.com/owner/repo"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Customer ID (optional)
              </label>
              <input
                type="text"
                name="customerId"
                placeholder="cus_1234... (auto-generated if omitted)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                Leave blank to auto-generate a unique customer ID
              </p>
            </div>

            <div className="rounded-lg bg-blue-50 p-3 text-xs text-blue-900">
              <p>
                <strong>Test Mode:</strong> This checkout is in test mode and will
                not process real payments. Use test card details to simulate a
                transaction.
              </p>
            </div>

            <button
              type="submit"
              disabled={state === "loading"}
              className="w-full rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 transition-colors disabled:opacity-50"
            >
              {state === "loading" ? "Creating..." : "Create Checkout"}
            </button>
          </form>
        </div>

        {/* Results */}
        <div>
          {state === "unauthorized" && (
            <div className="rounded-lg border-l-4 border-amber-500 bg-amber-50 p-4">
              <p className="text-sm text-amber-800">
                <span className="font-semibold">Not authenticated:</span> {error}
              </p>
            </div>
          )}

          {state === "unavailable" && (
            <div className="rounded-lg border-l-4 border-red-500 bg-red-50 p-4">
              <p className="text-sm text-red-800">
                <span className="font-semibold">Service unavailable:</span> {error}
              </p>
            </div>
          )}

          {state === "error" && (
            <div className="rounded-lg border-l-4 border-red-500 bg-red-50 p-4">
              <p className="text-sm text-red-800">
                <span className="font-semibold">Error:</span> {error}
              </p>
            </div>
          )}

          {state === "success" && result && (
            <div className="space-y-4">
              <div className="rounded-lg border border-green-200 bg-green-50 p-4">
                <p className="text-sm font-semibold text-green-900 mb-3">
                  ✓ Checkout created successfully
                </p>

                {result.checkoutId && (
                  <div className="mb-3">
                    <p className="text-xs font-medium text-green-800">Checkout ID</p>
                    <p className="text-sm text-green-900 font-mono break-all">
                      {result.checkoutId}
                    </p>
                  </div>
                )}

                {result.status && (
                  <div className="mb-3">
                    <p className="text-xs font-medium text-green-800">Status</p>
                    <p className="text-sm text-green-900">{result.status}</p>
                  </div>
                )}

                {result.checkoutUrl && (
                  <div>
                    <p className="text-xs font-medium text-green-800 mb-2">
                      Checkout URL
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        readOnly
                        value={result.checkoutUrl}
                        className="flex-1 rounded bg-white px-3 py-2 text-xs font-mono text-slate-900 border border-green-200"
                      />
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(result.checkoutUrl || "");
                        }}
                        className="rounded bg-green-600 px-3 py-2 text-xs font-medium text-white hover:bg-green-700 transition-colors"
                      >
                        Copy
                      </button>
                    </div>
                    <p className="mt-2 text-xs text-green-800">
                      <strong>Note:</strong> Share this URL with the customer. They
                      will complete payment and license issuance through this link.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
        <p className="font-semibold mb-2">About Checkout</p>
        <ul className="space-y-1 list-disc list-inside text-xs">
          <li>Checkout links expire after 24 hours</li>
          <li>Only one active checkout per activation allowed</li>
          <li>Payment success automatically triggers license issuance and delivery</li>
          <li>This environment uses Lemon Squeezy test mode</li>
        </ul>
      </div>
    </div>
  );
}
