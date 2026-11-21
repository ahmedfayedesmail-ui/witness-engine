"use client";

import { useState, useEffect } from "react";

interface Activation {
  activationId: string;
  licenseId: string;
  customerId: string;
  plan: string;
  repoUrl: string;
  status: string;
  licenseIssued: boolean;
  delivery: {
    status: string;
    attempts: number;
    deliveredAt: string | null;
    lastError: string | null;
  } | null;
  latestPayment: {
    provider: string;
    eventId: string;
    billingReason: string;
    status: string;
    currency: string;
    amountMinor: number;
    subscriptionId?: string;
    entitlementExpiresAt?: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

type LoadState = "loading" | "success" | "error" | "unauthorized" | "unavailable";

export default function ActivationsView() {
  const [state, setState] = useState<LoadState>("loading");
  const [activations, setActivations] = useState<Activation[]>([]);
  const [error, setError] = useState<string>("");
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<Record<string, string>>({});

  useEffect(() => {
    async function loadActivations() {
      try {
        setState("loading");
        const res = await fetch("/api/owner/activations", {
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
          setError(`Failed to load activations (${res.status})`);
          return;
        }

        const json = await res.json();
        setActivations(json.activations || []);
        setState("success");
      } catch (err) {
        setState("error");
        setError(err instanceof Error ? err.message : "Unknown error");
      }
    }

    loadActivations();
  }, []);

  async function handleRetryDelivery(activationId: string) {
    setRetryingId(activationId);
    setRetryError((prev) => ({ ...prev, [activationId]: "" }));

    try {
      const res = await fetch("/api/owner/retry-delivery", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ activationId }),
      });

      if (res.status === 401) {
        setRetryError((prev) => ({
          ...prev,
          [activationId]: "Not authenticated",
        }));
        return;
      }

      if (res.status === 403) {
        setRetryError((prev) => ({
          ...prev,
          [activationId]:
            "Insufficient permissions (requires license:deliver scope)",
        }));
        return;
      }

      if (res.status === 429) {
        setRetryError((prev) => ({
          ...prev,
          [activationId]: "Delivery already in progress, try again in 60 seconds",
        }));
        return;
      }

      if (res.status === 503) {
        setRetryError((prev) => ({
          ...prev,
          [activationId]: "Delivery service not configured",
        }));
        return;
      }

      if (res.status === 502) {
        setRetryError((prev) => ({
          ...prev,
          [activationId]: "Email provider rejected the delivery",
        }));
        return;
      }

      if (!res.ok) {
        await res.json().catch(() => ({}));
        setRetryError((prev) => ({
          ...prev,
          [activationId]: `Failed: ${res.status}`,
        }));
        return;
      }

      const json = await res.json();

      // Update the activation with new delivery status
      setActivations((prev) =>
        prev.map((act) =>
          act.activationId === activationId
            ? {
                ...act,
                delivery: json.delivery || act.delivery,
              }
            : act
        )
      );
    } catch (err) {
      setRetryError((prev) => ({
        ...prev,
        [activationId]:
          err instanceof Error ? err.message : "Unknown error",
      }));
    } finally {
      setRetryingId(null);
    }
  }

  if (state === "loading") {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-blue-600 mx-auto mb-4"></div>
          <p className="text-slate-600">Loading activations...</p>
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
        <h1 className="text-3xl font-bold text-slate-900">Activations</h1>
        <p className="mt-1 text-sm text-slate-600">
          Monitor activation records, payment status, and deliveries
        </p>
      </div>

      {activations.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center">
          <p className="text-slate-600">No activations found</p>
        </div>
      ) : (
        <div className="space-y-4">
          {activations.map((activation) => (
            <div
              key={activation.activationId}
              className="rounded-lg border border-slate-200 bg-white p-4 space-y-4"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="font-semibold text-slate-900 break-all text-sm">
                    {activation.activationId}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    License: {activation.licenseId}
                  </p>
                </div>
                <div className="flex gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                      activation.status === "delivered"
                        ? "bg-green-100 text-green-800"
                        : activation.status === "pending"
                          ? "bg-yellow-100 text-yellow-800"
                          : "bg-slate-100 text-slate-800"
                    }`}
                  >
                    {activation.status}
                  </span>
                  {activation.licenseIssued && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-3 py-1 text-xs font-medium text-blue-800">
                      ✓ License Issued
                    </span>
                  )}
                </div>
              </div>

              {/* Basic Info */}
              <div className="grid grid-cols-2 gap-4 text-xs sm:grid-cols-4">
                <div>
                  <p className="font-medium text-slate-700">Customer</p>
                  <p className="text-slate-600 truncate">{activation.customerId}</p>
                </div>
                <div>
                  <p className="font-medium text-slate-700">Plan</p>
                  <p className="text-slate-600">{activation.plan}</p>
                </div>
                <div>
                  <p className="font-medium text-slate-700">Repository</p>
                  <p className="text-slate-600 truncate">{activation.repoUrl}</p>
                </div>
                <div>
                  <p className="font-medium text-slate-700">Created</p>
                  <p className="text-slate-600">
                    {new Date(activation.createdAt).toLocaleDateString()}
                  </p>
                </div>
              </div>

              {/* Payment Info */}
              {activation.latestPayment && (
                <div className="rounded-lg bg-slate-50 p-3">
                  <h4 className="text-xs font-semibold text-slate-900 mb-2">
                    Latest Payment
                  </h4>
                  <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                    <div>
                      <p className="font-medium text-slate-700">Provider</p>
                      <p className="text-slate-600">{activation.latestPayment.provider}</p>
                    </div>
                    <div>
                      <p className="font-medium text-slate-700">Reason</p>
                      <p className="text-slate-600">
                        {activation.latestPayment.billingReason}
                      </p>
                    </div>
                    <div>
                      <p className="font-medium text-slate-700">Status</p>
                      <p className="text-slate-600">{activation.latestPayment.status}</p>
                    </div>
                    <div>
                      <p className="font-medium text-slate-700">Amount</p>
                      <p className="text-slate-600">
                        {(
                          activation.latestPayment.amountMinor / 100
                        ).toLocaleString("en-US", {
                          style: "currency",
                          currency: activation.latestPayment.currency,
                        })}
                      </p>
                    </div>
                  </div>
                  {activation.latestPayment.entitlementExpiresAt && (
                    <p className="text-xs text-slate-600 mt-2">
                      Expires:{" "}
                      {new Date(
                        activation.latestPayment.entitlementExpiresAt
                      ).toLocaleString()}
                    </p>
                  )}
                </div>
              )}

              {/* Delivery Status */}
              {activation.delivery && (
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-xs font-semibold text-slate-900">
                      Delivery Status
                    </h4>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium ${
                        activation.delivery.status === "delivered"
                          ? "bg-green-100 text-green-800"
                          : activation.delivery.status === "sending"
                            ? "bg-blue-100 text-blue-800"
                            : activation.delivery.status === "failed"
                              ? "bg-red-100 text-red-800"
                              : "bg-slate-100 text-slate-800"
                      }`}
                    >
                      {activation.delivery.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-3 text-xs mb-3">
                    <div>
                      <p className="font-medium text-slate-700">Attempts</p>
                      <p className="text-slate-600">{activation.delivery.attempts}</p>
                    </div>
                    {activation.delivery.deliveredAt && (
                      <div>
                        <p className="font-medium text-slate-700">Delivered</p>
                        <p className="text-slate-600">
                          {new Date(activation.delivery.deliveredAt).toLocaleString()}
                        </p>
                      </div>
                    )}
                    {activation.delivery.lastError && (
                      <div>
                        <p className="font-medium text-slate-700">Last Error</p>
                        <p className="text-red-600 truncate">
                          {activation.delivery.lastError}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Retry Action */}
                  {(activation.delivery.status === "failed" ||
                    activation.delivery.status === "sending") && (
                    <div className="space-y-2">
                      {retryError[activation.activationId] && (
                        <div className="rounded bg-red-50 p-2 text-xs text-red-800">
                          {retryError[activation.activationId]}
                        </div>
                      )}
                      <button
                        onClick={() => handleRetryDelivery(activation.activationId)}
                        disabled={
                          retryingId === activation.activationId
                        }
                        className="inline-flex items-center gap-2 rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-50"
                      >
                        {retryingId === activation.activationId
                          ? "Retrying..."
                          : "Retry Delivery"}
                      </button>
                    </div>
                  )}

                  {activation.delivery.status === "delivered" && (
                    <div className="rounded bg-green-50 p-2 text-xs text-green-800">
                      ✓ License delivered successfully
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
