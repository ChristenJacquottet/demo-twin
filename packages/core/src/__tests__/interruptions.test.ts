import { describe, expect, it } from "vitest";
import {
  DemoStateMachine,
  DemoPackSchema,
  type ActionReceipt,
  type StateMachineEffect,
} from "../index.js";

const pack = DemoPackSchema.parse({
  schemaVersion: 1,
  packId: "panel",
  name: "Panel",
  generatedAt: "today",
  knowledge: { schemaVersion: 1, demoId: "panel", generatedAt: "today", chunks: [] },
  functions: [
    {
      id: "click_export_pdf",
      name: "Click Export PDF",
      description: "Click Export PDF",
      steps: [{ op: "click", target: [{ kind: "dataUi", value: "export" }] }],
    },
    {
      id: "fill",
      name: "Fill assistant",
      description: "Legacy composite",
      parameters: [{ name: "text", type: "string", description: "draft" }],
      steps: [
        { op: "fill", value: "{{text}}", replace: true },
        { op: "pressKey", key: "Enter" },
      ],
    },
  ],
  script: {
    schemaVersion: 1,
    demoId: "panel",
    title: "Show",
    beats: [
      {
        id: "export",
        index: 0,
        scene: "Review",
        title: "Export",
        triggerPhrases: ["export pdf"],
        functionCalls: [{ functionId: "click_export_pdf" }],
      },
      {
        id: "draft",
        index: 1,
        scene: "Draft",
        title: "Draft",
        functionCalls: [{ functionId: "fill", args: { text: "Draft" } }],
      },
    ],
  },
});
const dispatch = (effects: StateMachineEffect[]) => effects.find((e) => e.type === "dispatch")?.intent;
function say(
  m: DemoStateMachine,
  text: string,
  id = "1",
  source: "presenter" | "meeting" = "presenter"
) {
  return m.handleTranscript({ text, id, source, isFinal: true, timestamp: new Date().toISOString() });
}
function receipt(intent: NonNullable<ReturnType<typeof dispatch>>): ActionReceipt {
  return {
    receiptId: "r1",
    occurrenceId: intent.occurrenceId,
    functionId: intent.functionId,
    beatId: intent.beatId,
    status: "verified",
    startedAt: "now",
    finishedAt: "now",
    durationMs: 1,
  };
}

describe("presenter control", () => {
  it.each([
    "Hey Twin, don't click Export PDF",
    "If I say Hey Twin, next",
    "Hey Twin, do not click export PDF",
    "Hey Twin, click export PDF later",
    "Could we export PDF?",
    "We shouldn’t export PDF",
    "We were going to export PDF",
    "I was about to export PDF",
    "Export PDF but first review the totals",
    "Export PDF actually let's check that first",
    "Don't say Hey Twin, next",
    "Hey Twin, click Export PDF, actually wait",
    "Let’s not export PDF",
    "What if we export PDF",
    "I said ‘Hey Twin, next’",
    "Should I export PDF",
    "Hey Twin, run that",
    "Hey Twin, next?",
    "Hey Twin, click Export PDF?",
    "What happens if I export PDF",
    "I might export PDF tomorrow",
    "He asked me to export PDF",
    "Export PDF but wait",
  ])("holds back on %s", (text) => {
    const m = new DemoStateMachine(pack);
    m.start();
    expect(dispatch(say(m, text))).toBeUndefined();
  });
  it.each(["ready", "manual", "held", "ended"] as const)(
    "never allows speech to restart from %s",
    (state) => {
      const m = new DemoStateMachine(pack);
      m.status = state;
      for (const [i, cmd] of [
        "next",
        "skip",
        "resume",
        "click Export PDF",
        "highlight Export",
      ].entries()) {
        expect(dispatch(say(m, "Hey Twin, " + cmd, String(i)))).toBeUndefined();
        expect(m.status).toBe(state);
      }
    }
  );
  it("isolates meeting commands, including stop", () => {
    const m = new DemoStateMachine(pack);
    m.start();
    for (const cmd of ["hold", "unmute", "next", "skip", "click export PDF"]) {
      expect(say(m, "Hey Twin, " + cmd, cmd, "meeting")).toHaveLength(0);
      expect(m.status).toBe("armed");
    }
  });
  it("refuses ambiguous dictation and strips submit and replace from legacy fills", () => {
    const m = new DemoStateMachine(pack);
    m.start();
    expect(dispatch(say(m, "Hey Twin, type this with Hello"))).toBeUndefined();
    m.jumpTo(1);
    const draft = dispatch(say(m, "Hey Twin, type Hello", "2"));
    expect(draft?.steps).toHaveLength(1);
    expect(draft?.steps[0]).toMatchObject({ op: "fill", replace: false, value: "Hello" });
  });
  it("accepts only the current receipt once, even on a retry of the same beat", () => {
    const m = new DemoStateMachine(pack);
    m.start();
    const a = dispatch(m.runNext())!;
    expect(dispatch(m.runNext())).toBeUndefined();
    expect(dispatch(say(m, "Hey Twin, next"))).toBeUndefined();
    m.hold();
    m.resume();
    const b = dispatch(m.runBeatById("export"))!;
    expect(b.occurrenceId).not.toBe(a.occurrenceId);
    m.handleReceipt(receipt(a));
    expect(m.status).toBe("executing");
    expect(m.currentBeatIndex).toBe(0);
    m.handleReceipt(receipt(b));
    m.handleReceipt({ ...receipt(b), status: "failed" });
    expect(m.status).toBe("armed");
    expect(m.currentBeatIndex).toBe(1);
  });
  it("keeps a physical mute through voice unmute", () => {
    const m = new DemoStateMachine(pack);
    m.start();
    m.setVoiceMuted(true);
    say(m, "Hey Twin, unmute");
    expect(m.voiceMuted).toBe(true);
  });
});
