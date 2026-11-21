"use client";

import { useState, useEffect, useCallback, useRef } from "react";

interface AuditEntry {
  licenseId: string;
  event: string;
  previousState: string | null;
  state: string;
  changedAt: string;
  metadata: Record<string, unknown>;
}

type LoadState = "loading" | "success" | "error" | "unauthorized" | "unavailable";

export default function AuditView() {
  const [state, setState] = useState<LoadState>("loading");
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [error, setError] = useState<string>("");
  const [selectedLicenseId, setSelectedLicenseId] = useState<string>("");
  const [limit, setLimit] = useState<number>(100);
  const limitRef = useRef(limit);
  useEffect(() => { limitRef.current = limit; }, [limit]);
  const [isLoading, setIsLoading] = useState(false);
  const [paginationNote, setPaginationNote] = useState<string>("");

  const loadAudit = useCallback(async (licenseId?: string, searchLimit?: number) => {
    const effectiveLimit = searchLimit ?? limitRef.current;
    setIsLoading(true);
    try {
      setState("loading");
      const params = new URLSearchParams();
      if (licenseId) params.append("licenseId", licenseId);
      params.append("limit", effectiveLimit.toString());

      const res = await fetch(`/api/owner/audit?${params}`, {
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
        setError(`Failed to load audit trail (${res.status})`);
        return;
      }

      const json = await res.json();
      setEntries(json.audit || []);

      if (json._meta?.note) {
        setPaginationNote(json._meta.note);
      }

      setState("success");
    } catch (err) {
      setState("error");
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // loadAudit is async; state updates happen after the fetch resolves, not synchronously
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadAudit(selectedLicenseId || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadAudit]);

  function handleFilter(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const licenseId = formData.get("licenseId") as string;
    const newLimit = Math.min(
      Math.max(1, parseInt(formData.get("limit") as string, 10) || 100),
      500
    );
    setSelectedLicenseId(licenseId);
    setLimit(newLimit);
    loadAudit(licenseId || undefined, newLimit);
  }

  if (state === "loading" && entries.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-blue-600 mx-auto mb-4"></div>
          <p className="text-slate-600">Loading audit trail...</p>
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
      <div>
        <h1 className="text-3xl font-bold text-slate-900">Audit Trail</h1>
        <p className="mt-1 text-sm text-slate-600">
          View all license state changes and events
        </p>
      </div>

      {/* Filters */}
      <form onSubmit={handleFilter} className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              License ID (optional)
            </label>
            <input
              type="text"
              name="licenseId"
              defaultValue={selectedLicenseId}
              placeholder="Filter by license"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm placeholder-slate-400 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Limit (1-500)
            </label>
            <input
              type="number"
              name="limit"
              min="1"
              max="500"
              defaultValue={limit}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={isLoading}
              className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-50"
            >
              {isLoading ? "Searching..." : "Search"}
            </button>
          </div>
        </div>

        {paginationNote && (
          <div className="rounded bg-amber-50 p-2 text-xs text-amber-900">
            <strong>Pagination Note:</strong> {paginationNote}
          </div>
        )}
      </form>

      {/* Entries */}
      {entries.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center">
          <p className="text-slate-600">No audit entries found</p>
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map((entry, idx) => (
            <div
              key={idx}
              className="rounded-lg border border-slate-200 bg-white p-4"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <p className="font-semibold text-slate-900 text-sm">
                      {entry.event}
                    </p>
                    <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-800">
                      {entry.licenseId}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-4 text-xs sm:grid-cols-4">
                    {entry.previousState && (
                      <div>
                        <p className="font-medium text-slate-700">From State</p>
                        <p className="text-slate-600">{entry.previousState}</p>
                      </div>
                    )}

                    {entry.state && (
                      <div>
                        <p className="font-medium text-slate-700">To State</p>
                        <p className="text-slate-600">{entry.state}</p>
                      </div>
                    )}

                    <div>
                      <p className="font-medium text-slate-700">Changed At</p>
                      <p className="text-slate-600">
                        {new Date(entry.changedAt).toLocaleString()}
                      </p>
                    </div>

                    {Object.keys(entry.metadata).length > 0 && (
                      <div>
                        <p className="font-medium text-slate-700">Metadata</p>
                        <p className="text-slate-600 truncate">
                          {Object.keys(entry.metadata).length} field(s)
                        </p>
                      </div>
                    )}
                  </div>

                  {Object.keys(entry.metadata).length > 0 && (
                    <div className="mt-3 rounded bg-slate-50 p-2">
                      <p className="text-xs font-medium text-slate-700 mb-1">
                        Metadata
                      </p>
                      <pre className="text-xs text-slate-600 overflow-auto max-h-40 break-words whitespace-pre-wrap">
                        {JSON.stringify(entry.metadata, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-lg border border-slate-200 bg-blue-50 p-4 text-sm text-blue-900">
        <p>
          <strong>Note:</strong> The audit trail shows the most recent entries
          across all licenses. When filtering by license ID, if the license&apos;s
          events fall outside the fetched window, earlier history may not appear.
          Increase the limit to see more historical entries.
        </p>
      </div>
    </div>
  );
}
