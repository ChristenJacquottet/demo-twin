import { useEffect, useRef, useState } from "react";
import {
  sameSuite,
  compare,
  scenarios,
  summarize,
  type EventLine,
  type Report,
  type Scenario,
  type Settings,
  type Update,
} from "../../../../evals/lab/protocol";
import "./lab.css";

const engineName = { playwright: "Playwright", extension: "Chrome extension" };
const seconds = (ms: number) => (ms / 1000).toFixed(2) + "s";
const time = (report: Report) =>
  new Date(report.date).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const latency = (ms: number | null) => (ms === null ? "—" : ms + " ms");
const getHistory = async (): Promise<Report[]> => {
  const response = await fetch("/api/lab/history");
  if (!response.ok) throw Error("Cannot read saved reports");
  return response.json();
};
async function stream(
  settings: Settings,
  signal: AbortSignal,
  apply: (u: Update) => void,
) {
  const response = await fetch("/api/lab/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
    signal,
  });
  if (!response.ok || !response.body)
    throw Error((await response.text()) || "Could not start run");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "",
    done = false;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += chunk.value;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      if (!line) continue;
      const msg: Update = JSON.parse(line);
      if (msg.type === "error") throw Error(msg.message);
      if (msg.type === "done") done = true;
      apply(msg);
    }
  }
  if (!done) throw Error("Connection lost before the report was saved");
}

function exportReport(report: Report) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "rehearsal-" + report.runId + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function Timeline({ lines, live }: { lines: EventLine[]; live: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (live && list.current)
      list.current.scrollTop = list.current.scrollHeight;
  }, [lines, live]);
  return (
    <ol ref={list} className="timeline" aria-label="Time from scenario start">
      {lines.map((e, i) => (
        <li key={i} data-kind={e.kind}>
          <time>{seconds(e.ms)}</time>
          <span className="kind">{e.kind}</span>
          <span>{e.label}</span>
          {e.duration !== undefined && <small>{latency(e.duration)}</small>}
        </li>
      ))}
    </ol>
  );
}
type Live = { id: Scenario; trial: number; events: EventLine[] };
export function Lab() {
  const [history, setHistory] = useState<Report[]>([]);
  const [report, setReport] = useState<Report>();
  const [engine, setEngine] = useState<Settings["engine"]>("playwright");
  const [repeat, setRepeat] = useState<Settings["repeat"]>(1);
  const [id, select] = useState<Scenario>("walkthrough");
  const [trial, setTrial] = useState(1);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<Live>();
  const [frames, setFrames] = useState<Record<string, string[]>>({});
  const [position, seek] = useState<number>();
  const reel = frames[id + "-" + trial] ?? [];
  const frame = reel[position ?? reel.length - 1];
  const [filter, setFilter] = useState(false);
  const [notice, setNotice] = useState("");
  const controller = useRef<AbortController | null>(null);
  function openReport(next?: Report) {
    setReport(next);
    setFrames({});
    seek(undefined);
    setFilter(false);
    if (!next) return;
    setEngine(next.engine);
    setRepeat(next.settings.repeat);
    const first = next.results.find((r) => !r.ok) ?? next.results[0];
    if (first) {
      select(first.id);
      setTrial(first.trial);
    }
  }
  useEffect(() => {
    let alive = true;
    getHistory()
      .then((rows) => {
        if (alive && !controller.current) {
          setHistory(rows);
          openReport(rows[0]);
        }
      })
      .catch(() => {
        if (alive)
          setNotice("Could not load history. Start with pnpm sandbox.");
      });
    return () => {
      alive = false;
      controller.current?.abort();
    };
  }, []);
  async function launch(scenario: Settings["scenario"]) {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setNotice("");
    setFrames({});
    seek(undefined);
    setFilter(false);
    setReport(undefined);
    let current: Live | undefined;
    try {
      await stream({ engine, scenario, repeat }, abort.signal, (u) => {
        switch (u.type) {
          case "begin":
            setReport(u.report);
            break;
          case "case":
            current = { id: u.id, trial: u.trial, events: [] };
            setLive(current);
            select(u.id);
            setTrial(u.trial);
            seek(undefined);
            break;
          case "event":
            setLive((l) => l && { ...l, events: [...l.events, u.event] });
            break;
          case "frame":
            if (current) {
              const key = current.id + "-" + current.trial;
              setFrames((existing) => {
                const last = existing[key] ?? [];
                if (last.at(-1) === u.jpeg) return existing;
                // Retain at most the most recent 20 scenario trials, never on disk.
                const keep = Object.fromEntries(
                  Object.entries(existing)
                    .filter(([k]) => k !== key)
                    .slice(-19),
                );
                return { ...keep, [key]: [...last, u.jpeg].slice(-18) };
              });
            }
            break;
          case "result":
            setReport((r) => r && { ...r, results: [...r.results, u.result] });
            setLive(undefined);
            break;
        }
      });
      setHistory(await getHistory());
    } catch (err) {
      setNotice(
        abort.signal.aborted
          ? "Stopped. Incomplete runs are discarded."
          : err instanceof Error
            ? err.message
            : "Could not run lab",
      );
      openReport(history[0]);
    } finally {
      controller.current = null;
      setBusy(false);
      setLive(undefined);
    }
  }
  const rows = report?.results ?? [],
    stats = summarize(rows);
  const prior =
    report && history.find((p) => p.date < report.date && sameSuite(report, p));
  const changes = report && prior ? compare(report, prior) : [];
  const delta = changes.find((c) => c.id === id && c.trial === trial);
  const selected = scenarios.find((c) => c.id === id)!;
  const result = rows.find((r) => r.id === id && r.trial === trial);
  const lines = live?.events ?? result?.events ?? [];
  const total =
    busy && report
      ? (report.settings.scenario === "all" ? scenarios.length : 1) *
        report.settings.repeat
      : rows.length;
  const progress = total ? (100 * stats.passed) / total : 0;
  const failed = rows.filter((r) => !r.ok);
  const shown = scenarios.filter(
    (c) => !filter || failed.some((r) => r.id === c.id),
  );
  return (
    <div className="lab">
      <header>
        <div className="wrap mast">
          <div className="brand">
            <svg viewBox="0 0 34 34" width="32" aria-hidden="true">
              <rect width="34" height="34" rx="9" fill="#344ee8" />
              <path
                d="M7 17 17 7l10 10-10 10z"
                stroke="white"
                strokeWidth="2.3"
                fill="none"
              />
              <circle cx="17" cy="17" r="3" fill="#c5ff99" />
            </svg>
            Demo Twin <span>/</span> <strong>Rehearsal Lab</strong>
          </div>
          <span className="offline">
            <i />
            Offline · Local only
          </span>
        </div>
      </header>
      <main className="wrap">
        <div className="hero">
          <div>
            <h1>Rehearsal Lab</h1>
            <p>
              Replay presenter cues against Acme Insights. No microphone or API
              key required.
            </p>
          </div>
          <div className="toolbar">
            <label>
              Browser driver{" "}
              <select
                value={engine}
                disabled={busy}
                onChange={(e) => setEngine(e.target.value as typeof engine)}
              >
                <option value="playwright">Playwright</option>
                <option value="extension">Chrome extension</option>
              </select>
            </label>
            <label>
              Repeat
              <select
                value={repeat}
                disabled={busy}
                onChange={(e) =>
                  setRepeat(Number(e.target.value) as typeof repeat)
                }
              >
                {[1, 3, 10].map((n) => (
                  <option key={n} value={n}>
                    {n}×
                  </option>
                ))}
              </select>
            </label>
            {busy ? (
              <button
                className="stop"
                onClick={() => controller.current?.abort()}
              >
                ■ Stop run
              </button>
            ) : (
              <button className="primary" onClick={() => launch("all")}>
                ▶ &nbsp;Run all {scenarios.length}
              </button>
            )}
          </div>
        </div>
        {notice && (
          <div role="alert">
            {notice}
            <button onClick={() => setNotice("")}>Dismiss</button>
          </div>
        )}
        <section className="summary panel">
          <div className="summaryHead">
            <div className="history">
              <select
                aria-label="Report history"
                disabled={busy || !history.length}
                value={busy ? "" : (report?.runId ?? "")}
                onChange={(e) => {
                  openReport(history.find((p) => p.runId === e.target.value));
                  setNotice("");
                }}
              >
                {busy ? (
                  <option value="">Running · {engineName[engine]}</option>
                ) : history.length ? (
                  history.map((p, i) => (
                    <option key={p.runId} value={p.runId}>
                      {!i ? "Latest · " : ""}
                      {time(p)} · {engineName[p.engine]} · {p.settings.scenario}{" "}
                      ×{p.settings.repeat}
                    </option>
                  ))
                ) : (
                  <option>No previous runs</option>
                )}
              </select>
              <span>
                {report
                  ? "Chromium " + report.browser.split(".")[0]
                  : "Fresh browser profile"}
              </span>
            </div>
            <button
              disabled={!report || busy}
              onClick={() => report && exportReport(report)}
            >
              ↓ &nbsp;Export JSON
            </button>
          </div>
          <div className="metrics" aria-live="polite">
            <div className="score">
              <span
                className="ring"
                style={{
                  background:
                    "conic-gradient(#15976c " +
                    progress +
                    "%, " +
                    (stats.failed ? "#e25556" : "#e7eaf1") +
                    " " +
                    progress +
                    "% " +
                    (total ? (100 * rows.length) / total : 0) +
                    "%,#e7eaf1 0)",
                }}
              />
              <div>
                <small>Trials passed</small>
                <b>
                  {report ? stats.passed : "—"}
                  <em> / {total || "—"}</em>
                </b>
              </div>
            </div>
            <div>
              <small>Failed trials</small>
              <b className={stats.failed ? "bad" : ""}>
                {report ? stats.failed : "—"}
              </b>
            </div>
            <div>
              <small>Checks passed</small>
              <b>{report ? stats.checks : "—"}</b>
            </div>
            <div>
              <small>Driver receipts</small>
              <b>{report ? stats.actions : "—"}</b>
            </div>
            <div>
              <small>Median latency</small>
              <b>{latency(stats.p50)}</b>
            </div>
            <div>
              <small>95th percentile</small>
              <b>{latency(stats.p95)}</b>
            </div>
          </div>
          <div className="summaryFoot">
            <span>
              {busy
                ? "Running " +
                  (rows.length + Number(Boolean(live))) +
                  " of " +
                  (total || "…")
                : prior
                  ? "Compared with " +
                    time(prior) +
                    " · " +
                    changes.filter((c) => c.status === "fixed").length +
                    " fixed · " +
                    changes.filter((c) => c.status === "regression").length +
                    " regressions"
                  : "Compare by repeating the same run"}
            </span>
            <span>
              {stats.walkthroughP95 !== null
                ? "Walkthrough p95 " + latency(stats.walkthroughP95) + " · "
                : ""}
              Overall times include expected timeouts.
            </span>
          </div>
        </section>
        <div className="workspace">
          <aside className="panel">
            <div className="sideHead">
              <h2>Scenarios</h2>
              <button
                disabled={busy || !stats.failed}
                aria-pressed={filter}
                onClick={() => {
                  setFilter(!filter);
                  seek(undefined);
                  if (!filter && failed.length) {
                    select(failed[0].id);
                    setTrial(failed[0].trial);
                  }
                }}
              >
                {filter ? "Show all" : "Failures"}
              </button>
            </div>
            <nav aria-label="Scenarios">
              {shown.map((c, i) => {
                const batch = rows.filter((r) => r.id === c.id);
                const failure = batch.find((r) => !r.ok);
                const item = failure ?? batch.at(-1);
                const state =
                  live?.id === c.id
                    ? "running"
                    : failure
                      ? "failed"
                      : item
                        ? "passed"
                        : "pending";
                return (
                  <div key={c.id}>
                    {shown[i - 1]?.group !== c.group && <h3>{c.group}</h3>}
                    <button
                      disabled={busy}
                      aria-current={c.id === id}
                      onClick={() => {
                        select(c.id);
                        setTrial(item?.trial ?? 1);
                        seek(undefined);
                      }}
                    >
                      <span className={state} aria-label={state}>
                        {state === "running"
                          ? "●"
                          : failure
                            ? "×"
                            : item
                              ? "✓"
                              : "·"}
                      </span>
                      {c.name}
                      <small>{item ? seconds(item.duration) : ""}</small>
                    </button>
                  </div>
                );
              })}
            </nav>
          </aside>
          <article className="panel detail">
            <div className="detailHead">
              <div>
                <h3>
                  {selected.group} &nbsp;/&nbsp;{" "}
                  {String(scenarios.indexOf(selected) + 1).padStart(2, "0")}
                </h3>
                <h2>{selected.name}</h2>
                <p>{selected.hint}</p>
              </div>
              <button
                className="outline"
                disabled={busy}
                onClick={() => launch(id)}
              >
                ▶ &nbsp;Run selected
              </button>
            </div>
            {frame && (
              <figure>
                <img
                  alt="Browser checkpoint from Acme Insights"
                  src={"data:image/jpeg;base64," + frame}
                />
                <figcaption>
                  {busy
                    ? "Live checkpoints"
                    : "Checkpoint " +
                      ((position ?? reel.length - 1) + 1) +
                      " / " +
                      reel.length}{" "}
                  · {engineName[report?.engine ?? engine]} · In memory only
                </figcaption>
                {!busy && reel.length > 1 && (
                  <div className="reel">
                    <button
                      disabled={(position ?? reel.length - 1) <= 0}
                      aria-label="Previous checkpoint"
                      onClick={() => seek((position ?? reel.length - 1) - 1)}
                    >
                      ←
                    </button>
                    <input
                      aria-label="Browser checkpoint"
                      type="range"
                      min={0}
                      max={reel.length - 1}
                      value={position ?? reel.length - 1}
                      onChange={(e) => seek(Number(e.target.value))}
                    />
                    <button
                      disabled={
                        (position ?? reel.length - 1) >= reel.length - 1
                      }
                      aria-label="Next checkpoint"
                      onClick={() => seek((position ?? reel.length - 1) + 1)}
                    >
                      →
                    </button>
                  </div>
                )}
              </figure>
            )}
            <div className="traceHead">
              <strong>Event trace</strong>
              {result && (
                <span className={result.ok ? "good" : "bad"}>
                  {result.ok ? "Passed" : "Failed"} · {seconds(result.duration)}
                </span>
              )}
              {delta && delta.delta !== null && (
                <small>
                  {" "}
                  {delta.status === "same" ? "" : delta.status + " · "}
                  {delta.delta > 0 ? "+" : ""}
                  {delta.delta} ms vs prior
                </small>
              )}
              {report && report.settings.repeat > 1 && (
                <select
                  aria-label="Trial"
                  disabled={busy}
                  value={trial}
                  onChange={(e) => {
                    seek(undefined);
                    setTrial(Number(e.target.value));
                  }}
                >
                  {Array.from({ length: report.settings.repeat }, (_, i) => (
                    <option key={i} value={i + 1}>
                      Trial {i + 1}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {lines.length ? (
              <Timeline live={!!live} lines={lines} />
            ) : (
              <div className="empty">
                <div className="waves" aria-hidden="true">
                  {[8, 20, 36, 24, 44, 32, 18, 26, 10].map((height, i) => (
                    <i key={i} style={{ height }} />
                  ))}
                </div>
                <strong>
                  {busy ? "Preparing the browser…" : "Ready for a rehearsal"}
                </strong>
                <p>
                  {busy
                    ? "Waiting for the first event."
                    : "Run this scenario to see its checks, browser actions and timing."}
                </p>
              </div>
            )}
          </article>
        </div>
        <footer>
          Local reports · Last 20 runs in <code>.demo-twin/lab</code> · Scripted
          text input · No audio recorded
        </footer>
      </main>
    </div>
  );
}
