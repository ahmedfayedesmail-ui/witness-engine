"use client";

import { useState, useEffect } from "react";

interface License {
  licenseId: string;
  customerId: string;
  plan: string;
  repoUrl: string;
  addOnIds: string[];
  state: string;
  generation: number;
  createdAt: string;
  updatedAt: string;
}

type LoadState = "loading" | "success" | "error" | "unauthorized" | "unavailable";

export default function LicensesView() {
  const [state, setState] = useState<LoadState>("loading");
  const [licenses, setLicenses] = useState<License[]>([]);
  const [error, setError] = useState<string>("");
  const [showIssueForm, setShowIssueForm] = useState(false);
  const [issuanceLoading, setIssuanceLoading] = useState(false);
  const [issuanceError, setIssuanceError] = useState<string>("");

  useEffect(() => {
    async function loadLicenses() {
      try {
        setState("loading");
        const res = await fetch("/api/owner/licenses", {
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
          setError(`Failed to load licenses (${res.status})`);
          return;
        }

        const json = await res.json();
        setLicenses(json.licenses || []);
        setState("success");
      } catch (err) {
        setState("error");
        setError(err instanceof Error ? err.message : "Unknown error");
      }
    }

    loadLicenses();
  }, []);

  async function handleIssueLicense(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIssuanceLoading(true);
    setIssuanceError("");

    try {
      const formData = new FormData(e.currentTarget);
      const res = await fetch("/api/owner/issue-license", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          customerId: formData.get("customerId"),
          plan: formData.get("plan"),
          repoUrl: formData.get("repoUrl"),
          expiresAt: formData.get("expiresAt") || undefined,
        }),
      });

      if (res.status === 401) {
        setIssuanceError("Not authenticated");
        return;
      }

      if (res.status === 403) {
        setIssuanceError(
          "Insufficient permissions (requires license:issue + manual-override scopes)"
        );
        return;
      }

      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setIssuanceError(
          json.error ? `${json.error}: ${json.message}` : `Failed to issue license (${res.status})`
        );
        return;
      }

      const json = await res.json();
      setLicenses([json, ...licenses]);
      setShowIssueForm(false);
      (e.target as HTMLFormElement).reset();
    } catch (err) {
      setIssuanceError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setIssuanceLoading(false);
    }
  }

  if (state === "loading") {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-blue-600 mx-auto mb-4"></div>
          <p className="text-slate-600">Loading licenses...</p>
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

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-slate-900">Licenses</h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage licenses for your repositories
          </p>
        </div>
        <button
          onClick={() => setShowIssueForm(!showIssueForm)}
          className="rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 transition-colors"
        >
          {showIssueForm ? "Cancel" : "Issue License"}
        </button>
      </div>

      {showIssueForm && (
        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900 mb-4">Issue New License</h2>

          {issuanceError && (
            <div className="mb-4 rounded-lg border-l-4 border-red-500 bg-red-50 p-4">
              <p className="text-sm text-red-800">{issuanceError}</p>
            </div>
          )}

          <form onSubmit={handleIssueLicense} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Customer ID <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                name="customerId"
                required
                placeholder="cus_1234..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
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
                Expires At (ISO 8601, optional)
              </label>
              <input
                type="datetime-local"
                name="expiresAt"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="flex gap-3 pt-4">
              <button
                type="submit"
                disabled={issuanceLoading}
                className="rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 transition-colors disabled:opacity-50"
              >
                {issuanceLoading ? "Issuing..." : "Issue License"}
              </button>
              <button
                type="button"
                onClick={() => setShowIssueForm(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {licenses.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center">
          <p className="text-slate-600">No licenses found</p>
        </div>
      ) : (
        <div className="space-y-3">
          {licenses.map((license) => (
            <div
              key={license.licenseId}
              className="rounded-lg border border-slate-200 bg-white p-4 hover:shadow-sm transition-shadow"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 break-all">
                    {license.licenseId}
                  </h3>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600 sm:grid-cols-4">
                    <div>
                      <p className="font-medium text-slate-700">Customer</p>
                      <p className="truncate">{license.customerId}</p>
                    </div>
                    <div>
                      <p className="font-medium text-slate-700">Plan</p>
                      <p>{license.plan}</p>
                    </div>
                    <div>
                      <p className="font-medium text-slate-700">State</p>
                      <p className="inline-flex items-center gap-1">
                        <span
                          className={`inline-block h-2 w-2 rounded-full ${
                            license.state === "active"
                              ? "bg-green-500"
                              : license.state === "pending"
                                ? "bg-yellow-500"
                                : "bg-slate-400"
                          }`}
                        ></span>
                        {license.state}
                      </p>
                    </div>
                    <div>
                      <p className="font-medium text-slate-700">Generation</p>
                      <p>{license.generation}</p>
                    </div>
                  </div>
                  <div className="mt-2 text-xs text-slate-500">
                    <p>Repo: {license.repoUrl}</p>
                    <p>Updated: {new Date(license.updatedAt).toLocaleString()}</p>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-lg border border-slate-200 bg-blue-50 p-4 text-sm text-blue-900">
        <p>
          <strong>Note:</strong> License revocation is not yet available (HTTP 501).
          Contact support for revocation requests.
        </p>
      </div>
    </div>
  );
}
