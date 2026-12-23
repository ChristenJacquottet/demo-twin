import { useEffect, useState } from "react";
import {
  getAlertsForTenant,
  getKpisForTenant,
  TENANT_PROFILES,
} from "../data/mockData";
import type { AlertItem, PlatformFilter, TenantName } from "../types";

interface HomeViewProps {
  tenant: TenantName;
  onAskWhy: (prompt: string) => void;
  onInspectPlatform: (platform: PlatformFilter) => void;
  onOpenSearch: () => void;
}

export function HomeView({
  tenant,
  onAskWhy,
  onInspectPlatform,
  onOpenSearch,
}: HomeViewProps) {
  const [activeEvidenceAlert, setActiveEvidenceAlert] =
    useState<AlertItem | null>(null);

  const profile = TENANT_PROFILES[tenant];
  const kpis = getKpisForTenant(tenant);
  const alerts = getAlertsForTenant(tenant);

  useEffect(() => {
    setActiveEvidenceAlert(null);
  }, [tenant]);

  useEffect(() => {
    if (!activeEvidenceAlert) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveEvidenceAlert(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeEvidenceAlert]);

  return (
    <div className="view-stack">
      <section className="page-banner">
        <div>
          <p className="eyebrow">
            Signed in as {profile.persona} · {profile.role}
          </p>
          <h1 className="page-title">Marketing Command Center</h1>
          <p className="page-description">
            Live anomalies and governed campaign KPIs scoped automatically to{" "}
            <strong>{tenant}</strong>.
          </p>
        </div>
        <div className="banner-badges">
          <span className="pill pill-neutral">Snowflake Marts · Fresh 6m ago</span>
          <span className="pill pill-rls">RLS Active · {profile.tenantId}</span>
        </div>
      </section>

      <section className="kpi-grid" aria-label="Key performance metrics">
        {kpis.map((kpi) => (
          <article key={kpi.id} className="card kpi-card">
            <div className="kpi-top">
              <span className="kpi-label">{kpi.label}</span>
              <span className={`delta-chip delta-${kpi.tone}`}>{kpi.delta}</span>
            </div>
            <div className="kpi-value">{kpi.value}</div>
            <p className="kpi-subtext">{kpi.subtext}</p>
          </article>
        ))}
      </section>

      <div className="home-columns">
        <section className="card alerts-panel" aria-label="Needs Attention">
          <div className="card-header">
            <div>
              <h2 className="section-title">Needs Attention</h2>
              <p className="section-subtitle">
                Automated 14-day threshold alerts across active channels
              </p>
            </div>
            <span className="count-badge">{alerts.length} alerts</span>
          </div>

          <div className="alerts-list">
            {alerts.map((alert) => (
              <article
                key={alert.id}
                className={`alert-card alert-${alert.severity}`}
                data-ui="alert"
                data-platform={alert.platform.toLowerCase()}
              >
                <div className="alert-header">
                  <div className="alert-title-group">
                    <span className={`severity-pill severity-${alert.severity}`}>
                      {alert.severity === "critical"
                        ? "High Priority"
                        : alert.severity === "warning"
                          ? "Watch"
                          : "Pacing"}
                    </span>
                    <span className="alert-platform-tag">{alert.platform}</span>
                    <span className="alert-period">{alert.period}</span>
                  </div>
                  <strong className="alert-metric">{alert.metricSummary}</strong>
                </div>

                <h3 className="alert-title">{alert.title}</h3>
                <p className="alert-description">{alert.description}</p>

                <div className="alert-actions">
                  {alert.hasEvidenceModal ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      data-ui="alert-evidence-toggle"
                      onClick={() => setActiveEvidenceAlert(alert)}
                    >
                      Show evidence
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      data-ui={`alert-inspect-${alert.platform.toLowerCase()}`}
                      onClick={() => onInspectPlatform(alert.platform)}
                    >
                      Inspect in Performance
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onAskWhy(alert.askPrompt)}
                  >
                    Open in Ask Acme
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>

        <aside className="card governance-panel">
          <div className="card-header">
            <div>
              <h2 className="section-title">Governance & Shortcuts</h2>
              <p className="section-subtitle">
                Active session scope and quick workflows
              </p>
            </div>
          </div>

          <div className="rls-box">
            <span className="rls-box-label">Active Row-Level Security Rule</span>
            <code className="rls-code">{profile.rlsRule}</code>
            <p className="rls-box-note">
              Every Natural Search query, Ask Acme prompt, chart filter, and PDF
              export inherits this predicate before data is aggregated.
            </p>
          </div>

          <div className="shortcut-list">
            <button
              type="button"
              className="shortcut-btn"
              onClick={onOpenSearch}
            >
              <span className="shortcut-title">Run Natural Search</span>
              <span className="shortcut-desc">
                Ask "CPA by platform, last 14 days" in plain English
              </span>
            </button>

            <button
              type="button"
              className="shortcut-btn"
              onClick={() => onInspectPlatform("TikTok")}
            >
              <span className="shortcut-title">Drill into Channel Performance</span>
              <span className="shortcut-desc">
                Compare CPA vs target and export a governed PDF snapshot
              </span>
            </button>
          </div>
        </aside>
      </div>

      {activeEvidenceAlert && activeEvidenceAlert.evidence ? (
        <div
          className="modal-backdrop"
          onClick={() => setActiveEvidenceAlert(null)}
        >
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="evidence-modal-title"
            data-ui="alert-evidence-dialog"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="severity-pill severity-critical">
                  Governed Evidence
                </span>
                <h2 id="evidence-modal-title" className="modal-title">
                  {activeEvidenceAlert.title} · {activeEvidenceAlert.metricSummary}
                </h2>
                <p className="modal-subtitle">
                  Filtered to {activeEvidenceAlert.brand} on{" "}
                  {activeEvidenceAlert.platform} ({activeEvidenceAlert.period})
                </p>
              </div>
              <button
                type="button"
                className="btn-icon"
                aria-label="Close evidence dialog"
                data-ui="alert-evidence-close"
                onClick={() => setActiveEvidenceAlert(null)}
              >
                ×
              </button>
            </div>

            <div className="evidence-metrics-grid">
              <div className="evidence-metric">
                <span className="evidence-metric-label">
                  {activeEvidenceAlert.evidence.baselineLabel}
                </span>
                <strong className="evidence-metric-value">
                  {activeEvidenceAlert.evidence.baselineValue}
                </strong>
              </div>
              <div className="evidence-metric">
                <span className="evidence-metric-label">
                  {activeEvidenceAlert.evidence.currentLabel}
                </span>
                <strong className="evidence-metric-value text-danger">
                  {activeEvidenceAlert.evidence.currentValue}
                </strong>
              </div>
              <div className="evidence-metric">
                <span className="evidence-metric-label">Variance</span>
                <strong className="evidence-metric-value text-danger">
                  {activeEvidenceAlert.evidence.deltaLabel}
                </strong>
              </div>
              <div className="evidence-metric">
                <span className="evidence-metric-label">Spend Impacted</span>
                <strong className="evidence-metric-value">
                  {activeEvidenceAlert.evidence.spendImpacted}
                </strong>
              </div>
            </div>

            <div className="evidence-trend-card">
              <div className="evidence-trend-header">
                <span>14-Day CPA Trajectory</span>
                <code>{activeEvidenceAlert.evidence.sqlFilter}</code>
              </div>
              <EvidenceSparkline
                points={activeEvidenceAlert.evidence.trendPoints}
              />
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Creative / Ad Group</th>
                    <th>Campaign</th>
                    <th className="num">Spend</th>
                    <th className="num">Conv.</th>
                    <th className="num">CPA</th>
                    <th className="num">vs Target</th>
                  </tr>
                </thead>
                <tbody>
                  {activeEvidenceAlert.evidence.rows.map((row) => (
                    <tr key={row.creative}>
                      <td className="font-semibold">{row.creative}</td>
                      <td>{row.campaign}</td>
                      <td className="num">{row.spend}</td>
                      <td className="num">{row.conversions}</td>
                      <td className="num font-semibold">{row.cpa}</td>
                      <td className="num">
                        <span className={`status-badge status-${row.status}`}>
                          {row.vsTarget}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="evidence-recommendation">
              <strong>Recommended action:</strong>{" "}
              {activeEvidenceAlert.evidence.recommendation}
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setActiveEvidenceAlert(null)}
              >
                Close
              </button>
              <button
                type="button"
                className="btn btn-primary"
                data-ui="alert-evidence-ask"
                onClick={() => {
                  const prompt = activeEvidenceAlert.askPrompt;
                  setActiveEvidenceAlert(null);
                  onAskWhy(prompt);
                }}
              >
                Ask why
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function EvidenceSparkline({ points }: { points: number[] }) {
  const width = 560;
  const height = 74;
  const padX = 16;
  const padY = 12;
  const minVal = Math.min(...points) - 1.5;
  const maxVal = Math.max(...points) + 1.5;
  const span = Math.max(maxVal - minVal, 1);

  const coords = points.map((val, idx) => {
    const x =
      padX + (idx / Math.max(points.length - 1, 1)) * (width - padX * 2);
    const y = height - padY - ((val - minVal) / span) * (height - padY * 2);
    return { x, y, val };
  });

  const polyline = coords.map((p) => `${p.x},${p.y}`).join(" ");

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="evidence-sparkline"
      role="img"
      aria-label="14-day CPA trend line"
    >
      <polyline
        fill="none"
        stroke="#dc2626"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={polyline}
      />
      {coords.map((pt, index) => (
        <circle
          key={index}
          cx={pt.x}
          cy={pt.y}
          r={index === coords.length - 1 ? 4.5 : 3}
          fill={index === coords.length - 1 ? "#dc2626" : "#ffffff"}
          stroke="#dc2626"
          strokeWidth="2"
        />
      ))}
    </svg>
  );
}
