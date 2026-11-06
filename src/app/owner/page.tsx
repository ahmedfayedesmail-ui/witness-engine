"use client";

import { useEffect, useState } from "react";

interface License {
  id: string;
  customerId: string;
  plan: string;
  repoUrl: string;
  state: string;
  generation: number;
  createdAt: string;
}

interface Activation {
  activationId: string;
  customerId: string;
  plan: string;
  status: string;
  payments: number;
  licenseId: string | null;
  createdAt: string;
}

interface Overview {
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
  revenue: {
    totalUsd: number;
    paidActivations: number;
    currency: string;
  };
  summary: {
    activeLicenses: number;
    cancelledLicenses: number;
    deliveredActivations: number;
    pendingDeliveries: number;
    failedDeliveries: number;
  };
}

export default function OwnerDashboard() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [licenses, setLicenses] = useState<License[]>([]);
  const [activations, setActivations] = useState<Activation[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchData() {
      try {
        const [overviewRes, licensesRes, activationsRes] = await Promise.all([
          fetch("/api/owner/overview"),
          fetch("/api/owner/licenses"),
          fetch("/api/owner/activations"),
        ]);

        if (overviewRes.ok) {
          const data = await overviewRes.json();
          setOverview(data);
        }

        if (licensesRes.ok) {
          const data = await licensesRes.json();
          setLicenses(data.licenses || []);
        }

        if (activationsRes.ok) {
          const data = await activationsRes.json();
          setActivations(data.activations || []);
        }
      } catch (error) {
        console.error("Failed to fetch dashboard data:", error);
      } finally {
        setLoading(false);
      }
    }

    fetchData();
  }, []);

  if (loading) {
    return (
      <div
        style={{
          minHeight: "100vh",
          background: "#05070C",
          color: "#ECEFF4",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        Loading...
      </div>
    );
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#05070C",
        color: "#ECEFF4",
        padding: "2rem",
        fontFamily: "system-ui, sans-serif",
      }}
    >
      <h1 style={{ color: "#38BDF8", marginBottom: "2rem" }}>
        WITNESS Owner Dashboard
      </h1>

      {overview && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))",
            gap: "1.5rem",
            marginBottom: "3rem",
          }}
        >
          <div
            style={{
              background: "#0F131C",
              padding: "1.5rem",
              borderRadius: "8px",
              border: "1px solid #1E2636",
            }}
          >
            <div style={{ color: "#6EE7B7", fontSize: "2rem", fontWeight: "bold" }}>
              {overview.licenses.total}
            </div>
            <div style={{ color: "#A0AEC0", marginTop: "0.5rem" }}>
              Total Licenses
            </div>
            <div style={{ marginTop: "1rem", fontSize: "0.875rem" }}>
              <div>Active: {overview.summary.activeLicenses}</div>
              <div>Cancelled: {overview.summary.cancelledLicenses}</div>
            </div>
          </div>

          <div
            style={{
              background: "#0F131C",
              padding: "1.5rem",
              borderRadius: "8px",
              border: "1px solid #1E2636",
            }}
          >
            <div style={{ color: "#38BDF8", fontSize: "2rem", fontWeight: "bold" }}>
              {overview.activations.total}
            </div>
            <div style={{ color: "#A0AEC0", marginTop: "0.5rem" }}>
              Activations
            </div>
            <div style={{ marginTop: "1rem", fontSize: "0.875rem" }}>
              <div>Delivered: {overview.summary.deliveredActivations}</div>
              <div>Pending: {overview.summary.pendingDeliveries}</div>
              <div style={{ color: "#E9A568" }}>
                Failed: {overview.summary.failedDeliveries}
              </div>
            </div>
          </div>

          <div
            style={{
              background: "#0F131C",
              padding: "1.5rem",
              borderRadius: "8px",
              border: "1px solid #1E2636",
            }}
          >
            <div style={{ color: "#6EE7B7", fontSize: "2rem", fontWeight: "bold" }}>
              ${overview.revenue.totalUsd.toFixed(2)}
            </div>
            <div style={{ color: "#A0AEC0", marginTop: "0.5rem" }}>
              Revenue (USD)
            </div>
            <div style={{ marginTop: "1rem", fontSize: "0.875rem" }}>
              <div>Paid: {overview.revenue.paidActivations}</div>
            </div>
          </div>
        </div>
      )}

      <h2 style={{ color: "#6EE7B7", marginTop: "3rem", marginBottom: "1rem" }}>
        Active Licenses
      </h2>
      <div style={{ overflowX: "auto" }}>
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            background: "#0F131C",
            border: "1px solid #1E2636",
          }}
        >
          <thead>
            <tr style={{ background: "#161D2B", borderBottom: "1px solid #1E2636" }}>
              <th style={{ padding: "1rem", textAlign: "left" }}>License ID</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>Customer</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>Plan</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>Repository</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>State</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>Generation</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>Created</th>
            </tr>
          </thead>
          <tbody>
            {licenses.map((license) => (
              <tr key={license.id} style={{ borderBottom: "1px solid #1E2636" }}>
                <td style={{ padding: "1rem", fontFamily: "monospace", fontSize: "0.875rem" }}>
                  {license.id}
                </td>
                <td style={{ padding: "1rem" }}>{license.customerId}</td>
                <td style={{ padding: "1rem" }}>{license.plan}</td>
                <td style={{ padding: "1rem", fontSize: "0.875rem" }}>{license.repoUrl}</td>
                <td style={{ padding: "1rem" }}>
                  <span
                    style={{
                      padding: "0.25rem 0.75rem",
                      borderRadius: "4px",
                      fontSize: "0.875rem",
                      background:
                        license.state === "active"
                          ? "#10B981"
                          : license.state === "cancelled"
                            ? "#EF4444"
                            : "#6B7280",
                      color: "#FFF",
                    }}
                  >
                    {license.state}
                  </span>
                </td>
                <td style={{ padding: "1rem" }}>{license.generation}</td>
                <td style={{ padding: "1rem", fontSize: "0.875rem" }}>
                  {new Date(license.createdAt).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 style={{ color: "#6EE7B7", marginTop: "3rem", marginBottom: "1rem" }}>
        Activations
      </h2>
      <div style={{ overflowX: "auto" }}>
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            background: "#0F131C",
            border: "1px solid #1E2636",
          }}
        >
          <thead>
            <tr style={{ background: "#161D2B", borderBottom: "1px solid #1E2636" }}>
              <th style={{ padding: "1rem", textAlign: "left" }}>Activation ID</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>Customer</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>Plan</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>Status</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>Payments</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>License Issued</th>
              <th style={{ padding: "1rem", textAlign: "left" }}>Created</th>
            </tr>
          </thead>
          <tbody>
            {activations.map((activation) => (
              <tr key={activation.activationId} style={{ borderBottom: "1px solid #1E2636" }}>
                <td style={{ padding: "1rem", fontFamily: "monospace", fontSize: "0.875rem" }}>
                  {activation.activationId}
                </td>
                <td style={{ padding: "1rem" }}>{activation.customerId}</td>
                <td style={{ padding: "1rem" }}>{activation.plan}</td>
                <td style={{ padding: "1rem" }}>
                  <span
                    style={{
                      padding: "0.25rem 0.75rem",
                      borderRadius: "4px",
                      fontSize: "0.875rem",
                      background:
                        activation.status === "delivered"
                          ? "#10B981"
                          : activation.status === "fulfilled"
                            ? "#3B82F6"
                            : activation.status === "prepared"
                              ? "#F59E0B"
                              : "#EF4444",
                      color: "#FFF",
                    }}
                  >
                    {activation.status}
                  </span>
                </td>
                <td style={{ padding: "1rem" }}>{activation.payments}</td>
                <td style={{ padding: "1rem", fontFamily: "monospace", fontSize: "0.875rem" }}>
                  {activation.licenseId ? "✓ " + activation.licenseId.slice(0, 12) : "—"}
                </td>
                <td style={{ padding: "1rem", fontSize: "0.875rem" }}>
                  {new Date(activation.createdAt).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
