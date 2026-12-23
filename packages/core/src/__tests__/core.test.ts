import { describe, expect, it } from "vitest";
import {
  DemoStateMachine,
  KnowledgeRetriever,
  detectQuestion,
  matchArmedBeat,
  parseWakeCommand,
  resolveFunctionSteps,
  type Beat,
  type DemoPack,
  type UIFunction,
} from "../index.js";

const sampleFunctions: UIFunction[] = [
  {
    id: "fill_search",
    name: "Fill Search Query",
    description: "Type a natural language analytics query into the search box",
    parameters: [
      {
        name: "query",
        type: "string",
        description: "The analytics question",
        required: true,
        defaultValue: "CPA by platform, last 14 days",
      },
    ],
    steps: [
      {
        op: "fill",
        target: [{ kind: "dataUi", value: "search-app-input" }],
        value: "{{query}}",
        replace: true,
      },
      {
        op: "pressKey",
        target: [{ kind: "dataUi", value: "search-app-input" }],
        key: "Enter",
      },
    ],
  },
  {
    id: "filter_platform",
    name: "Filter by Platform",
    description: "Filter performance analytics by advertising platform",
    parameters: [
      {
        name: "platform",
        type: "enum",
        description: "Platform name",
        required: true,
        enumValues: ["All", "TikTok", "Meta", "Google"],
      },
    ],
    steps: [
      {
        op: "select",
        target: [{ kind: "dataUi", value: "platform-filter" }],
        value: "{{platform}}",
      },
    ],
  },
];

const samplePack: DemoPack = {
  schemaVersion: 1,
  packId: "pack-sample",
  name: "Sample Pack",
  generatedAt: "2026-12-11T12:00:00.000Z",
  functions: sampleFunctions,
  script: {
    schemaVersion: 1,
    demoId: "sample",
    title: "Sample Demo",
    beats: [
      {
        id: "beat-search",
        index: 0,
        scene: "Discovery",
        title: "Run natural language search",
        triggerMode: "auto",
        triggerPhrases: [
          "let's check CPA by platform over the last 14 days",
          "search for cost per acquisition by platform",
        ],
        functionCalls: [{ functionId: "fill_search", args: { query: "CPA by platform, last 14 days" } }],
      },
      {
        id: "beat-filter",
        index: 1,
        scene: "Drilldown",
        title: "Filter to TikTok",
        triggerMode: "auto",
        triggerPhrases: ["let's filter down to TikTok only"],
        functionCalls: [{ functionId: "filter_platform", args: { platform: "TikTok" } }],
      },
    ],
  },
  knowledge: {
    schemaVersion: 1,
    demoId: "sample",
    generatedAt: "2026-12-11T12:00:00.000Z",
    chunks: [
      {
        id: "k1",
        filePath: "docs/ARCHITECTURE.md",
        lineStart: 12,
        lineEnd: 28,
        heading: "Row-Level Security and Tenant Isolation",
        content:
          "Row-level security (RLS) enforces strict agency and brand isolation at query time. Every query executes under a signed tenant token scoped to allowed brand IDs so Brightline users can never see Oak & Ember spend.",
        keywords: ["rls", "security", "tenant", "isolation", "brightline"],
        sourceType: "doc",
      },
    ],
  },
};

describe("@demo-twin/core matcher & safety", () => {
  const beat: Beat = samplePack.script.beats[0];

  it("scores an inflected short opening verb without accepting arbitrary prefixes", () => {
    const short = { ...beat, triggerPhrases: ["Ask about pricing"] };
    expect(matchArmedBeat("Asking about pricing", short).matched).toBe(true);
    expect(matchArmedBeat("Askew about pricing", short).matched).toBe(false);
  });

  it("matches paraphrases of the armed beat", () => {
    const res = matchArmedBeat(
      "Now let's check the CPA by platform across the last 14 days.",
      beat,
      true
    );
    expect(res.matched).toBe(true);
    expect(res.confidence).toBeGreaterThanOrEqual(0.72);
  });

  it("rejects negations, quotes, and future mentions with zero false positives", () => {
    const negatives = [
      "We won't check CPA by platform over the last 14 days right now.",
      "Don't search for cost per acquisition by platform yet.",
      "Later we'll check CPA by platform over the last 14 days.",
      'Earlier someone said "let\'s check CPA by platform over the last 14 days".',
      "For example, if you search for cost per acquisition by platform.",
    ];
    for (const line of negatives) {
      const res = matchArmedBeat(line, beat, true);
      expect(res.matched, `Should reject: ${line}`).toBe(false);
    }
  });

  it("parses Hey Twin and H2N STT homophone commands", () => {
    expect(parseWakeCommand("Hey Twin, hold", sampleFunctions)?.kind).toBe("hold");
    expect(parseWakeCommand("H2N fill this with Oak & Ember spend", sampleFunctions)).toMatchObject({
      kind: "fill",
      payload: "Oak & Ember spend",
    });
    expect(parseWakeCommand("Hey Twin, filter platform to TikTok", sampleFunctions)).toMatchObject({
      kind: "invoke_function",
      functionId: "filter_platform",
      args: { platform: "TikTok" },
    });
    expect(
      parseWakeCommand("Hey Twin, I'm blanking here, how does RLS work?", sampleFunctions)?.kind
    ).toBe("help_blanking");
  });

  it("detects technical audience questions and ignores filler", () => {
    expect(detectQuestion("How does row-level security work in this project?")).toBeTruthy();
    expect(detectQuestion("Can everyone see my screen?")).toBeNull();
  });
});

describe("@demo-twin/core state machine & knowledge", () => {
  it("resolves template parameters cleanly", () => {
    const steps = resolveFunctionSteps(sampleFunctions[0], { query: "Spend by campaign" });
    expect(steps[0].value).toBe("Spend by campaign");
  });

  it("keeps meeting audio strictly read-only (flashcards only, zero UI dispatches)", () => {
    const sm = new DemoStateMachine(samplePack);
    sm.start();
    const effects = sm.handleTranscript({
      id: "t1",
      text: "Hey Twin, let's check CPA by platform over the last 14 days? Also how does RLS work?",
      isFinal: true,
      source: "meeting",
      timestamp: new Date().toISOString(),
    });
    expect(effects.some((e) => e.type === "dispatch")).toBe(false);
    expect(effects.some((e) => e.type === "generate_flashcard")).toBe(true);
  });

  it("supports inline payload editing, dispatch, verification, and advancing beats", () => {
    const sm = new DemoStateMachine(samplePack);
    sm.start();
    sm.editBeatArg("beat-search", 0, "query", "ROAS by channel, last 7 days");
    const effects = sm.runNext();
    const dispatch = effects.find((e) => e.type === "dispatch");
    expect(dispatch?.type).toBe("dispatch");
    if (dispatch?.type === "dispatch") {
      expect(dispatch.intent.steps[0].value).toBe("ROAS by channel, last 7 days");
      sm.handleReceipt({
        receiptId: "r1",
        occurrenceId: dispatch.intent.occurrenceId,
        functionId: dispatch.intent.functionId,
        beatId: dispatch.intent.beatId,
        status: "verified",
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 120,
      });
    }
    expect(sm.currentBeatIndex).toBe(1);
    expect(sm.completedBeatIds).toContain("beat-search");
  });

  it("omits unrelated sentences even if the file heading matches", () => {
    const chunk = samplePack.knowledge.chunks[0];
    const retriever = new KnowledgeRetriever({
      ...samplePack.knowledge,
      chunks: [
        {
          ...chunk,
          heading: "PDF export",
          content: "## PDF export\nThe chart appears as three shades of blue.",
        },
      ],
    });
    expect(retriever.buildOfflineFlashcard("How do I export as PDF?", "meeting")).toBeNull();
  });

  it("retrieves repo-cited flashcards offline via KnowledgeRetriever", () => {
    const retriever = new KnowledgeRetriever(samplePack.knowledge);
    const card = retriever.buildOfflineFlashcard("How does RLS work in this project?", "meeting");
    expect(card).not.toBeNull();
    expect(card!.citations[0].filePath).toBe("docs/ARCHITECTURE.md");
    expect(card!.answerBullets.join(" ").toLowerCase()).toContain("isolation");
  });
});
