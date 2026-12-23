import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import {
  ActionReceiptSchema,
  DemoPackSchema,
  DemoStateMachine,
  PageObservationSchema,
  TranscriptEventSchema,
  loadLocalEnv,
  type ActionReceipt,
  type CompanionToHubMessage,
  type DemoPack,
  type DriverInfo,
  type DriverToHubMessage,
  type Flashcard,
  type HubStateSnapshot,
  type HubToCompanionMessage,
  type HubToDriverMessage,
  type PageObservation,
  type SpokenReplyEvent,
  type StateMachineEffect,
} from "@demo-twin/core";
import { analyzeRepo, loadDemoPack } from "@demo-twin/analyzer";
import { SpendGuard, loopback } from "@demo-twin/core";
import { suggestCards } from "./card-suggestions.js";
import { QAEngine } from "./qa-engine.js";

export interface HubServerOptions {
  port?: number;
  host?: string;
  pack?: DemoPack;
  packDir?: string;
  repoPath?: string;
  targetUrl?: string;
  companionDistDir?: string;
  offline?: boolean;
  /** Local integration-test transport only. Never supply a cloud credential here. */
  localVoiceSession?: (
    role: "presenter" | "meeting"
  ) => Promise<{ mode: string; client_secret: { value: string } }>;
  onLog?: (level: "info" | "warn" | "error", message: string) => void;
}

export interface HealthResponse {
  ok: true;
  runId: string;
  status: HubStateSnapshot["status"];
  realtimeMode: "openai" | "mock";
  localSttConfigured: boolean;
  driverConnected: boolean;
  packLoaded: boolean;
}

export interface DemoTwinHub {
  readonly url: string;
  readonly wsUrl: string;
  readonly host: string;
  readonly port: number;
  readonly companionDistDir: string | null;
  readonly stateMachine: DemoStateMachine;
  readonly qaEngine: QAEngine;
  getState: () => HubStateSnapshot;
  loadPack: (pack: DemoPack) => void;
  requestObserve: () => boolean;
  pingDriver: () => boolean;
  close: () => Promise<void>;
}

interface DriverConnection {
  ws: WebSocket;
  info: DriverInfo;
  lastPongAt: string | null;
}

const DEFAULT_PORT = 4777;
const DEFAULT_HOST = "127.0.0.1";
const MAX_JSON_BODY_BYTES = 5 * 1024 * 1024;
const MAX_AUDIO_BODY_BYTES = 25 * 1024 * 1024;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
};

const VALID_FLASHCARD_SOURCES = new Set<Flashcard["source"]>([
  "mic",
  "meeting",
  "manual",
  "voice_command",
]);

function parsePort(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value.trim());
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) return undefined;
  return parsed;
}

function parseDriverKind(raw: string | null): DriverInfo["kind"] {
  if (raw === "extension" || raw === "playwright" || raw === "mock") {
    return raw;
  }
  return "mock";
}

function resolveCompanionDistDir(explicitDir?: string): string | null {
  if (explicitDir) {
    const abs = resolve(explicitDir);
    return existsSync(abs) ? abs : null;
  }

  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(moduleDir, "../../companion/dist"),
    resolve(process.cwd(), "packages/companion/dist"),
    resolve(process.cwd(), "../companion/dist"),
  ];

  for (const candidate of candidates) {
    if (existsSync(join(candidate, "index.html"))) {
      return candidate;
    }
  }
  return null;
}

function safeOrigin(url?: string) {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (["https:", "http:"].includes(parsed.protocol)) return parsed.origin;
  } catch {
    /* Unbound */
  }
  return undefined;
}

function trustedLocalRequest(req: IncomingMessage, allowExtension = false): boolean {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return false;
  if (!origin) return req.headers["sec-fetch-site"] !== "cross-site";
  if (allowExtension && /^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return true;
  return origin === "http://" + host || /^http:\/\/(localhost|127\.0\.0\.1):4778$/.test(origin);
}

function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  if (req.headers.origin && trustedLocalRequest(req)) {
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
}

function sendJson(req: IncomingMessage, res: ServerResponse, statusCode: number, body: unknown): void {
  applyCorsHeaders(req, res);
  const serialized = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(serialized),
    "Cache-Control": "no-store",
  });
  res.end(serialized);
}

function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      rejectPromise(err);
    };

    req.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        req.resume();
        fail(new Error(`Request body exceeded ${maxBytes} bytes`));
        return;
      }
      chunks.push(buf);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolvePromise(Buffer.concat(chunks));
    });

    req.on("error", (err) => {
      fail(err);
    });
  });
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req, MAX_JSON_BODY_BYTES);
  const text = raw.toString("utf8").trim();
  if (!text) return {};
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Request body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function rawDataToString(raw: RawData): string {
  if (typeof raw === "string") return raw;
  if (Buffer.isBuffer(raw)) return raw.toString("utf8");
  if (Array.isArray(raw)) return Buffer.concat(raw).toString("utf8");
  return Buffer.from(raw).toString("utf8");
}

function buildFallbackFlashcard(
  question: string,
  source: Flashcard["source"],
  packLoaded: boolean
): Flashcard {
  return {
    id: `fc_${randomUUID().slice(0, 8)}`,
    question,
    answerBullets: [
      packLoaded
        ? "No grounded documentation or code citation matched this question in the active Demo Pack."
        : "No Demo Pack is currently loaded in Demo Twin Hub.",
    ],
    spokenSummary: packLoaded
      ? "I couldn't find a verified citation for that in the loaded Demo Pack."
      : "No demo pack is loaded yet.",
    citations: [],
    source,
    confidence: 0,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Create and start the local Demo Twin HTTP + WebSocket Hub daemon.
 */
export async function createDemoTwinHub(options: HubServerOptions = {}): Promise<DemoTwinHub> {
  loadLocalEnv(process.cwd());
  if (options.repoPath) {
    loadLocalEnv(options.repoPath);
  }

  const offline = Boolean(options.offline);
  const host = options.host ?? DEFAULT_HOST;
  const requestedPort =
    options.port !== undefined ? options.port : (parsePort(process.env.DEMO_TWIN_PORT) ?? DEFAULT_PORT);

  const companionDistDir = resolveCompanionDistDir(options.companionDistDir);

  let initialPack: DemoPack | null = null;
  if (options.pack) {
    initialPack = DemoPackSchema.parse(options.pack);
  } else if (options.packDir) {
    initialPack = loadDemoPack(options.packDir);
  } else if (options.repoPath) {
    initialPack = await analyzeRepo({
      repoPath: options.repoPath,
      targetUrl: options.targetUrl,
      offline,
    });
  }

  if (initialPack && options.targetUrl && !initialPack.targetUrl) {
    initialPack = DemoPackSchema.parse({
      ...initialPack,
      targetUrl: options.targetUrl,
    });
  }

  const sm = new DemoStateMachine(initialPack);
  let dispatchedAt = 0;
  const guard = new SpendGuard(undefined, offline ? "0" : process.env.DEMO_TWIN_API_BUDGET_USD);
  const qaEngine = new QAEngine(initialPack?.knowledge ?? null, { offline, guard });

  const companions = new Set<WebSocket>();
  const drivers = new Set<DriverConnection>();
  let activeDriver: DriverConnection | null = null;
  let lastObservation: PageObservation | null = null;

  // A browser-issued Realtime credential can outlive a local estimate.
  // Only permit an injected, local test transport under the spending guard.
  const isRealtimeEnabled = () => Boolean(options.localVoiceSession);

  const getRealtimeMode = (): "openai" | "mock" => (isRealtimeEnabled() ? "openai" : "mock");

  const isLocalSttConfigured = () => {
    try {
      return loopback(process.env.LOCAL_STT_URL ?? "");
    } catch {
      return false;
    }
  };

  const buildStateSnapshot = (): HubStateSnapshot => ({
    runId: sm.runId,
    status: sm.status,
    generation: sm.generation,
    pack: sm.pack
      ? { ...sm.pack, repoPath: undefined, knowledge: { ...sm.pack.knowledge, chunks: [] } }
      : null,
    currentBeatIndex: sm.currentBeatIndex,
    armedBeat: sm.getArmedBeat(),
    completedBeatIds: [...sm.completedBeatIds],
    voiceMuted: sm.voiceMuted,
    realtimeMode: getRealtimeMode(),
    localSttConfigured: isLocalSttConfigured(),
    activeDriver: activeDriver ? { ...activeDriver.info } : null,
    lastObservation,
    holdReason: sm.holdReason,
    budget: guard.snapshot(),
    recentReceipts: [...sm.receipts],
    flashcards: [...sm.flashcards],
    recentTranscripts: [...sm.transcripts],
  });

  const buildHealth = (): HealthResponse => ({
    ok: true,
    runId: sm.runId,
    status: sm.status,
    realtimeMode: getRealtimeMode(),
    localSttConfigured: isLocalSttConfigured(),
    driverConnected: activeDriver !== null && activeDriver.ws.readyState === WebSocket.OPEN,
    packLoaded: sm.pack !== null,
  });

  const sendToSocket = (ws: WebSocket, msg: HubToCompanionMessage | HubToDriverMessage): boolean => {
    if (ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  };

  const broadcastToCompanions = (msg: HubToCompanionMessage): void => {
    const serialized = JSON.stringify(msg);
    for (const ws of companions) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(serialized);
        } catch {
          // ignore transient send errors on closing sockets
        }
      }
    }
  };

  const broadcastState = (): void => {
    broadcastToCompanions({
      type: "hub:state",
      state: buildStateSnapshot(),
    });
  };

  const broadcastLog = (level: "info" | "warn" | "error", message: string): void => {
    options.onLog?.(level, message);
    broadcastToCompanions({
      type: "hub:log",
      level,
      message,
      timestamp: new Date().toISOString(),
    });
  };

  const sendToActiveDriver = (msg: HubToDriverMessage): boolean => {
    if (!activeDriver || activeDriver.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    return sendToSocket(activeDriver.ws, msg);
  };

  const broadcastCancelToDrivers = (generation: number, reason: string): void => {
    const msg: HubToDriverMessage = {
      type: "driver:cancel",
      generation,
      reason,
    };
    for (const drv of drivers) {
      sendToSocket(drv.ws, msg);
    }
  };

  const emitSpokenReply = (
    text: string,
    reason: SpokenReplyEvent["reason"],
    shouldSpeak: boolean
  ): void => {
    const cleaned = text.trim();
    if (!cleaned) return;
    const reply: SpokenReplyEvent = {
      id: `rep_${randomUUID().slice(0, 8)}`,
      text: cleaned,
      reason,
      shouldSpeak,
      timestamp: new Date().toISOString(),
    };
    broadcastToCompanions({
      type: "hub:spoken_reply",
      reply,
    });
  };

  const generateAndBroadcastFlashcard = async (params: {
    question: string;
    source: Flashcard["source"];
    allowLlm?: boolean;
    fallbackIfEmpty: boolean;
    spokenReplyReason?: "hey_twin_qa" | "blanking_assist";
    speakAloud?: boolean;
  }): Promise<Flashcard | null> => {
    const requestGeneration = sm.generation;
    const generated = await qaEngine.answer(params.question, params.source, {
      allowLlm: params.source === "manual" && (params.allowLlm ?? !offline),
    });

    if (sm.generation !== requestGeneration) return null;
    const card =
      generated ??
      (params.fallbackIfEmpty
        ? buildFallbackFlashcard(params.question, params.source, sm.pack !== null)
        : null);

    if (!card) {
      return null;
    }

    sm.addFlashcard(card);
    broadcastToCompanions({
      type: "hub:flashcard",
      flashcard: card,
    });

    if (params.spokenReplyReason) {
      const speakText = card.spokenSummary.trim() || card.answerBullets.slice(0, 2).join(" ");
      emitSpokenReply(
        speakText,
        params.spokenReplyReason,
        Boolean(params.speakAloud) &&
          !sm.voiceMuted &&
          !["manual", "held", "ended"].includes(sm.status) &&
          params.source !== "meeting"
      );
    }

    broadcastState();
    return card;
  };

  const applyEffects = async (
    effects: StateMachineEffect[],
    options?: { broadcastStateEvenIfEmpty?: boolean }
  ): Promise<void> => {
    const asyncQaEffects: Array<Extract<StateMachineEffect, { type: "generate_flashcard" }>> = [];
    const followUpEffects: StateMachineEffect[] = [];

    for (const effect of effects) {
      switch (effect.type) {
        case "dispatch": {
          const target = sm.pack?.targetUrl ?? sm.pack?.script.targetUrl;
          const origin = target ? safeOrigin(target) : undefined;
          const allowed = !target || (!!origin && safeOrigin(activeDriver?.info.tabUrl) === origin);
          dispatchedAt = Date.now();
          const sent =
            allowed &&
            sendToActiveDriver({
              type: "driver:execute_function",
              origin,
              occurrenceId: effect.intent.occurrenceId,
              generation: effect.intent.generation,
              functionId: effect.intent.functionId,
              ...(effect.intent.beatId ? { beatId: effect.intent.beatId } : {}),
              steps: effect.intent.steps,
            });
          if (!sent) {
            const now = new Date().toISOString();
            const failedReceipt: ActionReceipt = {
              receiptId: `rcpt_${randomUUID().slice(0, 8)}`,
              occurrenceId: effect.intent.occurrenceId,
              functionId: effect.intent.functionId,
              ...(effect.intent.beatId ? { beatId: effect.intent.beatId } : {}),
              status: "failed",
              startedAt: now,
              finishedAt: now,
              durationMs: 0,
              error: !allowed
                ? "Attach a tab on the approved demo origin"
                : "No browser driver connected",
            };
            const nextEffects = sm.handleReceipt(failedReceipt);
            broadcastToCompanions({ type: "hub:receipt", receipt: failedReceipt });
            followUpEffects.push(...nextEffects);
          } else {
            const occurrence = effect.intent.occurrenceId;
            const deadline = effect.intent.steps.reduce(
              (ms, step) =>
                ms +
                (step.check?.timeoutMs ?? step.durationMs ?? 5000) +
                (step.value?.length ?? 0) * (step.typingDelayMs ?? 20),
              5000
            );
            setTimeout(() => {
              if (sm.inFlight?.occurrenceId === occurrence)
                void applyEffects(sm.hold("Driver timeout. Inspect the result before replay."));
            }, deadline).unref();
            broadcastLog("info", `Dispatched ${effect.intent.functionId} (${effect.intent.reason})`);
          }
          break;
        }
        case "cancel_driver": {
          broadcastCancelToDrivers(effect.generation, effect.reason);
          break;
        }
        case "clear_highlight": {
          sendToActiveDriver({ type: "driver:clear_highlight" });
          broadcastLog("info", "Cleared browser highlight");
          break;
        }
        case "spoken_ack": {
          emitSpokenReply(effect.text, effect.reason, !sm.voiceMuted);
          break;
        }
        case "log": {
          broadcastLog(effect.level, effect.message);
          break;
        }
        case "generate_flashcard": {
          asyncQaEffects.push(effect);
          break;
        }
      }
    }

    for (const followUp of followUpEffects) {
      if (followUp.type === "log") {
        broadcastLog(followUp.level, followUp.message);
      } else if (followUp.type === "cancel_driver") {
        broadcastCancelToDrivers(followUp.generation, followUp.reason);
      }
    }

    if (effects.length > 0 || options?.broadcastStateEvenIfEmpty) {
      broadcastState();
    }

    for (const qaEffect of asyncQaEffects) {
      const spokenReplyReason =
        qaEffect.reason === "hey_twin_qa" || qaEffect.reason === "blanking_assist"
          ? qaEffect.reason
          : undefined;
      await generateAndBroadcastFlashcard({
        question: qaEffect.question,
        source: qaEffect.source,
        allowLlm: false,
        fallbackIfEmpty: spokenReplyReason !== undefined,
        spokenReplyReason,
        speakAloud: qaEffect.speakAloud,
      });
    }
  };

  const loadPack = (pack: DemoPack): void => {
    const validated = DemoPackSchema.parse(pack);
    sm.loadPack(validated);
    qaEngine.setKnowledgeIndex(sm.pack?.knowledge ?? null);
    broadcastCancelToDrivers(sm.generation, "Loaded new Demo Pack");
    sendToActiveDriver({ type: "driver:clear_highlight" });
    broadcastLog(
      "info",
      `Loaded Demo Pack "${validated.name}" (${validated.script.beats.length} beats, ${validated.functions.length} functions)`
    );
    broadcastState();
  };

  const handleDriverMessage = (driverConn: DriverConnection, raw: RawData): void => {
    if (driverConn !== activeDriver) return;
    let parsed: DriverToHubMessage;
    try {
      parsed = JSON.parse(rawDataToString(raw)) as DriverToHubMessage;
    } catch {
      broadcastLog("warn", "Ignored malformed JSON message from driver");
      return;
    }

    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") {
      return;
    }

    switch (parsed.type) {
      case "driver:hello": {
        driverConn.info = {
          driverId: parsed.driverId || driverConn.info.driverId,
          kind: parseDriverKind(parsed.kind),
          ...(parsed.tabUrl ? { tabUrl: parsed.tabUrl } : {}),
          ...(parsed.tabTitle ? { tabTitle: parsed.tabTitle } : {}),
          connectedAt: driverConn.info.connectedAt,
        };
        activeDriver = driverConn;
        broadcastLog(
          "info",
          `Driver connected (${driverConn.info.kind}: ${driverConn.info.driverId})${
            driverConn.info.tabUrl ? ` — ${driverConn.info.tabUrl}` : ""
          }`
        );
        broadcastState();
        break;
      }

      case "driver:observation": {
        const obsCheck = PageObservationSchema.safeParse(parsed.observation);
        if (!obsCheck.success) {
          broadcastLog("warn", "Ignored invalid driver observation payload");
          return;
        }
        lastObservation = obsCheck.data;
        if (obsCheck.data.url) {
          driverConn.info.tabUrl = obsCheck.data.url;
        }
        if (obsCheck.data.title) {
          driverConn.info.tabTitle = obsCheck.data.title;
        }
        broadcastState();
        break;
      }

      case "driver:receipt": {
        if (parsed.driverId !== driverConn.info.driverId) return;
        const rcptCheck = ActionReceiptSchema.safeParse(parsed.receipt);
        if (!rcptCheck.success) {
          broadcastLog("warn", "Ignored invalid driver receipt payload");
          return;
        }
        const before = sm.receipts[0];
        const effects = sm.handleReceipt(rcptCheck.data);
        // Publish only accepted, normalized receipts. A stale "verified"
        // message must not turn into success in the presenter's event feed.
        if (sm.receipts[0] && sm.receipts[0] !== before) {
          broadcastToCompanions({ type: "hub:receipt", receipt: sm.receipts[0] });
        }
        void applyEffects(effects, { broadcastStateEvenIfEmpty: true });
        break;
      }

      case "driver:manual_yield": {
        if (parsed.driverId !== driverConn.info.driverId || !sm.inFlight) return;
        const reason =
          typeof parsed.reason === "string" && parsed.reason.trim()
            ? parsed.reason.trim()
            : "Presenter interacted with browser";
        const pending = sm.inFlight;
        if (parsed.occurrenceId && parsed.occurrenceId !== pending.occurrenceId) return;
        // Complete the interrupted occurrence before the content script unwinds.
        const receipt: ActionReceipt = {
          receiptId: randomUUID(),
          occurrenceId: pending.occurrenceId,
          functionId: pending.functionId,
          beatId: pending.beatId,
          status: "yielded",
          error: reason,
          startedAt: new Date(dispatchedAt).toISOString(),
          finishedAt: new Date().toISOString(),
          durationMs: Math.max(0, Date.now() - dispatchedAt),
        };
        const effects = sm.handleReceipt(receipt);
        broadcastToCompanions({ type: "hub:receipt", receipt });
        void applyEffects(effects, { broadcastStateEvenIfEmpty: true });
        break;
      }

      case "driver:pong": {
        driverConn.lastPongAt =
          typeof parsed.timestamp === "string" ? parsed.timestamp : new Date().toISOString();
        break;
      }
    }
  };

  const handleCompanionMessage = async (ws: WebSocket, raw: RawData): Promise<void> => {
    let parsed: CompanionToHubMessage;
    try {
      parsed = JSON.parse(rawDataToString(raw)) as CompanionToHubMessage;
    } catch {
      broadcastLog("warn", "Ignored malformed JSON message from companion");
      return;
    }

    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") {
      return;
    }

    switch (parsed.type) {
      case "companion:hello": {
        sendToSocket(ws, { type: "hub:state", state: buildStateSnapshot() });
        break;
      }

      case "companion:start_run": {
        await applyEffects(sm.start(), { broadcastStateEvenIfEmpty: true });
        break;
      }

      case "companion:reset_run": {
        sm.resetRun();
        broadcastCancelToDrivers(sm.generation, "Run reset");
        sendToActiveDriver({ type: "driver:clear_highlight" });
        broadcastLog("info", `Run reset (${sm.runId})`);
        broadcastState();
        break;
      }

      case "companion:transcript": {
        const checked = TranscriptEventSchema.safeParse(parsed.event);
        if (!checked.success) {
          broadcastLog("warn", "Ignored invalid transcript event");
          return;
        }
        const event = checked.data;
        broadcastToCompanions({ type: "hub:transcript", event });
        const effects = sm.handleTranscript(event);
        await applyEffects(effects, { broadcastStateEvenIfEmpty: event.isFinal });
        break;
      }

      case "companion:run_next": {
        await applyEffects(sm.runNext(), { broadcastStateEvenIfEmpty: true });
        break;
      }

      case "companion:run_beat": {
        if (typeof parsed.beatId === "string" && parsed.beatId.trim()) {
          await applyEffects(sm.runBeatById(parsed.beatId), {
            broadcastStateEvenIfEmpty: true,
          });
        }
        break;
      }

      case "companion:skip": {
        await applyEffects(sm.skip(), { broadcastStateEvenIfEmpty: true });
        break;
      }

      case "companion:jump": {
        if (typeof parsed.beatIndex === "number" && Number.isFinite(parsed.beatIndex)) {
          await applyEffects(sm.jumpTo(Math.trunc(parsed.beatIndex)), {
            broadcastStateEvenIfEmpty: true,
          });
        }
        break;
      }

      case "companion:hold": {
        await applyEffects(sm.hold(parsed.reason), { broadcastStateEvenIfEmpty: true });
        break;
      }

      case "companion:resume": {
        await applyEffects(sm.resume(), { broadcastStateEvenIfEmpty: true });
        break;
      }

      case "companion:set_voice_muted": {
        await applyEffects(sm.setVoiceMuted(Boolean(parsed.muted)), {
          broadcastStateEvenIfEmpty: true,
        });
        break;
      }

      case "companion:edit_beat_arg": {
        if (
          typeof parsed.beatId === "string" &&
          typeof parsed.callIndex === "number" &&
          typeof parsed.argName === "string" &&
          typeof parsed.value === "string"
        ) {
          await applyEffects(
            sm.editBeatArg(parsed.beatId, parsed.callIndex, parsed.argName, parsed.value),
            { broadcastStateEvenIfEmpty: true }
          );
        }
        break;
      }

      case "companion:run_function": {
        if (typeof parsed.functionId === "string" && parsed.functionId.trim()) {
          await applyEffects(sm.runFunction(parsed.functionId, parsed.args ?? {}), {
            broadcastStateEvenIfEmpty: true,
          });
        }
        break;
      }

      case "companion:ask_qa": {
        if (typeof parsed.question === "string" && parsed.question.trim()) {
          const source: Flashcard["source"] =
            parsed.source && VALID_FLASHCARD_SOURCES.has(parsed.source) ? parsed.source : "manual";
          await generateAndBroadcastFlashcard({
            question: parsed.question.trim(),
            source,
            fallbackIfEmpty: true,
          });
        }
        break;
      }

      case "companion:clear_highlight": {
        sendToActiveDriver({ type: "driver:clear_highlight" });
        broadcastLog("info", "Cleared browser highlight");
        break;
      }
    }
  };

  const serveStaticCompanion = (req: IncomingMessage, res: ServerResponse, pathname: string): void => {
    if (!companionDistDir) {
      sendJson(req, res, 404, {
        error: "Companion UI build not found. Run `pnpm --filter @demo-twin/companion build`.",
      });
      return;
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      sendJson(req, res, 400, { error: "Malformed request path" });
      return;
    }

    const relativePath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
    const absRoot = resolve(companionDistDir);
    const candidate = resolve(absRoot, relativePath);

    // Prevent directory traversal outside companionDistDir
    if (candidate !== absRoot && !candidate.startsWith(absRoot + sep)) {
      sendJson(req, res, 403, { error: "Forbidden" });
      return;
    }

    let fileToServe: string | null = null;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      fileToServe = candidate;
    } else {
      const isAssetRequest = decodedPath.startsWith("/assets/") || Boolean(extname(relativePath));
      const indexFile = join(absRoot, "index.html");
      if (!isAssetRequest && existsSync(indexFile) && statSync(indexFile).isFile()) {
        fileToServe = indexFile;
      }
    }

    if (!fileToServe) {
      sendJson(req, res, 404, { error: "File not found" });
      return;
    }

    const ext = extname(fileToServe).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
    const cacheControl = ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable";
    const content = readFileSync(fileToServe);

    applyCorsHeaders(req, res);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": content.length,
      "Cache-Control": cacheControl,
    });
    if (req.method === "HEAD") {
      res.end();
    } else {
      res.end(content);
    }
  };

  const handleHttpRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!trustedLocalRequest(req)) {
      sendJson(req, res, 403, { error: "Use the local Companion origin" });
      return;
    }
    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") {
      applyCorsHeaders(req, res);
      res.writeHead(204);
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const pathname = parsedUrl.pathname;

    try {
      if (method === "GET" && pathname === "/api/health") {
        sendJson(req, res, 200, buildHealth());
        return;
      }

      if (method === "GET" && pathname === "/api/state") {
        sendJson(req, res, 200, buildStateSnapshot());
        return;
      }

      if (method === "POST" && pathname === "/api/pack/load") {
        const body = await readJsonBody(req);
        let loadedPack: DemoPack;
        if (body.pack !== undefined) {
          loadedPack = DemoPackSchema.parse(body.pack);
        } else if (typeof body.packDir === "string" && body.packDir.trim()) {
          loadedPack = loadDemoPack(body.packDir.trim());
        } else if (typeof body.repoPath === "string" && body.repoPath.trim()) {
          loadedPack = await analyzeRepo({
            repoPath: body.repoPath.trim(),
            targetUrl:
              typeof body.targetUrl === "string" && body.targetUrl.trim()
                ? body.targetUrl.trim()
                : undefined,
            offline: offline || body.offline === true,
          });
        } else {
          sendJson(req, res, 400, {
            error: "Provide one of `pack`, `packDir`, or `repoPath`.",
          });
          return;
        }

        if (typeof body.targetUrl === "string" && body.targetUrl.trim() && !loadedPack.targetUrl) {
          loadedPack = DemoPackSchema.parse({
            ...loadedPack,
            targetUrl: body.targetUrl.trim(),
          });
        }

        loadPack(loadedPack);
        sendJson(req, res, 200, {
          ok: true,
          pack: sm.pack,
          state: buildStateSnapshot(),
        });
        return;
      }

      if (method === "GET" && pathname === "/api/budget") {
        sendJson(req, res, 200, guard.snapshot());
        return;
      }
      if (method === "GET" && pathname === "/api/cards/suggestions") {
        sendJson(req, res, 200, { suggestions: suggestCards(sm.pack?.knowledge) });
        return;
      }
      if (method === "POST" && pathname === "/api/cards/draft") {
        const body = await readJsonBody(req);
        const question = typeof body.question === "string" ? body.question.trim() : "";
        if (!question || question.length > 400) {
          sendJson(req, res, 400, { error: "Provide a short question" });
          return;
        }
        const card = await qaEngine.answer(question, "manual", { allowLlm: false });
        sendJson(req, res, 200, { card });
        return;
      }
      if (method === "POST" && pathname === "/api/qa") {
        const body = await readJsonBody(req);
        const question = typeof body.question === "string" ? body.question.trim() : "";
        if (!question) {
          sendJson(req, res, 400, { error: "Missing required `question` string." });
          return;
        }
        const rawSource = typeof body.source === "string" ? body.source : "manual";
        const source: Flashcard["source"] = VALID_FLASHCARD_SOURCES.has(rawSource as Flashcard["source"])
          ? (rawSource as Flashcard["source"])
          : "manual";
        const allowLlm = typeof body.allowLlm === "boolean" ? body.allowLlm : !offline;

        const card = await generateAndBroadcastFlashcard({
          question,
          source,
          allowLlm,
          fallbackIfEmpty: true,
        });
        sendJson(req, res, 200, card);
        return;
      }

      if (method === "POST" && pathname === "/api/realtime/session") {
        const body = await readJsonBody(req).catch(() => ({}) as Record<string, unknown>);
        if (!isRealtimeEnabled()) {
          sendJson(req, res, 200, {
            mode: "mock",
            message:
              "Unmetered Realtime is disabled even with OPENAI_API_KEY. Use local transcription or the simulator.",
          });
          return;
        }

        if (body.role !== "presenter" && body.role !== "meeting") {
          sendJson(req, res, 400, { error: "Specify presenter or meeting" });
          return;
        }
        try {
          const session = await options.localVoiceSession!(body.role);
          sendJson(req, res, 200, session);
        } catch {
          sendJson(req, res, 502, {
            error: "Could not issue a Realtime client secret. Check key and model settings.",
          });
        }
        return;
      }

      if (method === "POST" && pathname === "/api/stt/transcribe") {
        const sttUrl = (process.env.LOCAL_STT_URL ?? "").trim();
        if (!sttUrl || !isLocalSttConfigured()) {
          sendJson(req, res, 501, { error: "LOCAL_STT_URL not configured" });
          return;
        }

        const rawAudio = await readRawBody(req, MAX_AUDIO_BODY_BYTES);
        const forwardHeaders: Record<string, string> = {};
        if (typeof req.headers["content-type"] === "string") {
          forwardHeaders["Content-Type"] = req.headers["content-type"];
        }

        const upstream = await fetch(sttUrl, {
          redirect: "error",
          method: "POST",
          headers: forwardHeaders,
          body: new Uint8Array(rawAudio),
          signal: AbortSignal.timeout(20_000),
        });

        if (!upstream.ok) {
          const errText = await upstream.text().catch(() => "");
          sendJson(req, res, 502, {
            error: `Local STT service returned ${upstream.status}`,
            details: errText.slice(0, 200),
          });
          return;
        }

        const contentType = upstream.headers.get("content-type") ?? "";
        if (contentType.includes("application/json")) {
          const data = (await upstream.json()) as {
            text?: unknown;
            transcript?: unknown;
          };
          const text =
            typeof data.text === "string"
              ? data.text.trim()
              : typeof data.transcript === "string"
                ? data.transcript.trim()
                : "";
          sendJson(req, res, 200, { text });
        } else {
          const text = (await upstream.text()).trim();
          sendJson(req, res, 200, { text });
        }
        return;
      }

      if (pathname.startsWith("/api/")) {
        sendJson(req, res, 404, { error: `Unknown API route: ${method} ${pathname}` });
        return;
      }

      if (method === "GET" || method === "HEAD") {
        serveStaticCompanion(req, res, pathname);
        return;
      }

      sendJson(req, res, 405, { error: "Method not allowed" });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal server error";
      const isBadRequest =
        err instanceof SyntaxError ||
        message.includes("JSON") ||
        message.includes("Zod") ||
        message.includes("does not exist") ||
        message.includes("missing required files");
      sendJson(req, res, isBadRequest ? 400 : 500, { error: message });
    }
  };

  const httpServer: Server = createServer((req, res) => {
    void handleHttpRequest(req, res);
  });

  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    const parsedUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (!trustedLocalRequest(req, parsedUrl.searchParams.get("role") === "driver")) {
      socket.destroy();
      return;
    }
    if (parsedUrl.pathname !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws, req) => {
    const parsedUrl = new URL(req.url ?? "/ws", `http://${req.headers.host ?? "localhost"}`);
    const role = (parsedUrl.searchParams.get("role") ?? "companion").toLowerCase();

    if (role === "driver") {
      if (activeDriver && activeDriver.ws.readyState === WebSocket.OPEN) {
        ws.close(1008, "Already paired with a driver");
        return;
      }
      const kind = parseDriverKind(parsedUrl.searchParams.get("kind"));
      const driverId =
        parsedUrl.searchParams.get("driverId")?.trim() || `drv_${randomUUID().slice(0, 8)}`;

      const driverConn: DriverConnection = {
        ws,
        info: {
          driverId,
          kind,
          connectedAt: new Date().toISOString(),
        },
        lastPongAt: null,
      };

      drivers.add(driverConn);
      activeDriver = driverConn;
      broadcastState();

      ws.on("message", (raw) => {
        handleDriverMessage(driverConn, raw);
      });

      ws.on("close", () => {
        drivers.delete(driverConn);
        if (activeDriver === driverConn) {
          if (sm.status === "executing" || sm.status === "armed")
            sm.hold("Driver disconnected. Check the page before resuming.");
          lastObservation = null;
          // A new pairing is explicit.
          const remaining = Array.from(drivers).filter((d) => d.ws.readyState === WebSocket.OPEN);
          activeDriver = remaining[remaining.length - 1] ?? null;
          broadcastLog(
            "warn",
            `Driver disconnected (${driverConn.info.kind}: ${driverConn.info.driverId})`
          );
          broadcastState();
        }
      });

      ws.on("error", () => {
        // close event handles cleanup
      });

      return;
    }

    // Companion WebSocket client
    companions.add(ws);
    sendToSocket(ws, {
      type: "hub:state",
      state: buildStateSnapshot(),
    });

    ws.on("message", (raw) => {
      void handleCompanionMessage(ws, raw);
    });

    ws.on("close", () => {
      companions.delete(ws);
    });

    ws.on("error", () => {
      // close event handles cleanup
    });
  });

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const onError = (err: Error) => {
      httpServer.off("listening", onListening);
      rejectPromise(err);
    };
    const onListening = () => {
      httpServer.off("error", onError);
      resolvePromise();
    };
    httpServer.once("error", onError);
    httpServer.once("listening", onListening);
    httpServer.listen(requestedPort, host);
  });

  const address = httpServer.address() as AddressInfo | null;
  const boundPort = address?.port ?? requestedPort;
  const displayHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  const url = `http://${displayHost}:${boundPort}`;
  const wsUrl = `ws://${displayHost}:${boundPort}/ws`;

  let closed = false;

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;

    for (const ws of companions) {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    }
    companions.clear();

    for (const drv of drivers) {
      try {
        drv.ws.terminate();
      } catch {
        // ignore
      }
    }
    drivers.clear();
    activeDriver = null;

    await new Promise<void>((resolveWss) => {
      wss.close(() => resolveWss());
    });

    await new Promise<void>((resolveHttp) => {
      httpServer.close(() => resolveHttp());
      httpServer.closeAllConnections?.();
    });
  };

  return {
    url,
    wsUrl,
    host,
    port: boundPort,
    companionDistDir,
    stateMachine: sm,
    qaEngine,
    getState: buildStateSnapshot,
    loadPack,
    requestObserve: () => sendToActiveDriver({ type: "driver:observe" }),
    pingDriver: () => sendToActiveDriver({ type: "driver:ping" }),
    close,
  };
}
