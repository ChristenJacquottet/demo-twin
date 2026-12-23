import type { DriverInfo, HubStateSnapshot, RunStatus } from "@demo-twin/core";
import type { ConnectionStatus } from "../hooks/useHubConnection";

interface TopBarProps {
  connectionStatus: ConnectionStatus;
  state: HubStateSnapshot | null;
  isSpeaking: boolean;
  onStartOrResume: () => void;
  onRunNext: () => void;
  onSkip: () => void;
  onHold: () => void;
  onToggleMute: () => void;
  onClearHighlight: () => void;
  onResetRun: () => void;
  onReconnect: () => void;
}

function getDriverLabel(driver: DriverInfo | null): { text: string; tone: "ok" | "warn" | "idle" } {
  if (!driver) {
    return { text: "No Driver", tone: "idle" };
  }
  if (driver.kind === "extension") {
    return { text: "Extension Connected", tone: "ok" };
  }
  if (driver.kind === "playwright") {
    return { text: "Playwright Connected", tone: "ok" };
  }
  return { text: "Mock Driver", tone: "warn" };
}

function getStatusLabel(status: RunStatus | undefined, connected: boolean): string {
  if (!connected && !status) return "OFFLINE";
  return (status ?? "ready").toUpperCase();
}

export function TopBar({
  connectionStatus,
  state,
  isSpeaking,
  onStartOrResume,
  onRunNext,
  onSkip,
  onHold,
  onToggleMute,
  onClearHighlight,
  onResetRun,
  onReconnect,
}: TopBarProps) {
  const status = state?.status;
  const isConnected = connectionStatus === "connected";
  const statusText = getStatusLabel(status, isConnected);
  const statusSlug = status ?? "offline";

  const driver = getDriverLabel(state?.activeDriver ?? null);
  const voiceMuted = state?.voiceMuted ?? false;
  const realtimeMode = state?.realtimeMode ?? "mock";
  const budget = state?.budget;
  const localSttConfigured = state?.localSttConfigured ?? false;

  const totalBeats = state?.pack?.script.beats.length ?? 0;
  const completedCount = state?.completedBeatIds.length ?? 0;
  const currentBeatNum = totalBeats > 0 ? Math.min((state?.currentBeatIndex ?? 0) + 1, totalBeats) : 0;

  let startButtonLabel = "Start";
  if (status === "held" || status === "manual") {
    startButtonLabel = "Resume";
  } else if (status === "ended") {
    startButtonLabel = "Restart";
  } else if (status === "armed") {
    startButtonLabel = "Armed";
  } else if (status === "executing") {
    startButtonLabel = "Running…";
  }

  const driverTooltip = state?.activeDriver
    ? `${state.activeDriver.kind} (${state.activeDriver.driverId})${
        state.activeDriver.tabUrl ? ` · ${state.activeDriver.tabUrl}` : ""
      }`
    : "No Chrome Extension or Playwright driver attached to Hub";

  return (
    <header className="topbar">
      <div className="topbar__left">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 3L21 12L12 21L3 12L12 3Z"
                stroke="#38bdf8"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <circle cx="12" cy="12" r="3.2" fill="#22c55e" />
            </svg>
          </span>
          <div className="brand__text">
            <div className="brand__title-row">
              <span className="brand__name">Demo Twin</span>
              <span className="brand__divider">/</span>
              <span className="brand__pack" title={state?.pack?.name ?? "No Demo Pack"}>
                {state?.pack?.name ?? "No Pack Loaded"}
              </span>
            </div>
            {totalBeats > 0 && (
              <span className="brand__meta">
                Beat {currentBeatNum}/{totalBeats} · {completedCount} completed
              </span>
            )}
          </div>
        </div>

        <div className="status-pills">
          <span
            data-ui="companion-status"
            data-status={statusSlug}
            className={`status-badge status-badge--${statusSlug}`}
            title={state?.holdReason ? `Reason: ${state.holdReason}` : `Run status: ${statusText}`}
          >
            <span className="status-badge__dot" />
            {statusText}
          </span>

          <span
            className={`pill pill--driver-${driver.tone}`}
            title={driverTooltip}
            data-ui="driver-status"
          >
            <span className="pill__dot" />
            {driver.text}
          </span>

          <span
            className={`pill ${realtimeMode === "openai" ? "pill--voice-openai" : "pill--voice-mock"}`}
            data-ui="voice-mode-pill"
            title={
              realtimeMode === "openai"
                ? "OpenAI Realtime WebRTC configured on Hub"
                : "Unmetered voice is off. Use the simulator or a local transcription server."
            }
          >
            {realtimeMode === "openai" ? "Realtime configured" : "Simulator"}
            {localSttConfigured ? " + Local STT" : ""}
          </span>

          {budget && (
            <details className="budget" data-status={budget.status} data-ui="budget">
              <summary className="pill" aria-live="polite">
                {budget.status === "error"
                  ? "API locked · ledger error"
                  : budget.status === "off"
                    ? "API off · $0 limit"
                    : (budget.status === "warning"
                        ? "Budget warning"
                        : budget.status === "blocked"
                          ? "API blocked"
                          : "API") +
                      " · $" +
                      (budget.pending + budget.spent).toFixed(2) +
                      " / $" +
                      budget.limit.toFixed(2)}
              </summary>
              <div>
                <strong>Local API budget · ${budget.ceiling} maximum</strong>
                <br />
                {budget.status === "error" ? (
                  "Ledger unavailable. Paid requests are blocked."
                ) : (
                  <>
                    Estimated spend · ${budget.spent.toFixed(6)}
                    <br />
                    Reserved · ${budget.pending.toFixed(6)}
                    <br />
                    Tokens · {budget.input} in / {budget.output} out
                    <br />
                    {budget.requests} requests · {budget.unpriced} unconfirmed
                    <br />
                    {budget.status === "off"
                      ? "Paid requests are disabled."
                      : budget.status === "blocked"
                        ? "The next request cannot fit."
                        : budget.status === "warning"
                          ? "At least 80% used or reserved."
                          : "Warns at 80%. No automatic reset."}
                  </>
                )}
              </div>
            </details>
          )}
          {connectionStatus !== "connected" && (
            <button
              type="button"
              className="pill pill--hub-disconnected"
              onClick={onReconnect}
              title="Click to reconnect to Demo Twin Hub"
            >
              <span className="pill__dot" />
              {connectionStatus === "connecting" ? "Connecting Hub…" : "Hub Offline · Retry"}
            </button>
          )}
        </div>
      </div>

      <div className="topbar__controls" role="toolbar" aria-label="Presenter Controls">
        <button
          type="button"
          data-ui="btn-start"
          className={`ctrl-btn ${
            status === "held" || status === "manual"
              ? "ctrl-btn--resume"
              : status === "armed"
                ? "ctrl-btn--armed"
                : "ctrl-btn--primary"
          }`}
          disabled={!isConnected || status === "executing" || status === "armed"}
          onClick={onStartOrResume}
          title="Start or Resume demo run (Space)"
        >
          <span>{startButtonLabel}</span>
          <kbd>Space</kbd>
        </button>

        <button
          type="button"
          data-ui="btn-run-next"
          className="ctrl-btn ctrl-btn--action"
          disabled={!isConnected || status !== "armed" || Boolean(state?.holdReason)}
          onClick={onRunNext}
          title="Execute armed beat immediately (ArrowRight or Enter)"
        >
          <span>Run Next</span>
          <kbd>→</kbd>
        </button>

        <button
          type="button"
          data-ui="btn-skip"
          className="ctrl-btn ctrl-btn--subtle"
          disabled={!isConnected || status !== "armed"}
          onClick={onSkip}
          title="Skip armed beat (S)"
        >
          <span>Skip</span>
          <kbd>S</kbd>
        </button>

        <button
          type="button"
          data-ui="btn-hold"
          className={`ctrl-btn ctrl-btn--danger ${status === "held" ? "ctrl-btn--danger-active" : ""}`}
          onClick={onHold}
          title="Emergency HOLD / STOP & Barge-In (Escape)"
        >
          <span>HOLD / STOP</span>
          <kbd>Esc</kbd>
        </button>

        <button
          type="button"
          data-ui="btn-mute"
          className={`ctrl-btn ${
            voiceMuted ? "ctrl-btn--muted" : isSpeaking ? "ctrl-btn--speaking" : "ctrl-btn--subtle"
          }`}
          onClick={onToggleMute}
          title="Mute or Unmute Twin spoken replies (M)"
        >
          <span>{voiceMuted ? "Voice Muted" : isSpeaking ? "Speaking…" : "Mute Voice"}</span>
          <kbd>M</kbd>
        </button>

        <button
          type="button"
          data-ui="btn-clear-highlight"
          className="ctrl-btn ctrl-btn--ghost"
          onClick={onClearHighlight}
          disabled={!isConnected}
          title="Clear DOM spotlight highlight overlay"
        >
          <span>Clear Spotlight</span>
        </button>

        <button
          type="button"
          data-ui="btn-reset"
          className="ctrl-btn ctrl-btn--ghost ctrl-btn--icon-only"
          onClick={onResetRun}
          disabled={!isConnected || !state?.pack}
          title="Reset run back to Beat 1"
          aria-label="Reset run"
        >
          ↺
        </button>
      </div>
    </header>
  );
}
