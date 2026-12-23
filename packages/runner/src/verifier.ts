import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type { Browser, BrowserContext } from "playwright";
import {
  outcomeSteps,
  resolveFunctionSteps,
  type ActionReceipt,
  type Beat,
  type DemoPack,
} from "@demo-twin/core";
import { executeStepsOnPage, launchChromium } from "./playwright-executor.js";

export interface VerifyDemoPackOptions {
  /** Target web application URL to verify against. */
  url: string;
  /** Run Chromium headless (default: true). */
  headless?: boolean;
  /** If provided, Playwright records a video into this directory. */
  recordVideoDir?: string;
  /** Optional Playwright slowMo delay in ms for visual rehearsal or recording. */
  slowMoMs?: number;
  /** Per-step locator/action timeout in ms (default: 5000). */
  stepTimeoutMs?: number;
  /** Browser viewport dimensions (default: 1280x720 when recording video, else 1440x900). */
  viewport?: { width: number; height: number };
  /** Optional pause in ms between beats (default: 0). */
  beatPauseMs?: number;
  /** Stop immediately on the first failed beat instead of continuing (default: true). */
  stopOnFailure?: boolean;
}

export interface TimelineCueMarker {
  beatId: string;
  index: number;
  scene: string;
  title: string;
  startOffsetMs: number;
  endOffsetMs: number;
  durationMs: number;
  narrationText: string;
  triggerPhrases: string[];
  speakerNotes?: string;
  highlightLabel?: string;
  expectedOutcome?: string;
  status: "passed" | "failed";
  functionIds: string[];
  matchedLocators: string[];
}

export interface RemotionCaptionCue {
  id: string;
  beatId: string;
  scene: string;
  title: string;
  text: string;
  highlightLabel?: string;
  fromFrame: number;
  durationInFrames: number;
  startOffsetMs: number;
  endOffsetMs: number;
}

export interface RemotionPropsExport {
  fps: number;
  width: number;
  height: number;
  durationInFrames: number;
  title: string;
  demoId: string;
  videoSrc?: string;
  cues: RemotionCaptionCue[];
}

export interface ElevenLabsSegment {
  id: string;
  beatId: string;
  scene: string;
  text: string;
  startOffsetMs: number;
  endOffsetMs: number;
  targetDurationMs: number;
  voiceSettingsHint: {
    stability: number;
    similarityBoost: number;
    style: number;
  };
}

export interface VideoTimelineExport {
  schemaVersion: 1;
  packId: string;
  demoId: string;
  title: string;
  targetUrl: string;
  generatedAt: string;
  totalDurationMs: number;
  videoPath?: string;
  markers: TimelineCueMarker[];
  remotionProps: RemotionPropsExport;
  elevenLabsSegments: ElevenLabsSegment[];
}

export interface BeatVerificationResult {
  beatId: string;
  index: number;
  scene: string;
  title: string;
  evidence: "verified" | "performed" | "manual" | "failed";
  passed: boolean;
  startOffsetMs: number;
  endOffsetMs: number;
  durationMs: number;
  receipts: ActionReceipt[];
  error?: string;
}

export interface VerificationReport {
  packId: string;
  demoId: string;
  title: string;
  url: string;
  passed: boolean;
  totalBeats: number;
  passedBeats: number;
  failedBeats: number;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  videoPath?: string;
  beats: BeatVerificationResult[];
  receipts: ActionReceipt[];
  timeline: VideoTimelineExport;
}

function buildNarrationText(beat: Beat): string {
  const notes = beat.speakerNotes?.trim();
  if (notes && notes.length > 0) return notes;
  const firstPhrase = beat.triggerPhrases.find((p) => p.trim().length > 0)?.trim();
  if (firstPhrase) return firstPhrase;
  return beat.title;
}

/**
 * Launches Chromium via Playwright, executes every beat in `pack.script.beats` sequentially,
 * captures exact ActionReceipts and relative timing offsets, and exports a production-ready
 * VideoTimelineExport (markers, Remotion props, and ElevenLabs narration segments).
 */
export async function verifyDemoPack(
  pack: DemoPack,
  options: VerifyDemoPackOptions
): Promise<VerificationReport> {
  const headless = options.headless ?? true;
  const viewport =
    options.viewport ??
    (options.recordVideoDir ? { width: 1280, height: 720 } : { width: 1440, height: 900 });
  const stepTimeoutMs = options.stepTimeoutMs ?? 5000;
  const beatPauseMs = options.beatPauseMs ?? 0;

  if (options.recordVideoDir) {
    await mkdir(options.recordVideoDir, { recursive: true });
  }

  const target = new URL(options.url);
  const approved = pack.targetUrl ?? pack.script.targetUrl;
  if (
    !["http:", "https:"].includes(target.protocol) ||
    (approved && new URL(approved).origin !== target.origin)
  ) {
    throw Error("Rehearsal URL must match the approved HTTP(S) target origin");
  }
  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let videoPath: string | undefined;

  const receipts: ActionReceipt[] = [];
  const beatResults: BeatVerificationResult[] = [];
  const markers: TimelineCueMarker[] = [];

  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  let timelineOriginMs = startedAtMs;

  try {
    browser = await launchChromium({
      headless,
      slowMo: options.slowMoMs,
    });

    context = await browser.newContext({
      viewport,
      ...(options.recordVideoDir
        ? {
            recordVideo: {
              dir: options.recordVideoDir,
              size: viewport,
            },
          }
        : {}),
    });

    const page = await context.newPage();
    await page.goto(options.url, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });

    // Anchor timeline offsets to when the target page is ready and beat 1 starts
    timelineOriginMs = Date.now();

    const functionMap = new Map(pack.functions.map((fn) => [fn.id, fn]));

    for (let i = 0; i < pack.script.beats.length; i++) {
      const beat = pack.script.beats[i];
      const beatStartOffsetMs = Math.max(0, Date.now() - timelineOriginMs);
      const beatReceipts: ActionReceipt[] = [];
      const matchedLocators: string[] = [];
      let beatPassed = true;
      let beatError: string | undefined;
      let draft: { dataUi: string; value: string } | "unbound" | null = null;
      let inferredHighlightLabel: string | undefined = beat.highlightLabel;

      for (const [idx, call] of beat.functionCalls.entries()) {
        const fn = functionMap.get(call.functionId);
        if (!fn) {
          const nowIso = new Date().toISOString();
          const missingError = `Function "${call.functionId}" not found in demo pack "${pack.packId}"`;
          const failedReceipt: ActionReceipt = {
            receiptId: `rcpt_${randomUUID().slice(0, 8)}`,
            occurrenceId: `verify_${beat.id}_${call.functionId}`,
            functionId: call.functionId,
            beatId: beat.id,
            status: "failed",
            startedAt: nowIso,
            finishedAt: nowIso,
            durationMs: 0,
            error: missingError,
          };
          receipts.push(failedReceipt);
          beatReceipts.push(failedReceipt);
          beatPassed = false;
          beatError = missingError;
          break;
        }

        const resolvedSteps = resolveFunctionSteps(fn, call.args);
        if (
          !resolvedSteps.length ||
          resolvedSteps.some((s) => [s.value, s.url].some((v) => v?.includes("{{")))
        ) {
          beatPassed = false;
          beatError = "Missing steps or unresolved parameters";
          break;
        }
        if (draft && resolvedSteps.some((step) => step.op === "click" || step.op === "pressKey")) {
          if (draft === "unbound" || beatReceipts.at(-1)?.readbackValue !== draft.value) {
            beatPassed = false;
            beatError = "Check the draft before submitting";
            break;
          }
          resolvedSteps.unshift({ op: "assert", check: { ...draft, timeoutMs: 100 } });
        }
        const fill = resolvedSteps.find((s) => s.op === "fill");
        const field = fill?.target?.find((loc) => loc.kind === "dataUi");
        draft =
          field && fill?.value !== undefined
            ? { dataUi: field.value, value: fill.value }
            : fill
              ? "unbound"
              : null;
        if (idx === beat.functionCalls.length - 1) resolvedSteps.push(...outcomeSteps(beat));
        if (new URL(page.url()).origin !== new URL(options.url).origin) {
          beatPassed = false;
          beatError = "Target left the approved origin";
          break;
        }
        if (!inferredHighlightLabel) {
          const hlStep = resolvedSteps.find((s) => s.op === "highlight" && s.label);
          if (hlStep?.label) {
            inferredHighlightLabel = hlStep.label;
          }
        }

        const receipt = await executeStepsOnPage(page, resolvedSteps, {
          occurrenceId: `verify_${beat.id}_${fn.id}_${randomUUID().slice(0, 6)}`,
          functionId: fn.id,
          beatId: beat.id,
          stepTimeoutMs,
        });

        receipts.push(receipt);
        beatReceipts.push(receipt);

        if (receipt.matchedLocator) {
          matchedLocators.push(receipt.matchedLocator);
        }

        const expectedChecks = resolvedSteps.filter((s) => s.op === "assert").length;
        if (
          receipt.status !== "verified" ||
          (expectedChecks > 0 && receipt.checked !== expectedChecks)
        ) {
          beatPassed = false;
          beatError = receipt.error ?? `Function "${fn.id}" exited with status "${receipt.status}"`;
          break;
        }
      }

      if (beatPauseMs > 0 && i < pack.script.beats.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, beatPauseMs));
      }

      const beatEndOffsetMs = Math.max(beatStartOffsetMs, Date.now() - timelineOriginMs);
      const beatDurationMs = Math.max(0, beatEndOffsetMs - beatStartOffsetMs);

      const evidence = !beatPassed
        ? "failed"
        : !beat.functionCalls.length
          ? "manual"
          : beat.checks?.length
            ? "verified"
            : "performed";
      if (evidence !== "verified") {
        beatPassed = false;
        beatError ??= evidence === "manual" ? "Manual narration" : "No machine-checkable outcome";
      }
      beatResults.push({
        evidence,
        beatId: beat.id,
        index: beat.index,
        scene: beat.scene,
        title: beat.title,
        passed: beatPassed,
        startOffsetMs: beatStartOffsetMs,
        endOffsetMs: beatEndOffsetMs,
        durationMs: beatDurationMs,
        receipts: beatReceipts,
        ...(beatError ? { error: beatError } : {}),
      });

      markers.push({
        beatId: beat.id,
        index: beat.index,
        scene: beat.scene,
        title: beat.title,
        startOffsetMs: beatStartOffsetMs,
        endOffsetMs: beatEndOffsetMs,
        durationMs: beatDurationMs,
        narrationText: buildNarrationText(beat),
        triggerPhrases: [...beat.triggerPhrases],
        ...(beat.speakerNotes ? { speakerNotes: beat.speakerNotes } : {}),
        ...(inferredHighlightLabel ? { highlightLabel: inferredHighlightLabel } : {}),
        ...(beat.expectedOutcome ? { expectedOutcome: beat.expectedOutcome } : {}),
        status: beatPassed ? "passed" : "failed",
        functionIds: beat.functionCalls.map((c) => c.functionId),
        matchedLocators,
      });

      if (evidence === "failed" && options.stopOnFailure !== false) {
        break;
      }
    }

    const video = page.video();
    await context.close();
    context = null;

    if (video) {
      videoPath = await video.path().catch(() => undefined);
    }
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
    if (browser) {
      await browser.close().catch(() => {});
    }
  }

  const finishedAtMs = Date.now();
  const finishedAt = new Date(finishedAtMs).toISOString();
  const totalDurationMs = Math.max(
    markers.length > 0 ? markers[markers.length - 1].endOffsetMs : 0,
    finishedAtMs - timelineOriginMs
  );

  const totalBeats = pack.script.beats.length;
  const passedBeats = beatResults.filter((b) => b.passed).length;
  const failedBeats = totalBeats - passedBeats;
  const passed = totalBeats > 0 && failedBeats === 0;

  const fps = 30;
  const remotionCues: RemotionCaptionCue[] = markers.map((m, idx) => {
    const fromFrame = Math.round((m.startOffsetMs / 1000) * fps);
    const endFrame = Math.round((m.endOffsetMs / 1000) * fps);
    return {
      id: `cue_${idx + 1}_${m.beatId}`,
      beatId: m.beatId,
      scene: m.scene,
      title: m.title,
      text: m.narrationText,
      ...(m.highlightLabel ? { highlightLabel: m.highlightLabel } : {}),
      fromFrame,
      durationInFrames: Math.max(1, endFrame - fromFrame),
      startOffsetMs: m.startOffsetMs,
      endOffsetMs: m.endOffsetMs,
    };
  });

  const elevenLabsSegments: ElevenLabsSegment[] = markers
    .filter((m) => m.narrationText.trim().length > 0)
    .map((m, idx) => {
      const beat = pack.script.beats.find((b) => b.id === m.beatId);
      const estimatedMs = beat?.estimatedDurationSec ? Math.round(beat.estimatedDurationSec * 1000) : 0;
      return {
        id: `seg_${idx + 1}_${m.beatId}`,
        beatId: m.beatId,
        scene: m.scene,
        text: m.narrationText,
        startOffsetMs: m.startOffsetMs,
        endOffsetMs: m.endOffsetMs,
        targetDurationMs: Math.max(m.durationMs, estimatedMs, 1500),
        voiceSettingsHint: {
          stability: 0.55,
          similarityBoost: 0.78,
          style: 0.2,
        },
      };
    });

  const timeline: VideoTimelineExport = {
    schemaVersion: 1,
    packId: pack.packId,
    demoId: pack.script.demoId,
    title: pack.script.title,
    targetUrl: options.url,
    generatedAt: finishedAt,
    totalDurationMs,
    ...(videoPath ? { videoPath } : {}),
    markers,
    remotionProps: {
      fps,
      width: viewport.width,
      height: viewport.height,
      durationInFrames: Math.max(1, Math.ceil((totalDurationMs / 1000) * fps)),
      title: pack.script.title,
      demoId: pack.script.demoId,
      ...(videoPath ? { videoSrc: videoPath } : {}),
      cues: remotionCues,
    },
    elevenLabsSegments,
  };

  return {
    packId: pack.packId,
    demoId: pack.script.demoId,
    title: pack.script.title,
    url: options.url,
    passed,
    totalBeats,
    passedBeats,
    failedBeats,
    startedAt,
    finishedAt,
    durationMs: Math.max(0, finishedAtMs - startedAtMs),
    ...(videoPath ? { videoPath } : {}),
    beats: beatResults,
    receipts,
    timeline,
  };
}
