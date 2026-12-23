import { z } from "zod";

export const LocatorStrategySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("dataUi"),
    value: z.string().min(1),
    within: z.string().optional(),
  }),
  z.object({
    kind: z.literal("testId"),
    value: z.string().min(1),
  }),
  z.object({
    kind: z.literal("role"),
    role: z.string().min(1),
    name: z.string().optional(),
    exact: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("label"),
    text: z.string().min(1),
  }),
  z.object({
    kind: z.literal("placeholder"),
    text: z.string().min(1),
  }),
  z.object({
    kind: z.literal("text"),
    text: z.string().min(1),
    exact: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("css"),
    selector: z.string().min(1),
  }),
]);

export type LocatorStrategy = z.infer<typeof LocatorStrategySchema>;

export const ActionOpSchema = z.enum([
  "fill",
  "click",
  "select",
  "scroll",
  "navigate",
  "highlight",
  "wait",
  "pressKey",
  "assert",
]);

export type ActionOp = z.infer<typeof ActionOpSchema>;

// A reviewed, data-only postcondition. Never execute expressions from packs.
export const OutcomeSchema = z.object({
  dataUi: z.string().regex(/^[a-zA-Z0-9_.:-]+$/),
  text: z.string().min(1).optional(),
  value: z.string().optional(),
  count: z.number().int().positive().max(100).optional(),
  timeoutMs: z.number().int().min(100).max(60000).optional(),
}).strict();
export type Outcome = z.infer<typeof OutcomeSchema>;

export const ActionStepSchema = z.object({
  op: ActionOpSchema,
  check: OutcomeSchema.optional(),
  target: z.array(LocatorStrategySchema).optional(),
  value: z.string().optional(),
  replace: z.boolean().optional(),
  typingDelayMs: z.number().int().min(0).max(250).optional(),
  durationMs: z.number().int().min(0).max(60000).optional(),
  label: z.string().optional(),
  url: z.string().optional(),
  key: z.string().optional(),
  description: z.string().optional(),
});

export type ActionStep = z.infer<typeof ActionStepSchema>;

export const FunctionParamSchema = z.object({
  name: z.string().min(1),
  type: z.enum(["string", "number", "boolean", "enum"]).default("string"),
  description: z.string(),
  required: z.boolean().default(false),
  defaultValue: z.union([z.string(), z.number(), z.boolean()]).optional(),
  enumValues: z.array(z.string()).optional(),
});

export type FunctionParam = z.infer<typeof FunctionParamSchema>;

export const UIFunctionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  category: z.string().optional(),
  pageHint: z.string().optional(),
  sourceFile: z.string().optional(),
  parameters: z.array(FunctionParamSchema).default([]),
  steps: z.array(ActionStepSchema).min(1),
});

export type UIFunction = z.infer<typeof UIFunctionSchema>;

export const BeatFunctionCallSchema = z.object({
  functionId: z.string().min(1),
  args: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
});

export type BeatFunctionCall = z.infer<typeof BeatFunctionCallSchema>;

export const BeatSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().min(0),
  scene: z.string().min(1),
  title: z.string().min(1),
  triggerMode: z.enum(["auto", "manual", "commandOnly"]).default("auto"),
  triggerPhrases: z.array(z.string().min(1)).default([]),
  functionCalls: z.array(BeatFunctionCallSchema).default([]),
  highlightLabel: z.string().optional(),
  speakerNotes: z.string().optional(),
  expectedOutcome: z.string().optional(),
  checks: z.array(OutcomeSchema).min(1).optional(),
  estimatedDurationSec: z.number().positive().optional(),
});

export type Beat = z.infer<typeof BeatSchema>;

export const DemoScriptSchema = z.object({
  schemaVersion: z.literal(1),
  demoId: z.string().min(1),
  title: z.string().min(1),
  targetUrl: z.string().optional(),
  beats: z.array(BeatSchema),
});

export type DemoScript = z.infer<typeof DemoScriptSchema>;

export const KnowledgeChunkSchema = z.object({
  id: z.string().min(1),
  filePath: z.string().min(1),
  lineStart: z.number().int().min(1),
  lineEnd: z.number().int().min(1),
  heading: z.string(),
  content: z.string(),
  keywords: z.array(z.string()).default([]),
  sourceType: z.enum(["doc", "code", "script", "config"]).default("doc"),
});

export type KnowledgeChunk = z.infer<typeof KnowledgeChunkSchema>;

export const KnowledgeIndexSchema = z.object({
  schemaVersion: z.literal(1),
  demoId: z.string().min(1),
  generatedAt: z.string(),
  chunks: z.array(KnowledgeChunkSchema),
});

export type KnowledgeIndex = z.infer<typeof KnowledgeIndexSchema>;

export const DemoPackSchema = z.object({
  schemaVersion: z.literal(1),
  packId: z.string().min(1),
  name: z.string().min(1),
  repoPath: z.string().optional(),
  targetUrl: z.string().optional(),
  generatedAt: z.string(),
  functions: z.array(UIFunctionSchema),
  script: DemoScriptSchema,
  knowledge: KnowledgeIndexSchema,
});

export type DemoPack = z.infer<typeof DemoPackSchema>;

export const ActionReceiptSchema = z.object({
  receiptId: z.string().min(1),
  occurrenceId: z.string().min(1),
  functionId: z.string().min(1),
  beatId: z.string().optional(),
  checked: z.number().int().nonnegative().optional(),
  status: z.enum(["verified", "failed", "yielded", "cancelled"]),
  startedAt: z.string(),
  finishedAt: z.string(),
  durationMs: z.number().min(0),
  matchedLocator: z.string().optional(),
  readbackValue: z.string().optional(),
  error: z.string().optional(),
});

export type ActionReceipt = z.infer<typeof ActionReceiptSchema>;

export const CitationSchema = z.object({
  filePath: z.string(),
  lineStart: z.number().int().min(1),
  lineEnd: z.number().int().min(1),
  heading: z.string(),
  snippet: z.string(),
});

export type Citation = z.infer<typeof CitationSchema>;

export const FlashcardSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  answerBullets: z.array(z.string()),
  spokenSummary: z.string(),
  citations: z.array(CitationSchema),
  source: z.enum(["mic", "meeting", "manual", "voice_command"]),
  confidence: z.number().min(0).max(1),
  createdAt: z.string(),
});

export type Flashcard = z.infer<typeof FlashcardSchema>;

export const TranscriptEventSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  isFinal: z.boolean(),
  source: z.enum(["presenter", "meeting", "simulated"]),
  timestamp: z.string(),
});

export type TranscriptEvent = z.infer<typeof TranscriptEventSchema>;

export const PageObservationSchema = z.object({
  url: z.string(),
  title: z.string(),
  visibleInputs: z
    .array(
      z.object({
        label: z.string(),
        value: z.string(),
        dataUi: z.string().optional(),
        placeholder: z.string().optional(),
      })
    )
    .default([]),
  visibleButtons: z
    .array(
      z.object({
        text: z.string(),
        dataUi: z.string().optional(),
      })
    )
    .default([]),
  headings: z.array(z.string()).default([]),
  timestamp: z.string(),
});

export type PageObservation = z.infer<typeof PageObservationSchema>;

export const RunStatusSchema = z.enum([
  "ready",
  "armed",
  "executing",
  "held",
  "manual",
  "ended",
]);

export type RunStatus = z.infer<typeof RunStatusSchema>;

export function outcomeSteps(beat: Beat | null): ActionStep[] {
  return (beat?.checks ?? []).map(check => ({op:"assert", check}));
}

/** Interpolate {{param}} tokens inside an ActionStep using provided args and defaults. */
export function resolveFunctionSteps(
  fn: UIFunction,
  args: Record<string, string | number | boolean> = {}
): ActionStep[] {
  const merged: Record<string, string> = {};
  for (const param of fn.parameters) {
    if (args[param.name] !== undefined) {
      merged[param.name] = String(args[param.name]);
    } else if (param.defaultValue !== undefined) {
      merged[param.name] = String(param.defaultValue);
    }
  }
  for (const [key, val] of Object.entries(args)) {
    merged[key] = String(val);
  }

  const interpolate = (input?: string): string | undefined => {
    if (input === undefined) return undefined;
    return input.replace(/\{\{(\w+)\}\}/g, (_, k: string) =>
      merged[k] !== undefined ? merged[k] : `{{${k}}}`
    );
  };

  return fn.steps.map((step) => ({
    ...step,
    value: interpolate(step.value),
    label: interpolate(step.label),
    url: interpolate(step.url),
    target: step.target?.map((loc) => {
      if (loc.kind === "text") return { ...loc, text: interpolate(loc.text) ?? loc.text };
      if (loc.kind === "role" && loc.name) {
        return { ...loc, name: interpolate(loc.name) };
      }
      if (loc.kind === "dataUi") return { ...loc, value: interpolate(loc.value) ?? loc.value };
      if (loc.kind === "css") return { ...loc, selector: interpolate(loc.selector) ?? loc.selector };
      return loc;
    }),
  }));
}
