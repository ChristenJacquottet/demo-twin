import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import {
  KnowledgeRetriever,
  type ActionOp,
  type Beat,
  type DemoPack,
  type LocatorStrategy,
  type UIFunction,
} from "@demo-twin/core";
import { analyzeRepo, loadDemoPack, writeDemoPack } from "@demo-twin/analyzer";
import {
  verifyDemoPack,
  type ElevenLabsSegment,
  type RemotionPropsExport,
  type TimelineCueMarker,
  type VerificationReport,
  type VideoTimelineExport,
} from "@demo-twin/runner";

/* -------------------------------------------------------------------------- */
/* Zod Input Shapes (shared with MCP tool registration)                       */
/* -------------------------------------------------------------------------- */

export const AnalyzeRepoInputShape = {
  repoPath: z
    .string()
    .min(1)
    .describe("Absolute or relative path to the local repository to analyze."),
  targetUrl: z
    .string()
    .optional()
    .describe("Optional target web application URL (e.g. http://localhost:5173 or a deployed Vercel URL)."),
  outDir: z
    .string()
    .optional()
    .describe("Optional output directory for the Demo Pack (defaults to <repoPath>/.demo-twin)."),
  scriptPath: z
    .string()
    .optional()
    .describe("Optional path to a Markdown demo script to parse into beats."),
  offline: z
    .boolean()
    .optional()
    .describe("When true, skip optional LLM enrichment and run purely deterministically offline."),
};

export const InspectPackInputShape = {
  packDir: z
    .string()
    .min(1)
    .describe("Path to a .demo-twin directory or a pack.json file."),
};

export const QueryRepoQAInputShape = {
  packDir: z
    .string()
    .min(1)
    .describe("Path to a .demo-twin directory or a pack.json file."),
  question: z
    .string()
    .min(1)
    .describe("Technical, product, or architecture question to answer from the repository knowledge index."),
};

export const VerifyDemoPackInputShape = {
  packDir: z
    .string()
    .min(1)
    .describe("Path to a .demo-twin directory or a pack.json file."),
  url: z
    .string()
    .min(1)
    .describe("Live target application URL to verify every beat and locator against."),
  headless: z
    .boolean()
    .optional()
    .describe("Run Playwright Chromium headless (default: true)."),
  exportTimelinePath: z
    .string()
    .optional()
    .describe("Optional file path where the VideoTimelineExport JSON will be written."),
};

export const ExportVideoTimelineInputShape = {
  packDir: z
    .string()
    .min(1)
    .describe("Path to a .demo-twin directory or a pack.json file."),
  url: z
    .string()
    .min(1)
    .describe("Live target application URL to rehearse and capture beat timings against."),
  outPath: z
    .string()
    .min(1)
    .describe("Output file path for the production video timeline JSON."),
  headless: z
    .boolean()
    .optional()
    .describe("Run Playwright Chromium headless (default: true)."),
};

/* -------------------------------------------------------------------------- */
/* Input & Output Types                                                       */
/* -------------------------------------------------------------------------- */

export interface AnalyzeRepoToolInput {
  repoPath: string;
  targetUrl?: string;
  outDir?: string;
  scriptPath?: string;
  offline?: boolean;
}

export interface AnalyzeRepoToolResult {
  packId: string;
  name: string;
  repoPath: string;
  targetUrl?: string;
  generatedAt: string;
  outDir: string;
  files: {
    packPath: string;
    functionsPath: string;
    scriptPath: string;
    knowledgePath: string;
  };
  scriptTitle: string;
  functionCount: number;
  beatCount: number;
  knowledgeChunkCount: number;
  functionsByPrefix: {
    fill: number;
    select: number;
    click: number;
    highlight: number;
    navigate: number;
    other: number;
  };
  sampleFunctionIds: string[];
}

export interface InspectPackToolInput {
  packDir: string;
}

export interface InspectedFunctionSummary {
  id: string;
  name: string;
  description: string;
  category?: string;
  pageHint?: string;
  sourceFile?: string;
  parameters: UIFunction["parameters"];
  stepOps: ActionOp[];
  primaryTarget?: string;
}

export interface InspectedBeatSummary {
  id: string;
  index: number;
  scene: string;
  title: string;
  triggerMode: Beat["triggerMode"];
  triggerPhrases: string[];
  functionCalls: Beat["functionCalls"];
  highlightLabel?: string;
  speakerNotes?: string;
  expectedOutcome?: string;
  estimatedDurationSec?: number;
}

export interface InspectPackToolResult {
  packId: string;
  name: string;
  packDir: string;
  repoPath?: string;
  targetUrl?: string;
  generatedAt: string;
  summary: {
    functionCount: number;
    beatCount: number;
    knowledgeChunkCount: number;
    functionsByOp: Record<string, number>;
    knowledgeBySourceType: {
      doc: number;
      code: number;
      script: number;
      config: number;
    };
  };
  functions: InspectedFunctionSummary[];
  script: {
    demoId: string;
    title: string;
    targetUrl?: string;
    beatCount: number;
    beats: InspectedBeatSummary[];
  };
  knowledge: {
    demoId: string;
    generatedAt: string;
    totalChunks: number;
    bySourceType: {
      doc: number;
      code: number;
      script: number;
      config: number;
    };
    files: Array<{
      filePath: string;
      chunkCount: number;
      sourceTypes: string[];
    }>;
  };
}

export interface QueryRepoQAToolInput {
  packDir: string;
  question: string;
}

export interface RepoQACitation {
  /** Compact citation string formatted as `filePath:lineStart-lineEnd`. */
  ref: string;
  filePath: string;
  lineStart: number;
  lineEnd: number;
  heading: string;
  snippet: string;
}

export interface QueryRepoQAToolResult {
  found: boolean;
  question: string;
  flashcardId?: string;
  answerBullets: string[];
  spokenSummary: string;
  confidence: number;
  citations: RepoQACitation[];
  citationRefs: string[];
  createdAt?: string;
}

export interface VerifyDemoPackToolInput {
  packDir: string;
  url: string;
  headless?: boolean;
  exportTimelinePath?: string;
}

export interface TimelineSummary {
  totalDurationMs: number;
  markerCount: number;
  remotionFrames: number;
  fps: number;
  elevenLabsSegmentCount: number;
}

export interface VerifyDemoPackToolResult extends VerificationReport {
  packDir: string;
  exportedTimelinePath?: string;
  timelineSummary: TimelineSummary;
}

export interface ExportVideoTimelineToolInput {
  packDir: string;
  url: string;
  outPath: string;
  headless?: boolean;
}

export interface ScreenStudioMarker {
  index: number;
  beatId: string;
  scene: string;
  title: string;
  startOffsetMs: number;
  endOffsetMs: number;
  durationMs: number;
  startTimestamp: string;
  endTimestamp: string;
  narrationText: string;
  highlightLabel?: string;
  status: "passed" | "failed";
  functionIds: string[];
  matchedLocators: string[];
  zoomHint: boolean;
}

export interface ProductionVideoTimeline extends VideoTimelineExport {
  verification: {
    passed: boolean;
    totalBeats: number;
    passedBeats: number;
    failedBeats: number;
    durationMs: number;
  };
  screenStudioMarkers: ScreenStudioMarker[];
}

export interface ExportVideoTimelineToolResult {
  outPath: string;
  packId: string;
  demoId: string;
  title: string;
  url: string;
  passed: boolean;
  totalBeats: number;
  passedBeats: number;
  failedBeats: number;
  totalDurationMs: number;
  markers: TimelineCueMarker[];
  screenStudioMarkers: ScreenStudioMarker[];
  remotionProps: RemotionPropsExport;
  elevenLabsSegments: ElevenLabsSegment[];
  timeline: ProductionVideoTimeline;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function describePrimaryLocator(locator: LocatorStrategy | undefined): string | undefined {
  if (!locator) return undefined;
  switch (locator.kind) {
    case "dataUi":
      return locator.within
        ? `[data-ui="${locator.within}"] [data-ui="${locator.value}"]`
        : `[data-ui="${locator.value}"]`;
    case "testId":
      return `[data-testid="${locator.value}"]`;
    case "role":
      return locator.name ? `role=${locator.role}[name="${locator.name}"]` : `role=${locator.role}`;
    case "label":
      return `label="${locator.text}"`;
    case "placeholder":
      return `placeholder="${locator.text}"`;
    case "text":
      return `text="${locator.text}"`;
    case "css":
      return locator.selector;
  }
}

function summarizeFunctionsByPrefix(functions: UIFunction[]) {
  let fill = 0;
  let select = 0;
  let click = 0;
  let highlight = 0;
  let navigate = 0;
  let other = 0;

  for (const fn of functions) {
    if (fn.id.startsWith("fill_")) fill += 1;
    else if (fn.id.startsWith("select_")) select += 1;
    else if (fn.id.startsWith("click_")) click += 1;
    else if (fn.id.startsWith("highlight_")) highlight += 1;
    else if (fn.id.startsWith("navigate_")) navigate += 1;
    else other += 1;
  }

  return { fill, select, click, highlight, navigate, other };
}

function summarizeTimeline(timeline: VideoTimelineExport): TimelineSummary {
  return {
    totalDurationMs: timeline.totalDurationMs,
    markerCount: timeline.markers.length,
    remotionFrames: timeline.remotionProps.durationInFrames,
    fps: timeline.remotionProps.fps,
    elevenLabsSegmentCount: timeline.elevenLabsSegments.length,
  };
}

function formatOffsetTimestamp(offsetMs: number): string {
  const clamped = Math.max(0, Math.round(offsetMs));
  const minutes = Math.floor(clamped / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

function writeJsonFile(filePath: string, data: unknown): string {
  const resolved = resolve(filePath);
  mkdirSync(dirname(resolved), { recursive: true });
  writeFileSync(resolved, JSON.stringify(data, null, 2) + "\n", "utf8");
  return resolved;
}

function countKnowledgeBySourceType(pack: DemoPack) {
  const counts = { doc: 0, code: 0, script: 0, config: 0 };
  for (const chunk of pack.knowledge.chunks) {
    counts[chunk.sourceType] += 1;
  }
  return counts;
}

/* -------------------------------------------------------------------------- */
/* Tool Handlers                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Analyze a local repository and write a validated `.demo-twin` Demo Pack
 * (`functions.json`, `script.json`, `knowledge.json`, `pack.json`).
 */
export async function handleAnalyzeRepo(
  input: AnalyzeRepoToolInput
): Promise<AnalyzeRepoToolResult> {
  const absRepoPath = resolve(input.repoPath);
  const pack = await analyzeRepo({
    repoPath: absRepoPath,
    targetUrl: input.targetUrl,
    scriptPath: input.scriptPath,
    offline: input.offline,
  });

  const written = writeDemoPack(pack, input.outDir);

  return {
    packId: pack.packId,
    name: pack.name,
    repoPath: pack.repoPath ?? absRepoPath,
    ...(pack.targetUrl ? { targetUrl: pack.targetUrl } : {}),
    generatedAt: pack.generatedAt,
    outDir: written.outDir,
    files: {
      packPath: written.packPath,
      functionsPath: written.functionsPath,
      scriptPath: written.scriptPath,
      knowledgePath: written.knowledgePath,
    },
    scriptTitle: pack.script.title,
    functionCount: pack.functions.length,
    beatCount: pack.script.beats.length,
    knowledgeChunkCount: pack.knowledge.chunks.length,
    functionsByPrefix: summarizeFunctionsByPrefix(pack.functions),
    sampleFunctionIds: pack.functions.slice(0, 15).map((fn) => fn.id),
  };
}

/**
 * Load an existing `.demo-twin` Demo Pack and return a structured overview of
 * all discovered UI functions, demo script beats, and knowledge index stats.
 */
export function handleInspectPack(
  input: InspectPackToolInput
): InspectPackToolResult {
  const resolvedPackDir = resolve(input.packDir);
  const pack = loadDemoPack(resolvedPackDir);

  const functionsByOp: Record<string, number> = {};
  const functions: InspectedFunctionSummary[] = pack.functions.map((fn) => {
    const primaryOp = fn.steps[0]?.op ?? "unknown";
    functionsByOp[primaryOp] = (functionsByOp[primaryOp] ?? 0) + 1;

    const primaryTarget =
      describePrimaryLocator(fn.steps[0]?.target?.[0]) ??
      fn.steps[0]?.url ??
      fn.steps[0]?.op;

    return {
      id: fn.id,
      name: fn.name,
      description: fn.description,
      ...(fn.category ? { category: fn.category } : {}),
      ...(fn.pageHint ? { pageHint: fn.pageHint } : {}),
      ...(fn.sourceFile ? { sourceFile: fn.sourceFile } : {}),
      parameters: fn.parameters,
      stepOps: fn.steps.map((s) => s.op),
      ...(primaryTarget ? { primaryTarget } : {}),
    };
  });

  const beats: InspectedBeatSummary[] = pack.script.beats.map((beat) => ({
    id: beat.id,
    index: beat.index,
    scene: beat.scene,
    title: beat.title,
    triggerMode: beat.triggerMode,
    triggerPhrases: beat.triggerPhrases,
    functionCalls: beat.functionCalls,
    ...(beat.highlightLabel ? { highlightLabel: beat.highlightLabel } : {}),
    ...(beat.speakerNotes ? { speakerNotes: beat.speakerNotes } : {}),
    ...(beat.expectedOutcome ? { expectedOutcome: beat.expectedOutcome } : {}),
    ...(beat.estimatedDurationSec !== undefined
      ? { estimatedDurationSec: beat.estimatedDurationSec }
      : {}),
  }));

  const bySourceType = countKnowledgeBySourceType(pack);
  const fileMap = new Map<string, { chunkCount: number; sourceTypes: Set<string> }>();
  for (const chunk of pack.knowledge.chunks) {
    const existing = fileMap.get(chunk.filePath);
    if (existing) {
      existing.chunkCount += 1;
      existing.sourceTypes.add(chunk.sourceType);
    } else {
      fileMap.set(chunk.filePath, {
        chunkCount: 1,
        sourceTypes: new Set([chunk.sourceType]),
      });
    }
  }

  const knowledgeFiles = Array.from(fileMap.entries())
    .map(([filePath, info]) => ({
      filePath,
      chunkCount: info.chunkCount,
      sourceTypes: Array.from(info.sourceTypes).sort(),
    }))
    .sort((a, b) => b.chunkCount - a.chunkCount || a.filePath.localeCompare(b.filePath));

  return {
    packId: pack.packId,
    name: pack.name,
    packDir: resolvedPackDir,
    ...(pack.repoPath ? { repoPath: pack.repoPath } : {}),
    ...(pack.targetUrl ? { targetUrl: pack.targetUrl } : {}),
    generatedAt: pack.generatedAt,
    summary: {
      functionCount: pack.functions.length,
      beatCount: pack.script.beats.length,
      knowledgeChunkCount: pack.knowledge.chunks.length,
      functionsByOp,
      knowledgeBySourceType: bySourceType,
    },
    functions,
    script: {
      demoId: pack.script.demoId,
      title: pack.script.title,
      ...(pack.script.targetUrl ? { targetUrl: pack.script.targetUrl } : {}),
      beatCount: beats.length,
      beats,
    },
    knowledge: {
      demoId: pack.knowledge.demoId,
      generatedAt: pack.knowledge.generatedAt,
      totalChunks: pack.knowledge.chunks.length,
      bySourceType,
      files: knowledgeFiles,
    },
  };
}

/**
 * Query a Demo Pack's KnowledgeIndex deterministically offline and return
 * answer bullets, spoken summary, confidence, and `filePath:lineStart-lineEnd` citations.
 */
export function handleQueryRepoQA(
  input: QueryRepoQAToolInput
): QueryRepoQAToolResult {
  const pack = loadDemoPack(input.packDir);
  const retriever = new KnowledgeRetriever(pack.knowledge);
  const card = retriever.buildOfflineFlashcard(input.question, "manual");

  if (!card) {
    return {
      found: false,
      question: input.question,
      answerBullets: [],
      spokenSummary: "No grounded answer found in the Demo Pack knowledge index.",
      confidence: 0,
      citations: [],
      citationRefs: [],
    };
  }

  const citations: RepoQACitation[] = card.citations.map((cite) => ({
    ref: `${cite.filePath}:${cite.lineStart}-${cite.lineEnd}`,
    filePath: cite.filePath,
    lineStart: cite.lineStart,
    lineEnd: cite.lineEnd,
    heading: cite.heading,
    snippet: cite.snippet,
  }));

  return {
    found: true,
    question: card.question,
    flashcardId: card.id,
    answerBullets: card.answerBullets,
    spokenSummary: card.spokenSummary,
    confidence: card.confidence,
    citations,
    citationRefs: citations.map((c) => c.ref),
    createdAt: card.createdAt,
  };
}

/**
 * Rehearse and verify every beat and selector in a Demo Pack against a live URL
 * using Playwright (`@demo-twin/runner`), optionally exporting the timed timeline JSON.
 */
export async function handleVerifyDemoPack(
  input: VerifyDemoPackToolInput
): Promise<VerifyDemoPackToolResult> {
  const resolvedPackDir = resolve(input.packDir);
  const pack = loadDemoPack(resolvedPackDir);

  const report = await verifyDemoPack(pack, {
    url: input.url,
    headless: input.headless ?? true,
  });

  let exportedTimelinePath: string | undefined;
  if (input.exportTimelinePath) {
    exportedTimelinePath = writeJsonFile(input.exportTimelinePath, productionTimelineFor(report));
  }

  return {
    ...report,
    packDir: resolvedPackDir,
    ...(exportedTimelinePath ? { exportedTimelinePath } : {}),
    timelineSummary: summarizeTimeline(report.timeline),
  };
}

/**
 * Verify a Demo Pack against a live URL and write a clean Screen Studio / Remotion /
 * ElevenLabs production timeline JSON to `outPath`.
 */
export async function handleExportVideoTimeline(
  input: ExportVideoTimelineToolInput
): Promise<ExportVideoTimelineToolResult> {
  const pack = loadDemoPack(input.packDir);

  const report = await verifyDemoPack(pack, {
    url: input.url,
    headless: input.headless ?? true,
  });

  const productionTimeline=productionTimelineFor(report);
  const {screenStudioMarkers}=productionTimeline;
  const resolvedOutPath = writeJsonFile(input.outPath, productionTimeline);

  return {
    outPath: resolvedOutPath,
    packId: report.packId,
    demoId: report.demoId,
    title: report.title,
    url: report.url,
    passed: report.passed,
    totalBeats: report.totalBeats,
    passedBeats: report.passedBeats,
    failedBeats: report.failedBeats,
    totalDurationMs: report.timeline.totalDurationMs,
    markers: report.timeline.markers,
    screenStudioMarkers,
    remotionProps: report.timeline.remotionProps,
    elevenLabsSegments: report.timeline.elevenLabsSegments,
    timeline: productionTimeline,
  };
}

// Allow verification and timeline export to consume the very same rehearsal.
function productionTimelineFor(report:VerificationReport):ProductionVideoTimeline {
  const screenStudioMarkers: ScreenStudioMarker[] = report.timeline.markers.map(
    (marker) => ({
      index: marker.index,
      beatId: marker.beatId,
      scene: marker.scene,
      title: marker.title,
      startOffsetMs: marker.startOffsetMs,
      endOffsetMs: marker.endOffsetMs,
      durationMs: marker.durationMs,
      startTimestamp: formatOffsetTimestamp(marker.startOffsetMs),
      endTimestamp: formatOffsetTimestamp(marker.endOffsetMs),
      narrationText: marker.narrationText,
      ...(marker.highlightLabel ? { highlightLabel: marker.highlightLabel } : {}),
      status: marker.status,
      functionIds: marker.functionIds,
      matchedLocators: marker.matchedLocators,
      zoomHint: Boolean(marker.highlightLabel) || marker.matchedLocators.length > 0,
    })
  );

  const productionTimeline: ProductionVideoTimeline = {
    ...report.timeline,
    verification: {
      passed: report.passed,
      totalBeats: report.totalBeats,
      passedBeats: report.passedBeats,
      failedBeats: report.failedBeats,
      durationMs: report.durationMs,
    },
    screenStudioMarkers,
  };

  return productionTimeline;
}
