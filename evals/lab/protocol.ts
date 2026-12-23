// Serializable contract shared by the headless runner and the Companion lab.
// No microphone audio, DOM values, credentials or free-form page content here.
export type Engine = "playwright" | "extension";
export const scenarios = [
  {
    id: "walkthrough",
    group: "Rehearsal",
    name: "Full walkthrough",
    hint: "All 14 reviewed cues, from evidence to a scoped no-data answer.",
  },
  {
    id: "detour",
    group: "Rehearsal",
    name: "Audience detour",
    hint: "Pause on a chart, change a filter, then return to the same step.",
  },
  {
    id: "slow",
    group: "Rehearsal",
    name: "Slow answer",
    hint: "A delayed stream must complete before the follow-up can run.",
  },
  {
    id: "phrases",
    group: "Speech",
    name: "Cue variations",
    hint: "Replay the text corpus against the generated pack, including rejected phrases.",
  },
  {
    id: "negative",
    group: "Speech",
    name: "Negations & quotes",
    hint: "Challenge a real export button with misleading presenter transcripts.",
  },
  {
    id: "meeting",
    group: "Speech",
    name: "Meeting isolation",
    hint: "A meeting question can make a private card. It must never act or speak.",
  },
  {
    id: "unknown",
    group: "Speech",
    name: "Unsupported answers",
    hint: "Off-topic and unsupported questions should produce no confident answer.",
  },
  {
    id: "mute",
    group: "Speech",
    name: "Physical mute",
    hint: "A voice request to unmute must leave the physical mute in force, even during a spoken rescue.",
  },
  {
    id: "replay",
    group: "Speech",
    name: "Repeated transcript",
    hint: "Deliver the same final command again after the page settles. Only one step may run.",
  },
  {
    id: "focus",
    group: "Control",
    name: "Focus moves away",
    hint: "Shift focus to another field during entry. Typing must stop before touching it.",
  },
  {
    id: "reset",
    group: "Control",
    name: "Reset mid-action",
    hint: "Start another run while the assistant is still streaming. Its late result must not advance the new run.",
  },
  {
    id: "hold",
    group: "Control",
    name: "Hold mid-typing",
    hint: "Stop an 80-character draft during entry. Check for late writes and submits.",
  },
  {
    id: "draft",
    group: "Control",
    name: "Preserve a draft",
    hint: "Dictate over an unfinished message. Check the original text stays intact.",
  },
  {
    id: "dictate",
    group: "Control",
    name: "Dictation only",
    hint: "Type a message with no submit permission. Read it back before continuing.",
  },
  {
    id: "double",
    group: "Control",
    name: "Double trigger",
    hint: "Send two Next events immediately. Require a single click.",
  },
  {
    id: "stale",
    group: "Control",
    name: "Late receipt",
    hint: "Interrupt, explicitly retry, then deliver an acknowledgment from the first attempt.",
  },
  {
    id: "inert",
    group: "Page changes",
    name: "Unresponsive button",
    hint: "A click that opens no dialog must fail its outcome check.",
  },
  {
    id: "duplicate",
    group: "Page changes",
    name: "Ambiguous control",
    hint: "Duplicate a target in the same document. Neither should be activated.",
  },
  {
    id: "frames",
    group: "Page changes",
    name: "Sibling frames",
    hint: "Two embedded copies of the same control must receive no clicks.",
  },
  {
    id: "missing",
    group: "Page changes",
    name: "Missing target",
    hint: "Remove the evidence button entirely. Pause and report what went missing.",
  },
] as const;
export type Scenario = (typeof scenarios)[number]["id"];
export type Settings = {
  engine: Engine;
  scenario: Scenario | "all";
  repeat: 1 | 3 | 10;
};
export type EventLine = {
  ms: number;
  kind: "setup" | "cue" | "receipt" | "check" | "error" | "hold";
  label: string;
  duration?: number;
};
export type Result = {
  id: Scenario;
  trial: number;
  ok: boolean;
  duration: number;
  events: EventLine[];
};
export type Report = {
  version: 1;
  suite?: string;
  runId: string;
  date: string;
  engine: Engine;
  browser: string;
  settings: Settings;
  results: Result[];
};
export const suiteVersion = "20.2";
export function sameSuite(a: Report, b: Report) {
  return (
    a.suite === b.suite &&
    a.engine === b.engine &&
    a.settings.scenario === b.settings.scenario &&
    a.settings.repeat === b.settings.repeat
  );
}
export type Update =
  | { type: "begin"; report: Report }
  | { type: "case"; id: Scenario; trial: number }
  | { type: "event"; event: EventLine }
  | { type: "frame"; jpeg: string }
  | { type: "result"; result: Result }
  | { type: "done"; runId: string }
  | { type: "error"; message: string };

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  return [...values].sort((a, b) => a - b)[
    Math.max(0, Math.ceil(values.length * p) - 1)
  ];
}
export function summarize(results: Result[]) {
  const passed = results.filter((r) => r.ok).length;
  const receipts = results.flatMap((r) =>
    r.events
      .filter((e) => e.kind === "receipt" && e.duration !== undefined)
      .map((e) => e.duration!),
  );
  const checks = results.flatMap((r) =>
    r.events.filter((e) => e.kind === "check"),
  );
  return {
    passed,
    failed: results.length - passed,
    checks: checks.length,
    actions: receipts.length,
    p50: percentile(receipts, 0.5),
    p95: percentile(receipts, 0.95),
    walkthroughP95: percentile(
      results
        .filter((r) => r.id === "walkthrough")
        .flatMap((r) =>
          r.events
            .filter((e) => e.kind === "receipt" && e.duration !== undefined)
            .map((e) => e.duration!),
        ),
      0.95,
    ),
  };
}
export function compare(report: Report, previous: Report) {
  if (!sameSuite(report, previous)) return [];
  return report.results.map((row) => {
    const peer = previous.results.find(
      (p) => p.id === row.id && p.trial === row.trial,
    );
    return {
      id: row.id,
      trial: row.trial,
      status: !peer
        ? "new"
        : peer.ok === row.ok
          ? "same"
          : row.ok
            ? "fixed"
            : "regression",
      delta: peer ? row.duration - peer.duration : null,
    };
  });
}
