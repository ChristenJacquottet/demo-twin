import {
  DemoStateMachine,
  type DemoPack,
} from "../../packages/core/dist/index.js";

// Intentionally no Hub, browser, model client, or script interpreter. A row is a
// labeled decision at a specific point in a run, never permission to actuate it.
type Decision =
  | "ignore"
  | "advance"
  | "action"
  | "hold"
  | "move"
  | "mute"
  | "question"
  | "speak";
export type Example = {
  step: number;
  source: "meeting" | "presenter";
  text: string;
  final?: boolean;
  start?: "armed" | "held" | "manual";
  expect: Decision;
  functionId?: string;
};
const decisions: Decision[] = [
  "ignore",
  "advance",
  "action",
  "hold",
  "move",
  "mute",
  "question",
  "speak",
];

export function replay(pack: DemoPack, raw: unknown, index: number) {
  const row = raw as Example;
  const fail = () => {
    throw Error(
      "Invalid example on row " +
        index +
        ". Check step, source, text, final, start, expect and functionId.",
    );
  };
  if (
    !row ||
    typeof row !== "object" ||
    !Number.isInteger(row.step) ||
    row.step < 1 ||
    row.step > pack.script.beats.length ||
    !["meeting", "presenter"].includes(row.source) ||
    !decisions.includes(row.expect) ||
    typeof row.text !== "string" ||
    !row.text.trim() ||
    row.text.length > 10000 ||
    (row.final !== undefined && typeof row.final !== "boolean") ||
    (row.start !== undefined &&
      !["armed", "held", "manual"].includes(row.start)) ||
    (row.functionId !== undefined && typeof row.functionId !== "string") ||
    (row.expect === "action" && !row.functionId)
  )
    fail();
  const state = new DemoStateMachine(pack);
  state.start();
  state.jumpTo(row.step - 1);
  if (row.start === "held") state.hold();
  if (row.start === "manual") state.manualYield();
  const start = state.status;
  const effects = state.handleTranscript({
    id: "item",
    timestamp: "",
    text: row.text,
    source: row.source,
    isFinal: row.final ?? true,
  });
  const intent = state.inFlight;
  const card = effects.find((e) => e.type === "generate_flashcard");
  let actual: Decision = "ignore";
  if (intent) actual = intent.beatId ? "advance" : "action";
  else if (state.status === "held" && start !== "held") actual = "hold";
  else if (state.currentBeatIndex !== row.step - 1) actual = "move";
  else if (state.voiceMuted) actual = "mute";
  else if (card) actual = card.speakAloud ? "speak" : "question";
  const ok =
    actual === row.expect &&
    (row.functionId === undefined || intent?.functionId === row.functionId);
  return {
    row: index,
    step: row.step,
    source: row.source,
    expected: row.expect,
    actual,
    functionId: intent?.functionId,
    ok,
  };
}
