import { Fragment, type CSSProperties } from "react";
import {
  ArrowCounterClockwise,
  CursorClick,
  MicrophoneSlash,
  Pause,
  Play,
} from "@phosphor-icons/react";
import { LISTEN, type CueLine, type Phase } from "./cues";
import "./score.css";

const BARS = 46;
const NOTES = ["catch the late ones", "ready to ship", "back to the list"];
const MARKS = [
  "M2 14C26 6 62 5 98 9C70 13 42 17 24 25C46 20 66 20 82 23",
  "M58 4C24 0 2 9 3 21C4 35 34 39 60 36C86 33 99 25 96 15C93 5 66 1 38 6",
  "M2 20C14 4 22 4 26 18S38 34 46 18S60 4 68 18S84 32 98 12",
];
const clean = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// The waveform follows the sentence: vowels swell, spaces go quiet.
const level = (text: string, i: number) => {
  const c = text[Math.floor((i / BARS) * text.length)] || " ";
  if (!/[\p{L}\p{N}]/u.test(c)) return 0.1;
  const drift = Math.abs(Math.sin(i * 2.3 + text.length)) * 0.36;
  return (/[aeiouy]/i.test(c) ? 0.62 : 0.28) + drift;
};

// Each word and bar starts on its own delay within the listening beat.
const at = (share: number, style?: CSSProperties) =>
  ({
    ...style,
    "--d": `${Math.round(share * LISTEN * 0.94)}ms`,
  }) as CSSProperties;

interface SpokenProps {
  text: string;
  target: string;
  mark: number;
}

function Spoken({ text, target, mark }: SpokenProps) {
  let offset = 0;
  return text.split(/\s+/).map((word, i) => {
    const share = offset / text.length;
    offset += word.length + 1;
    const key = clean(word) === target;
    return (
      <Fragment key={i}>
        <span
          className={`score-word${key ? " score-key" : ""}`}
          style={at(share)}
        >
          {word}
          {key && (
            <svg
              className={`score-mark score-mark-${mark}`}
              viewBox="0 0 100 40"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path d={MARKS[mark]} />
            </svg>
          )}
        </span>{" "}
      </Fragment>
    );
  });
}

interface Props {
  lines: readonly CueLine[];
  cue: number;
  phrase: string;
  phase: Phase;
  take: number;
  checked: boolean;
  hold: boolean;
  running: boolean;
  status: string;
  run: (cue: number) => void;
  onToggle: () => void;
  onRestart: () => void;
  reduced: boolean;
}

export default function CueScript({
  lines,
  cue,
  phrase,
  phase,
  take,
  checked,
  hold,
  running,
  status,
  run,
  onToggle,
  onRestart,
  reduced,
}: Props) {
  const custom = phrase.trim();
  const label = running
    ? hold
      ? "Resume"
      : "Hold"
    : phase === "done"
      ? "Replay cue"
      : "Run this cue";
  const Icon = running && !hold ? Pause : Play;

  return (
    <section
      className="score"
      aria-label="Cue script"
      data-phase={phase}
      data-hold={hold || undefined}
      data-live={(running && !hold) || undefined}
      data-reduced={reduced || undefined}
    >
      <header className="score-top">
        <span className="score-status">
          <i className="score-dot" aria-hidden="true" />
          {status}
        </span>
        <span className="score-mic">
          <MicrophoneSlash size={14} aria-hidden="true" />
          Simulated voice, mic off
        </span>
      </header>

      <ol className="score-lines">
        {lines.map(({ line, target, button, count }, i) => {
          const active = i === cue;
          const text = active && custom ? custom : line;
          return (
            <li key={i}>
              <button
                type="button"
                className={`score-line${active ? " score-active" : ""}`}
                aria-current={active ? "step" : undefined}
                aria-label={`Cue ${i + 1}: ${text} Click ${button}, ${count} orders`}
                onClick={() => run(i)}
              >
                <span className="score-no">
                  0{i + 1}
                  {active && (
                    <svg
                      viewBox="0 0 12 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <path d="M7 1C3 22 9 38 5 57S8 84 4 99" />
                    </svg>
                  )}
                </span>
                <span className="score-body">
                  <span
                    className={`score-text${text.length > 24 ? " score-long" : ""}`}
                  >
                    {active ? (
                      <Spoken
                        key={take}
                        text={text}
                        target={target}
                        mark={i % 3}
                      />
                    ) : (
                      text
                    )}
                  </span>
                  {active && (
                    <>
                      <span
                        className="score-wave"
                        key={`w${take}`}
                        aria-hidden="true"
                      >
                        {Array.from({ length: BARS }, (_, b) => (
                          <i
                            key={b}
                            style={at(b / BARS, {
                              height: `${level(text, b) * 100}%`,
                            })}
                          />
                        ))}
                      </span>
                      <span className="score-act">
                        <CursorClick
                          className="score-cursor"
                          size={18}
                          weight="fill"
                          aria-hidden="true"
                        />
                        <span>
                          Click <b className="score-target">{button}</b>
                        </span>
                        <svg
                          className="score-arrow"
                          viewBox="0 0 36 16"
                          aria-hidden="true"
                        >
                          <path d="M2 9C12 4 22 5 33 8M26 2L34 8L26 14" />
                        </svg>
                        <span className="score-result">{count} orders</span>
                        <svg
                          className={`score-check${checked ? " score-on" : ""}`}
                          viewBox="0 0 26 20"
                          aria-hidden="true"
                        >
                          <path d="M3 11L9 17C12 10 17 5 23 2" />
                        </svg>
                        <span className="score-note">
                          {custom ? "in your own words" : NOTES[i % 3]}
                        </span>
                      </span>
                    </>
                  )}
                </span>
                {!active && (
                  <Play
                    className="score-play"
                    size={15}
                    weight="fill"
                    aria-hidden="true"
                  />
                )}
              </button>
            </li>
          );
        })}
      </ol>

      <div className="score-controls">
        <button type="button" className="score-main" onClick={onToggle}>
          <Icon size={16} weight="fill" aria-hidden="true" />
          {label}
        </button>
        <button type="button" className="score-again" onClick={onRestart}>
          <ArrowCounterClockwise size={16} aria-hidden="true" />
          Start over
        </button>
      </div>
    </section>
  );
}
