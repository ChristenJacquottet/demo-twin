import CueScript from "./CueScript";
import { TwinLogo, RehearsalFooter } from "./EndCredits";
import { useState, useEffect, useRef } from "react";
import {
  ArrowClockwise,
  ArrowRight,
  CaretLeft,
  CaretRight,
  DotsThree,
  LockSimple,
  Play,
  Check,
  Cursor,
  X,
} from "@phosphor-icons/react";
import { DemoBrowser } from "./DemoBrowser";
import { useReducedMotion } from "./useReducedMotion";
import OrderDemo from "./OrderDemo";
import { beats, isNegated, lines, parseCue } from "./cues";
import type { Filter } from "./orders";
import "@fontsource/instrument-serif/latin-400.css";
import "@fontsource/caveat/latin-500.css";
import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./cues.css";

export default function LiveCues() {
  const reduced = useReducedMotion();
  const [cue, setCue] = useState(0);
  const [beat, setBeat] = useState(reduced ? -1 : 0);
  const [hold, pause] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [phrase, setPhrase] = useState("");
  const [take, start] = useState(0);
  const [checked, verify] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLElement>(null);
  // Time already spent in the current beat, so Hold resumes instead of restarting it.
  const clock = useRef({ take: 0, beat: 0, elapsed: 0 });
  const [typed, type] = useState("");
  const { target, button: label, count } = lines[cue];
  const [phase, delay] = beats[beat] ?? (["idle", 0] as const);
  const match = parseCue(typed);
  const running = !!delay;
  function run(i: number, sample = "") {
    setCue(i);
    setPhrase(sample);
    setBeat(0);
    start((n) => n + 1);
    pause(false);
    verify(false);
    clock.current = { take: 0, beat: 0, elapsed: 0 };
  }
  useEffect(() => {
    if (!running || hold) return;
    const at = performance.now();
    const past =
      clock.current.take === take && clock.current.beat === beat
        ? clock.current.elapsed
        : 0;
    const timer = setTimeout(
      () => setBeat((n) => n + 1),
      Math.max(0, delay - past),
    );
    return () => {
      clearTimeout(timer);
      clock.current = { take, beat, elapsed: past + performance.now() - at };
    };
  }, [beat, take, hold, delay, running]);
  useEffect(() => {
    if (phase === "done")
      verify(
        filter === target &&
          rows.current?.querySelectorAll("tbody tr:not([aria-hidden])")
            .length === count,
      );
  }, [phase, filter, count, target]);
  useEffect(() => {
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape" && running && !dialog.current?.open) pause(true);
    }
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [running]);
  function manual(key: Filter) {
    setFilter(key);
    if (phase === "click" && key === target) return;
    setBeat(-1);
    pause(false);
    verify(false);
  }
  function restart() {
    setFilter("all");
    run(0);
  }
  function tryCue() {
    if (window.scrollY > 0) stage.current?.scrollIntoView({ block: "center" });
    if (running) pause(true);
    type("");
    dialog.current?.showModal();
  }
  const status = hold
    ? "On hold"
    : phase === "listen"
      ? "Listening"
      : phase === "move"
        ? "Finding “" + label + "”"
        : phase === "click"
          ? "Clicking “" + label + "”"
          : checked
            ? "Checked"
            : "Your turn";
  return (
    <>
      <main className="dt" id="rehearsal">
        <header>
          <TwinLogo />
          <button onClick={tryCue}>
            Try your own cue <ArrowRight size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="dt-intro">
          <h1>
            You speak. Twin{" "}
            <span>
              clicks.
              <svg viewBox="0 0 246 22" preserveAspectRatio="none" aria-hidden>
                <path
                  d="M3 15 Q 88 0 243 8 M20 20 Q 147 10 231 15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          </h1>
          <p>
            Your demo co-presenter listens for rehearsed lines, clicks through
            the browser and checks what changed.
          </p>
        </div>
        <div className="dt-stage" ref={stage}>
          <CueScript
            lines={lines}
            cue={cue}
            phrase={phrase}
            phase={phase}
            take={take}
            checked={checked}
            hold={hold}
            running={running}
            status={status}
            run={run}
            onToggle={() => (running ? pause(!hold) : run(cue, phrase))}
            onRestart={restart}
            reduced={reduced}
          />
          <section
            className="dt-window"
            ref={rows}
            aria-label="Example browser"
          >
            <span className="dt-hand">
              Watch the cursor{" "}
              <svg
                width="66"
                height="44"
                viewBox="0 0 66 44"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden
              >
                <path d="M2 6 Q59 -8 51 39 M41 28 L51 41 62 28" />
              </svg>
            </span>
            <DemoBrowser
              name="Orders — Dispatch"
              icon={<b aria-hidden />}
              toolbar={
                <div className="dt-bar" aria-hidden>
                  <CaretLeft />
                  <CaretRight />
                  <ArrowClockwise />
                  <span>
                    <LockSimple weight="fill" size={13} />
                    dispatch.demo/orders
                    {filter !== "all" ? "?status=" + filter : ""}
                  </span>
                  <DotsThree size={23} />
                </div>
              }
            >
              <OrderDemo
                phase={phase}
                hold={hold}
                filter={filter}
                target={target}
                onFilter={manual}
                reducedMotion={reduced}
              />
            </DemoBrowser>
            <div className="dt-info" role="status">
              {checked ? (
                <Check size={17} weight="bold" aria-hidden="true" />
              ) : (
                <Cursor weight="fill" aria-hidden="true" />
              )}
              {checked
                ? "Clicked “" +
                  label +
                  "” and verified " +
                  count +
                  " " +
                  (target === "all" ? "" : target + " ") +
                  "orders."
                : beat === -1
                  ? "You have control. Run a cue to hand it back."
                  : hold
                    ? "On hold. You can take over."
                    : phase === "listen"
                      ? "Listening for your cue…"
                      : phase === "move"
                        ? "Moving to the “" + label + "” filter…"
                        : "Clicked “" + label + "”. Checking the results…"}
            </div>
          </section>
        </div>
        <dialog ref={dialog} aria-labelledby="cue-try">
          <button aria-label="Close" onClick={() => dialog.current?.close()}>
            <X size={20} aria-hidden="true" />
          </button>
          <h2 id="cue-try">Give Twin a line.</h2>
          <p>
            Type or use your keyboard’s dictation. This rehearsal understands
            late, ready and all orders.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (match < 0) return;
              dialog.current?.close();
              run(match, typed.trim());
            }}
          >
            <input
              aria-label="Your cue"
              aria-describedby="cue-hint"
              placeholder="Which orders are overdue?"
              maxLength={40}
              value={typed}
              onChange={(e) => type(e.target.value)}
            />
            <div id="cue-hint" role="status">
              {typed && match < 0 && (
                <p>
                  {isNegated(typed)
                    ? "Twin ignores lines that say not to do something."
                    : "Include “late”, “ready” or “all”."}
                </p>
              )}
            </div>
            <button className="dt-run" disabled={match < 0}>
              Run this cue <Play weight="fill" aria-hidden="true" />
            </button>
          </form>
        </dialog>
      </main>
      <RehearsalFooter
        onTry={tryCue}
        onReplay={() => {
          stage.current?.scrollIntoView({ block: "center" });
          restart();
        }}
      />
    </>
  );
}
