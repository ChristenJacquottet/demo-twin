import { useEffect, useState } from "react";
import { getPerformancePoints, TENANT_PROFILES } from "../data/mockData";
import type {
  PlatformFilter,
  PlatformKey,
  PlatformPerformancePoint,
  TenantName,
} from "../types";

interface PerformanceViewProps {
  tenant: TenantName;
  platformFilter: PlatformFilter;
  onPlatformFilterChange: (platform: PlatformFilter) => void;
  onAskChannel: (prompt: string) => void;
}

const PLATFORM_OPTIONS: PlatformFilter[] = ["All", "TikTok", "Meta", "Google"];

export function PerformanceView({
  tenant,
  platformFilter,
  onPlatformFilterChange,
  onAskChannel,
}: PerformanceViewProps) {
  const [selectedPlatform, setSelectedPlatform] = useState<PlatformKey | null>(
    null
  );
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const profile = TENANT_PROFILES[tenant];
  const allPoints = getPerformancePoints(tenant);
  const visiblePoints =
    platformFilter === "All"
      ? allPoints
      : allPoints.filter((point) => point.platform === platformFilter);

  useEffect(() => {
    setExportStatus(null);
    // Filtering narrows the series. Only a drill reveals its breakdown.
    setSelectedPlatform(null);
  }, [tenant, platformFilter]);

  const activePoint: PlatformPerformancePoint | null = selectedPlatform
    ? allPoints.find((point) => point.platform === selectedPlatform) ?? null
    : null;

  const handleExportPdf = () => {
    const safeTenant = tenant.replace(/[^a-z0-9]+/gi, "_");
    const filename = `Acme_Insights_Performance_${safeTenant}_${platformFilter}.pdf`;
    setExportStatus(
      `Exported ${filename} · Verified governed RLS snapshot (${profile.tenantId})`
    );
  };

  const chartWidth = 680;
  const chartHeight = 260;
  const padLeft = 56;
  const padRight = 32;
  const padTop = 28;
  const padBottom = 46;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;
  const maxCpa = 90;

  const yForValue = (value: number) =>
    padTop + plotHeight - (Math.min(value, maxCpa) / maxCpa) * plotHeight;

  const gridTicks = [0, 20, 40, 60, 80];

  const isSinglePlatform = visiblePoints.length === 1;
  const singlePoint = isSinglePlatform ? visiblePoints[0] : null;

  const barCoordinates = visiblePoints.map((point, index) => {
    const slotWidth = plotWidth / visiblePoints.length;
    const centerX = isSinglePlatform
      ? padLeft + 100
      : padLeft + slotWidth * index + slotWidth / 2;
    const barWidth = isSinglePlatform ? 84 : 74;
    const barTop = yForValue(point.cpa);
    const barHeight = Math.max(padTop + plotHeight - barTop, 4);
    const targetY = yForValue(point.targetCpa);
    return { point, centerX, barWidth, barTop, barHeight, targetY };
  });

  const creativeBars = singlePoint
    ? singlePoint.creatives.map((creative, idx) => {
        const numericCpa = Number.parseFloat(creative.cpa.replace(/[^0-9.]/g, ""));
        const startX = padLeft + 215;
        const creativePlotWidth = plotWidth - 220;
        const slot = creativePlotWidth / singlePoint.creatives.length;
        const centerX = startX + slot * idx + slot / 2;
        const barWidth = 58;
        const barTop = yForValue(numericCpa);
        const barHeight = Math.max(padTop + plotHeight - barTop, 4);
        return { creative, numericCpa, centerX, barWidth, barTop, barHeight };
      })
    : [];

  return (
    <div className="view-stack">
      <section className="page-banner">
        <div>
          <p className="eyebrow">Channel Efficiency · Last 14 Days</p>
          <h1 className="page-title">Performance Analytics</h1>
          <p className="page-description">
            Compare CPA vs target across paid channels for{" "}
            <strong>{tenant}</strong>. Click any data point to inspect creative
            drivers.
          </p>
        </div>

        <div className="perf-toolbar">
          <div className="filter-group">
            <label htmlFor="platform-filter" className="tenant-select-label">
              Platform
            </label>
            <select
              id="platform-filter"
              className="tenant-select"
              data-ui="platform-filter"
              aria-label="Platform filter"
              value={platformFilter}
              onChange={(event) =>
                onPlatformFilterChange(event.target.value as PlatformFilter)
              }
            >
              {PLATFORM_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            data-ui="export-pdf"
            onClick={handleExportPdf}
          >
            Export PDF
          </button>
        </div>
      </section>

      {exportStatus ? (
        <div
          className="export-toast"
          role="status"
          aria-live="polite"
          data-ui="export-status"
        >
          <span className="export-toast-icon" aria-hidden="true">
            ✓
          </span>
          <span className="export-toast-text">{exportStatus}</span>
          <button
            type="button"
            className="btn-icon btn-icon-light"
            aria-label="Dismiss export status"
            onClick={() => setExportStatus(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      <section className="card chart-card">
        <div className="card-header">
          <div>
            <h2 className="section-title">
              CPA by Platform vs Target ({platformFilter})
            </h2>
            <p className="section-subtitle">
              {isSinglePlatform && singlePoint
                ? `${singlePoint.headline} · Showing channel average alongside creative breakdown`
                : "Click a platform bar or marker to open the inline creative breakdown"}
            </p>
          </div>
          <div className="chart-legend">
            <span className="legend-item">
              <span className="legend-swatch swatch-over" /> Over target
            </span>
            <span className="legend-item">
              <span className="legend-swatch swatch-healthy" /> On / below target
            </span>
            <span className="legend-item">
              <span className="legend-line" /> Target CPA
            </span>
          </div>
        </div>

        <div className="chart-canvas-wrap">
          <svg
            data-ui="cpa-chart"
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            className="cpa-chart-svg"
            role="img"
            aria-label={`CPA performance chart for ${tenant}, platform filter ${platformFilter}`}
          >
            {gridTicks.map((tick) => {
              const y = yForValue(tick);
              return (
                <g key={tick}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={chartWidth - padRight}
                    y2={y}
                    stroke="#e2e8f0"
                    strokeDasharray={tick === 0 ? undefined : "4 4"}
                  />
                  <text
                    x={padLeft - 10}
                    y={y + 4}
                    textAnchor="end"
                    className="chart-axis-text"
                  >
                    ${tick}
                  </text>
                </g>
              );
            })}

            {!isSinglePlatform && barCoordinates.length > 1 ? (
              <polyline
                fill="none"
                stroke="#6366f1"
                strokeWidth="2"
                strokeOpacity="0.45"
                points={barCoordinates
                  .map((item) => `${item.centerX},${item.barTop}`)
                  .join(" ")}
              />
            ) : null}

            {isSinglePlatform ? (
              <line
                x1={padLeft + 185}
                y1={padTop}
                x2={padLeft + 185}
                y2={padTop + plotHeight}
                stroke="#cbd5e1"
                strokeDasharray="3 3"
              />
            ) : null}

            {barCoordinates.map(
              ({ point, centerX, barWidth, barTop, barHeight, targetY }) => {
                const isOverTarget = point.cpa > point.targetCpa;
                const isSelected = selectedPlatform === point.platform;
                const fillColor = isOverTarget ? "#dc2626" : "#4f46e5";

                return (
                  <g
                    key={point.platform}
                    role="button"
                    tabIndex={0}
                    data-ui={point.dataUi}
                    aria-label={`${point.platform} CPA $${point.cpa.toFixed(2)} (${point.deltaPercent > 0 ? `+${point.deltaPercent}` : point.deltaPercent}% vs target)`}
                    className="chart-point-group"
                    onClick={() => setSelectedPlatform(point.platform)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelectedPlatform(point.platform);
                      }
                    }}
                  >
                    <rect
                      x={centerX - barWidth / 2}
                      y={barTop}
                      width={barWidth}
                      height={barHeight}
                      rx="6"
                      fill={fillColor}
                      fillOpacity={isSelected ? 1 : 0.86}
                      stroke={isSelected ? "#0f172a" : "none"}
                      strokeWidth={isSelected ? 2 : 0}
                    />
                    <line
                      x1={centerX - barWidth / 2 - 8}
                      y1={targetY}
                      x2={centerX + barWidth / 2 + 8}
                      y2={targetY}
                      stroke="#0f172a"
                      strokeWidth="2"
                      strokeDasharray="4 3"
                    />
                    <circle
                      cx={centerX}
                      cy={barTop}
                      r="7"
                      fill="#ffffff"
                      stroke={fillColor}
                      strokeWidth="3"
                    />
                    <text
                      x={centerX}
                      y={barTop - 12}
                      textAnchor="middle"
                      className="chart-value-text"
                    >
                      ${point.cpa.toFixed(2)}
                    </text>
                    <text
                      x={centerX}
                      y={padTop + plotHeight + 20}
                      textAnchor="middle"
                      className="chart-label-text"
                    >
                      {point.platform}
                    </text>
                    <text
                      x={centerX}
                      y={padTop + plotHeight + 36}
                      textAnchor="middle"
                      className="chart-sublabel-text"
                    >
                      Target ${point.targetCpa.toFixed(2)}
                    </text>
                  </g>
                );
              }
            )}

            {creativeBars.map(
              ({ creative, numericCpa, centerX, barWidth, barTop, barHeight }) => {
                const fill =
                  creative.status === "critical"
                    ? "#ef4444"
                    : creative.status === "watch"
                      ? "#f59e0b"
                      : "#10b981";
                return (
                  <g key={creative.name}>
                    <rect
                      x={centerX - barWidth / 2}
                      y={barTop}
                      width={barWidth}
                      height={barHeight}
                      rx="5"
                      fill={fill}
                      fillOpacity="0.88"
                    />
                    <text
                      x={centerX}
                      y={barTop - 8}
                      textAnchor="middle"
                      className="chart-value-text"
                    >
                      ${numericCpa.toFixed(2)}
                    </text>
                    <text
                      x={centerX}
                      y={padTop + plotHeight + 20}
                      textAnchor="middle"
                      className="chart-sublabel-text"
                    >
                      {creative.name.length > 18
                        ? `${creative.name.slice(0, 17)}…`
                        : creative.name}
                    </text>
                    <text
                      x={centerX}
                      y={padTop + plotHeight + 35}
                      textAnchor="middle"
                      className="chart-sublabel-text"
                    >
                      {creative.vsTarget}
                    </text>
                  </g>
                );
              }
            )}
          </svg>
        </div>

        {activePoint ? (
          <div className="breakdown-panel" data-ui="chart-breakdown">
            <div className="breakdown-header">
              <div>
                <span className="eyebrow">
                  Inline Channel Breakdown · {activePoint.platform}
                </span>
                <h3 className="breakdown-title">{activePoint.headline}</h3>
                <p className="breakdown-summary">
                  Spend: <strong>${activePoint.spend.toLocaleString()}</strong> ·
                  Conversions: <strong>{activePoint.conversions}</strong> · ROAS:{" "}
                  <strong>{activePoint.roas.toFixed(1)}x</strong>
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  onAskChannel(
                    `Which ${activePoint.platform} creative is driving CPA changes for ${tenant}?`
                  )
                }
              >
                Ask Acme about {activePoint.platform}
              </button>
            </div>

            <div className="breakdown-grid">
              {activePoint.creatives.map((creative) => (
                <div
                  key={creative.name}
                  className={`creative-card creative-${creative.status}`}
                >
                  <div className="creative-card-top">
                    <span className="creative-name">{creative.highlightNote}</span>
                    <span className={`status-badge status-${creative.status}`}>
                      {creative.cpa}
                    </span>
                  </div>
                  <div className="creative-meta">
                    <span>Spend {creative.spend}</span>
                    <span>{creative.vsTarget}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="breakdown-placeholder">
            Click any platform point on the chart (for example,{" "}
            <strong>TikTok</strong>) to reveal creative-level drivers.
          </div>
        )}
      </section>
    </div>
  );
}
