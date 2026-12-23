import { useMemo, useState } from "react";
import type {
  ActionReceipt,
  Beat,
  DemoPack,
  HubStateSnapshot,
  TranscriptEvent,
  UIFunction,
} from "@demo-twin/core";
import type { HubLogEntry } from "../hooks/useHubConnection";
import type { VoiceEngineResult, VoiceProviderChoice } from "../hooks/useVoiceEngine";

interface DirectorPanelProps {
  state: HubStateSnapshot | null;
  logs: HubLogEntry[];
  voice: VoiceEngineResult;
  onRunNext: () => void;
  onResume: () => void;
  onResetRun: () => void;
  onRunFunction: (functionId: string, args: Record<string, string | number | boolean>) => void;
  onClearLogs: () => void;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function formatCallPreview(beat: Beat): string[] {
  return beat.functionCalls.map((call) => {
    const entries = Object.entries(call.args ?? {});
    if (entries.length === 0) return `${call.functionId}()`;
    const argStr = entries.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ");
    return `${call.functionId}(${argStr})`;
  });
}

interface FunctionRunnerCardProps {
  fn: UIFunction;
  onRun: (functionId: string, args: Record<string, string | number | boolean>) => void;
}

function FunctionRunnerCard({ fn, onRun }: FunctionRunnerCardProps) {
  const [argDrafts, setArgDrafts] = useState<Record<string, string | boolean>>(() => {
    const initial: Record<string, string | boolean> = {};
    for (const p of fn.parameters) {
      if (p.type === "boolean") {
        initial[p.name] = Boolean(p.defaultValue ?? false);
      } else if (p.defaultValue !== undefined) {
        initial[p.name] = String(p.defaultValue);
      } else if (p.enumValues && p.enumValues.length > 0) {
        initial[p.name] = p.enumValues[0];
      } else {
        initial[p.name] = "";
      }
    }
    return initial;
  });

  const handleRun = () => {
    const resolved: Record<string, string | number | boolean> = {};
    for (const p of fn.parameters) {
      const raw = argDrafts[p.name];
      if (p.type === "boolean") {
        resolved[p.name] = Boolean(raw);
      } else if (p.type === "number") {
        const num = Number(raw);
        if (!Number.isNaN(num) && String(raw).trim() !== "") {
          resolved[p.name] = num;
        }
      } else if (typeof raw === "string" && raw.trim() !== "") {
        resolved[p.name] = raw;
      }
    }
    onRun(fn.id, resolved);
  };

  return (
    <div className="fn-card" data-ui="function-item" data-function-id={fn.id}>
      <div className="fn-card__top">
        <div>
          <div className="fn-card__name">{fn.name}</div>
          <code className="fn-card__id">{fn.id}</code>
        </div>
        <button type="button" className="mini-btn mini-btn--run" onClick={handleRun}>
          ▶ Run
        </button>
      </div>
      <p className="fn-card__desc">{fn.description}</p>
      {fn.parameters.length > 0 && (
        <div className="fn-card__params">
          {fn.parameters.map((param) => (
            <label key={param.name} className="fn-param">
              <span className="fn-param__label">
                {param.name}
                {param.required ? "*" : ""}
              </span>
              {param.type === "boolean" ? (
                <input
                  type="checkbox"
                  checked={Boolean(argDrafts[param.name])}
                  onChange={(e) =>
                    setArgDrafts((prev) => ({ ...prev, [param.name]: e.target.checked }))
                  }
                />
              ) : param.enumValues && param.enumValues.length > 0 ? (
                <select
                  className="inline-input"
                  value={String(argDrafts[param.name] ?? "")}
                  onChange={(e) =>
                    setArgDrafts((prev) => ({ ...prev, [param.name]: e.target.value }))
                  }
                >
                  {param.enumValues.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type={param.type === "number" ? "number" : "text"}
                  className="inline-input"
                  placeholder={param.description}
                  value={String(argDrafts[param.name] ?? "")}
                  onChange={(e) =>
                    setArgDrafts((prev) => ({ ...prev, [param.name]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleRun();
                    }
                  }}
                />
              )}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function DirectorPanel({
  state,
  logs,
  voice,
  onRunNext,
  onResume,
  onResetRun,
  onRunFunction,
  onClearLogs,
}: DirectorPanelProps) {
  const [simText, setSimText] = useState("");
  const [simSource, setSimSource] = useState<"presenter" | "meeting">("presenter");
  const [functionsOpen, setFunctionsOpen] = useState(false);
  const [fnFilter, setFnFilter] = useState("");
  const [logsOpen, setLogsOpen] = useState(false);

  const pack: DemoPack | null = state?.pack ?? null;
  const beats = pack?.script.beats ?? [];
  const status = state?.status ?? "ready";
  const armedBeat: Beat | null = state?.armedBeat ?? null;
  const nextBeat: Beat | null =
    state && armedBeat ? beats[state.currentBeatIndex + 1] ?? null : null;

  const transcripts: TranscriptEvent[] = state?.recentTranscripts ?? [];
  const receipts: ActionReceipt[] = state?.recentReceipts ?? [];
  const functions: UIFunction[] = pack?.functions ?? [];

  const filteredFunctions = useMemo(() => {
    const q = fnFilter.trim().toLowerCase();
    if (!q) return functions;
    return functions.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.id.toLowerCase().includes(q) ||
        f.description.toLowerCase().includes(q) ||
        (f.category ?? "").toLowerCase().includes(q)
    );
  }, [fnFilter, functions]);

  const handleSimSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = simText.trim();
    if (!trimmed) return;
    voice.sendSimulatedTranscript(trimmed, simSource);
    setSimText("");
  };

  const triggerChipPhrase = armedBeat?.triggerPhrases[0];
  const recentTranscriptsReversed = useMemo(
    () => transcripts.slice(-30).reverse(),
    [transcripts]
  );

  return (
    <section className="panel panel--director" aria-label="Live Director, Voice and Feed">
      <div className="panel__scroll panel__scroll--director">
        {/* 1. NOW / NEXT BEAT CUE CARD */}
        <div
          className={`cue-card cue-card--${status}`}
          data-ui="cue-card"
        >
          {status==="armed" && state?.holdReason && <div className="hold-banner" role="alert">{state.holdReason}</div>}
          {(status === "held" || status === "manual") && (
            <div className="hold-banner">
              <div className="hold-banner__text">
                <strong>{status === "held" ? "HELD" : "MANUAL CONTROL"}</strong>
                <span>{state?.holdReason ?? "Automation paused"}</span>
              </div>
              <button
                type="button"
                className="mini-btn mini-btn--resume-banner"
                onClick={onResume}
              >
                Resume (Space)
              </button>
            </div>
          )}

          {armedBeat ? (
            <>
              <div className="cue-card__eyebrow">
                <span className="cue-card__kicker">
                  {status === "executing"
                    ? "EXECUTING NOW"
                    : status === "ready"
                      ? "READY TO ARM"
                      : "NOW ARMED"}
                </span>
                <span className="cue-card__scene">
                  Beat {(state?.currentBeatIndex ?? 0) + 1}/{beats.length} · {armedBeat.scene}
                </span>
              </div>

              <div className="cue-card__header-row">
                <h1 className="cue-card__title">{armedBeat.title}</h1>
                <button
                  type="button"
                  className="cue-card__run-btn"
                  onClick={onRunNext}
                  title="Execute armed beat now"
                >
                  ▶ Run Beat
                </button>
              </div>

              {armedBeat.triggerPhrases.length > 0 && (
                <div className="cue-card__section">
                  <span className="cue-card__label">Say to trigger</span>
                  <div className="cue-card__triggers">
                    {armedBeat.triggerPhrases.map((phrase) => (
                      <button
                        key={phrase}
                        type="button"
                        className="cue-trigger-pill"
                        onClick={() => voice.sendSimulatedTranscript(phrase, "presenter")}
                        title="Click to simulate saying this trigger phrase"
                      >
                        “{phrase}”
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {armedBeat.speakerNotes && (
                <div className="cue-card__notes">
                  <span className="cue-card__label">Speaker Notes</span>
                  <p>{armedBeat.speakerNotes}</p>
                </div>
              )}

              {armedBeat.functionCalls.length > 0 && (
                <div className="cue-card__payloads">
                  <span className="cue-card__label">Pre-baked UI Actions</span>
                  <div className="payload-list">
                    {formatCallPreview(armedBeat).map((line, i) => (
                      <code key={`${line}_${i}`} className="payload-line">
                        {line}
                      </code>
                    ))}
                  </div>
                </div>
              )}

              <div className="cue-card__footer">
                <span className="cue-card__next-label">UP NEXT</span>
                <span className="cue-card__next-title">
                  {nextBeat ? `${nextBeat.scene} · ${nextBeat.title}` : "Final beat of script"}
                </span>
              </div>
            </>
          ) : (
            <div className="cue-card__empty">
              <div className="cue-card__eyebrow">
                <span className="cue-card__kicker">
                  {status === "ended" ? "DEMO COMPLETE" : "AWAITING DEMO PACK"}
                </span>
              </div>
              <h1 className="cue-card__title">
                {status === "ended"
                  ? "All script beats completed"
                  : "Connect Hub with a Demo Pack to begin"}
              </h1>
              {status === "ended" && (
                <button
                  type="button"
                  className="mini-btn mini-btn--run"
                  onClick={onResetRun}
                >
                  ↺ Reset Run to Beat 1
                </button>
              )}
            </div>
          )}
        </div>

        {/* 2. VOICE ENGINE & SIMULATOR CONTROLS */}
        <div className="card voice-card">
          <div className="voice-card__top">
            <div className="voice-card__buttons">
              <button
                type="button"
                data-ui="btn-mic-toggle"
                className={`voice-btn ${
                  voice.micActive
                    ? "voice-btn--mic-live"
                    : voice.micConnecting
                      ? "voice-btn--connecting"
                      : ""
                }`}
                onClick={() => void voice.toggleMic()}
                disabled={voice.micConnecting}
              >
                <span className="voice-btn__dot" />
                {voice.micConnecting
                  ? "Connecting Mic…"
                  : voice.micActive
                    ? "Stop Mic"
                    : "Start Presenter Mic"}
              </button>

              <button
                type="button"
                data-ui="btn-meeting-audio"
                className={`voice-btn ${
                  voice.meetingAudioActive ? "voice-btn--meeting-live" : ""
                }`}
                onClick={() => void voice.toggleMeetingAudio()}
                title="Capture browser tab audio (Zoom/Meet/Teams) for Q&A flashcards ONLY — never clicks UI"
              >
                <span className="voice-btn__dot" />
                {voice.meetingAudioActive
                  ? "Stop Meeting Audio"
                  : "Capture Meeting Audio (Read-Only)"}
              </button>

              {voice.isSpeaking && (
                <button
                  type="button"
                  className="voice-btn voice-btn--barge"
                  onClick={voice.bargeIn}
                  title="Stop Twin speaking immediately"
                >
                  ■ Barge-In / Stop Speaking
                </button>
              )}
            </div>

            <div className="voice-card__mode">
              <label className="mode-select">
                <span>Engine</span>
                <select
                  value={voice.providerChoice}
                  onChange={(e) =>
                    voice.setProviderChoice(e.target.value as VoiceProviderChoice)
                  }
                  disabled={voice.micActive}
                >
                  <option value="auto">
                    Auto ({voice.resolvedProvider.replace("_", " ")})
                  </option>
                  <option value="openai" disabled={state?.realtimeMode !== "openai"}>
                    Realtime {state?.realtimeMode === "openai" ? "(test transport)" : "(disabled by budget)"}
                  </option>
                  <option value="browser" disabled={!voice.browserSpeechSupported}>
                    Browser Speech (may use cloud)
                  </option>
                  <option value="local_stt" disabled={!state?.localSttConfigured}>
                    Local Whisper HTTP STT
                  </option>
                  <option value="simulated">Simulator Only</option>
                </select>
              </label>
            </div>
          </div>

          <div className="voice-status-bar">
            <div className="voice-meter">
              <span className="voice-meter__label">{voice.micStatusText}</span>
              {voice.micActive && (
                <div className="level-track" aria-label="Microphone audio level">
                  <div
                    className="level-track__fill level-track__fill--mic"
                    style={{ width: `${Math.max(6, Math.round(voice.micLevel * 100))}%` }}
                  />
                </div>
              )}
            </div>

            {voice.meetingAudioActive && (
              <div
                className="readonly-badge"
                data-ui="meeting-readonly-badge"
                title="Strict safety boundary: Meeting audio only feeds Q&A flashcards and can NEVER trigger UI clicks or Hey Twin commands."
              >
                <span className="readonly-badge__shield" aria-hidden="true">
                  🛡
                </span>
                <span>Meeting Audio: Read-Only Q&amp;A Only</span>
                <div className="level-track level-track--sm">
                  <div
                    className="level-track__fill level-track__fill--meeting"
                    style={{
                      width: `${Math.max(8, Math.round(voice.meetingAudioLevel * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {voice.voiceError && (
            <div className="voice-error" role="alert">
              <span>{voice.voiceError}</span>
              <button
                type="button"
                className="mini-btn mini-btn--ghost"
                onClick={voice.clearVoiceError}
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Simulated Voice / Command Bar */}
          <form className="sim-form" onSubmit={handleSimSubmit}>
            <select
              data-ui="sim-source-select"
              className={`sim-form__source sim-form__source--${simSource}`}
              value={simSource}
              onChange={(e) => setSimSource(e.target.value as "presenter" | "meeting")}
              aria-label="Simulated transcript source"
            >
              <option value="presenter">Presenter Mic</option>
              <option value="meeting">Meeting Audio (Read-Only)</option>
            </select>

            <input
              type="text"
              data-ui="sim-transcript-input"
              className="sim-form__input"
              value={simText}
              onChange={(e) => setSimText(e.target.value)}
              placeholder={
                simSource === "meeting"
                  ? "Simulate audience question (Read-Only Q&A — never clicks UI)…"
                  : 'Simulate speech, beat cue, or "Hey Twin, …" command…'
              }
            />

            <button
              type="submit"
              data-ui="sim-transcript-send"
              className="sim-form__send"
            >
              Send
            </button>
          </form>

          <div className="quick-chips" aria-label="One-click voice test chips">
            {triggerChipPhrase && (
              <button
                type="button"
                className="chip chip--cue"
                onClick={() => voice.sendSimulatedTranscript(triggerChipPhrase, "presenter")}
                title="Send armed beat's trigger phrase as Presenter Mic"
              >
                Cue: “{triggerChipPhrase}”
              </button>
            )}
            <button
              type="button"
              className="chip chip--danger"
              onClick={() => voice.sendSimulatedTranscript("Hey Twin, hold", "presenter")}
            >
              Hey Twin, hold
            </button>
            <button
              type="button"
              className="chip chip--twin"
              onClick={() =>
                voice.sendSimulatedTranscript(
                  "Hey Twin, I'm blanking on RLS, help me out",
                  "presenter"
                )
              }
            >
              Hey Twin, I&apos;m blanking on RLS, help me out
            </button>
            <button
              type="button"
              className="chip chip--meeting"
              onClick={() =>
                voice.sendSimulatedTranscript("How does row-level security work?", "meeting")
              }
              title="Sent with source=meeting (Read-Only Q&A only)"
            >
              [Meeting] How does row-level security work?
            </button>
            <button
              type="button"
              className="chip"
              onClick={() =>
                voice.sendSimulatedTranscript("Don't click export right now, we'll show that later", "presenter")
              }
              title="Adversarial anti-misfire safety test (must NOT fire armed beat)"
            >
              [Safety Test] Don&apos;t click that yet
            </button>
          </div>
        </div>

        {/* 3. REGISTERED UI FUNCTIONS DRAWER */}
        <div className="card drawer-card">
          <button
            type="button"
            className="drawer-card__toggle"
            data-ui="toggle-functions-drawer"
            onClick={() => setFunctionsOpen((v) => !v)}
            aria-expanded={functionsOpen}
          >
            <span className="drawer-card__title">
              Registered UI Functions
              <span className="panel__badge">{functions.length}</span>
            </span>
            <span className="drawer-card__chevron">{functionsOpen ? "▾ Hide" : "▸ Open"}</span>
          </button>

          {functionsOpen && (
            <div className="drawer-card__body">
              {functions.length > 4 && (
                <input
                  type="search"
                  className="inline-input drawer-card__search"
                  placeholder="Filter UI functions by name or id…"
                  value={fnFilter}
                  onChange={(e) => setFnFilter(e.target.value)}
                />
              )}
              {filteredFunctions.length === 0 ? (
                <div className="feed-empty">No matching registered functions.</div>
              ) : (
                <div className="fn-grid">
                  {filteredFunctions.map((fn) => (
                    <FunctionRunnerCard key={fn.id} fn={fn} onRun={onRunFunction} />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. LIVE TRANSCRIPT & ACTION RECEIPTS (both simultaneously visible!) */}
        <div className="feed-split">
          <div className="card feed-card">
            <div className="feed-card__header">
              <h3>Live Transcript</h3>
              <span className="panel__badge">{transcripts.length}</span>
            </div>
            <div className="feed-card__list">
              {recentTranscriptsReversed.length === 0 ? (
                <div className="feed-empty">
                  Speak on mic or send a line above to watch live cue matching &amp; Q&amp;A.
                </div>
              ) : (
                recentTranscriptsReversed.map((item) => (
                  <div
                    key={item.id}
                    data-ui="transcript-item"
                    className={`tx-item tx-item--${item.source} ${
                      item.isFinal ? "" : "tx-item--partial"
                    }`}
                  >
                    <div className="tx-item__meta">
                      <span className={`tx-badge tx-badge--${item.source}`}>
                        {item.source === "meeting"
                          ? "MEETING · READ-ONLY"
                          : item.source === "simulated"
                            ? "SIMULATED"
                            : "PRESENTER"}
                      </span>
                      <span className="tx-item__time">
                        {item.isFinal ? formatTime(item.timestamp) : "listening…"}
                      </span>
                    </div>
                    <p className="tx-item__text">{item.text}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="card feed-card">
            <div className="feed-card__header">
              <h3>Action Receipts</h3>
              <span className="panel__badge">{receipts.length}</span>
            </div>
            <div className="feed-card__list">
              {receipts.length === 0 ? (
                <div className="feed-empty">
                  Verified browser actions, readbacks, and latency metrics appear here.
                </div>
              ) : (
                receipts.map((receipt) => (
                  <div
                    key={receipt.receiptId}
                    data-ui="receipt-item"
                    data-status={receipt.status}
                    className={`receipt-item receipt-item--${receipt.status}`}
                  >
                    <div className="receipt-item__top">
                      <span className={`rc-pill rc-pill--${receipt.status}`}>
                        {receipt.status==="verified"&&!receipt.checked?"PERFORMED":receipt.status.toUpperCase()}
                      </span>
                      <code className="receipt-item__fn">{receipt.functionId}</code>
                      <span className="receipt-item__ms">{Math.round(receipt.durationMs)}ms</span>
                    </div>
                    {receipt.matchedLocator && (
                      <div className="receipt-item__detail">
                        <span className="receipt-item__key">Locator</span>
                        <code>{receipt.matchedLocator}</code>
                      </div>
                    )}
                    {receipt.readbackValue && (
                      <div className="receipt-item__detail">
                        <span className="receipt-item__key">Readback</span>
                        <span className="receipt-item__val">“{receipt.readbackValue}”</span>
                      </div>
                    )}
                    {receipt.error && (
                      <div className="receipt-item__error">{receipt.error}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Compact Hub Logs & Page Observation footer */}
        <div className="card logs-strip">
          <div className="logs-strip__bar">
            <button
              type="button"
              className="logs-strip__toggle"
              onClick={() => setLogsOpen((v) => !v)}
            >
              <span>Hub Logs ({logs.length})</span>
              {state?.lastObservation && (
                <span className="logs-strip__page" title={state.lastObservation.url}>
                  · Tab: {state.lastObservation.title || state.lastObservation.url}
                </span>
              )}
              <span className="drawer-card__chevron">{logsOpen ? "▾" : "▸"}</span>
            </button>
            {logsOpen && logs.length > 0 && (
              <button type="button" className="mini-btn mini-btn--ghost" onClick={onClearLogs}>
                Clear
              </button>
            )}
          </div>
          {logsOpen && (
            <div className="logs-strip__body">
              {logs.length === 0 ? (
                <div className="feed-empty">No hub log messages yet.</div>
              ) : (
                logs.slice(0, 25).map((entry) => (
                  <div key={entry.id} className={`log-line log-line--${entry.level}`}>
                    <span className="log-line__time">{formatTime(entry.timestamp)}</span>
                    <span className="log-line__lvl">{entry.level.toUpperCase()}</span>
                    <span className="log-line__msg">{entry.message}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
