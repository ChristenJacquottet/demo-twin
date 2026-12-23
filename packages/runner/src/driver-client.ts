import { randomUUID } from "node:crypto";
import type { Browser, BrowserContext, Page } from "playwright";
import WebSocket from "ws";
import type {
  ActionReceipt,
  DriverToHubMessage,
  HubToDriverMessage,
} from "@demo-twin/core";
import {
  clearSpotlightOnPage,
  executeStepsOnPage,
  launchChromium,
  observePlaywrightPage,
} from "./playwright-executor.js";

export interface PlaywrightDriverClientOptions {
  /** Demo Twin Hub WebSocket URL (default: ws://localhost:4777/ws). */
  hubUrl?: string;
  /** Unique driver identifier (default: auto-generated pw_<id>). */
  driverId?: string;
  /** Attach to an existing Playwright Page instead of launching Chromium. */
  page?: Page;
  /** Target URL to open when launching Chromium (or navigating an existing blank page). */
  url?: string;
  /** Whether to launch Chromium in headless mode (default: true). */
  headless?: boolean;
  /** Optional Playwright slowMo delay in ms. */
  slowMoMs?: number;
  /** Viewport size when launching Chromium (default: 1440x900). */
  viewport?: { width: number; height: number };
  /** Step timeout for action execution in ms (default: 5000). */
  stepTimeoutMs?: number;
  /** Reconnect automatically if Hub WebSocket disconnects (default: true). */
  reconnect?: boolean;
  /** Reconnect delay in ms (default: 1500). */
  reconnectDelayMs?: number;
  /** Initial Hub connection timeout in ms; 0 waits indefinitely while reconnecting (default: 10000). */
  connectTimeoutMs?: number;
  /** Optional log callback. */
  onLog?: (level: "info" | "warn" | "error", message: string) => void;
  /** Optional callback fired when the attached page closes. */
  onPageClosed?: () => void;
}

export function buildDriverWsUrl(rawUrl: string, driverId: string): string {
  const normalized = rawUrl
    .trim()
    .replace(/^http:\/\//i, "ws://")
    .replace(/^https:\/\//i, "wss://");
  const parsed = new URL(normalized);
  if (!parsed.pathname || parsed.pathname === "/") {
    parsed.pathname = "/ws";
  }
  parsed.searchParams.set("role", "driver");
  parsed.searchParams.set("kind", "playwright");
  if (!parsed.searchParams.has("driverId")) {
    parsed.searchParams.set("driverId", driverId);
  }
  return parsed.toString();
}

/**
 * Live Demo Twin Playwright Driver Client.
 * Attaches a Playwright Page (either externally supplied or freshly launched Chromium)
 * to the Demo Twin Hub WebSocket and executes Hub commands with full generation cancellation.
 */
export class PlaywrightDriverClient {
  public readonly driverId: string;
  public readonly wsUrl: string;

  private readonly options: PlaywrightDriverClientOptions;
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private ownsBrowser = false;

  private ws: WebSocket | null = null;
  private closed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private currentGeneration = 0;
  private activeAbortController: AbortController | null = null;
  private executionChain: Promise<void> = Promise.resolve();

  private navListener: ((frame: import("playwright").Frame) => void) | null =
    null;
  private closeListener: (() => void) | null = null;

  constructor(options: PlaywrightDriverClientOptions = {}) {
    this.options = options;
    this.driverId = options.driverId ?? `pw_${randomUUID().slice(0, 8)}`;
    this.wsUrl = buildDriverWsUrl(
      options.hubUrl ?? "ws://localhost:4777/ws",
      this.driverId
    );
    if (options.page) {
      this.page = options.page;
      this.ownsBrowser = false;
    }
  }

  private log(level: "info" | "warn" | "error", message: string): void {
    this.options.onLog?.(level, message);
  }

  getDriverId(): string {
    return this.driverId;
  }

  getPage(): Page | null {
    return this.page;
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  /** Launches Chromium (if no Page was provided) and connects to the Demo Twin Hub. */
  async start(): Promise<void> {
    this.closed = false;

    if (!this.page) {
      this.browser = await launchChromium({
        headless: this.options.headless ?? true,
        slowMo: this.options.slowMoMs,
      });
      this.context = await this.browser.newContext({
        viewport: this.options.viewport ?? { width: 1440, height: 900 },
      });
      this.page = await this.context.newPage();
      this.ownsBrowser = true;
    }

    if (this.options.url && (!this.page.url() || this.page.url() === "about:blank")) {
      await this.page.goto(this.options.url, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
    }

    this.attachPageListeners(this.page);
    await this.connectInitial();
  }

  /** Sends a manual yield notice to Hub (e.g. if caller detects local intervention). */
  sendManualYield(reason = "Presenter interacted directly with browser"): void {
    this.activeAbortController?.abort(new Error(reason));
    this.send({
      type: "driver:manual_yield",
      driverId: this.driverId,
      reason,
      timestamp: new Date().toISOString(),
    });
  }

  /** Disconnects from Hub and closes Chromium if launched by this client. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.activeAbortController?.abort(new Error("Driver client closed"));
    this.activeAbortController = null;

    if (this.page) {
      if (this.navListener) {
        this.page.off("framenavigated", this.navListener);
        this.navListener = null;
      }
      if (this.closeListener) {
        this.page.off("close", this.closeListener);
        this.closeListener = null;
      }
    }

    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        if (
          this.ws.readyState === WebSocket.OPEN ||
          this.ws.readyState === WebSocket.CONNECTING
        ) {
          this.ws.close();
        }
      } catch {
        // Ignore close errors.
      }
      this.ws = null;
    }

    if (this.ownsBrowser) {
      await this.context?.close().catch(() => {});
      await this.browser?.close().catch(() => {});
      this.context = null;
      this.browser = null;
      this.page = null;
    }
  }

  /** Alias for close(). */
  async stop(): Promise<void> {
    await this.close();
  }

  private attachPageListeners(page: Page): void {
    this.navListener = (frame) => {
      if (frame !== page.mainFrame() || this.closed || !this.isConnected()) {
        return;
      }
      void this.sendHelloAndObservation();
    };
    this.closeListener = () => {
      this.log("warn", "Attached Playwright page closed");
      this.options.onPageClosed?.();
      void this.close();
    };
    page.on("framenavigated", this.navListener);
    page.on("close", this.closeListener);
  }

  private async connectInitial(): Promise<void> {
    const reconnect = this.options.reconnect ?? true;
    const delayMs = this.options.reconnectDelayMs ?? 1500;
    const timeoutMs = this.options.connectTimeoutMs ?? 10000;
    const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : Infinity;

    while (!this.closed) {
      try {
        await this.openSocketOnce();
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!reconnect || Date.now() >= deadline) {
          throw new Error(
            `Failed to connect Playwright driver to Hub (${this.wsUrl}): ${message}`
          );
        }
        this.log(
          "warn",
          `Hub connection failed (${message}); retrying in ${delayMs}ms...`
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  private openSocketOnce(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error("Driver client closed"));
        return;
      }

      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      let settled = false;

      ws.once("open", () => {
        settled = true;
        this.log("info", `Connected Playwright driver ${this.driverId} to ${this.wsUrl}`);
        void this.sendHelloAndObservation().then(
          () => resolve(),
          () => resolve()
        );
      });

      ws.on("message", (raw) => {
        this.handleRawMessage(raw);
      });

      ws.on("error", (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        } else {
          this.log("error", `Hub WebSocket error: ${err.message}`);
        }
      });

      ws.on("close", (code, reasonBuf) => {
        const reason = reasonBuf.toString("utf8");
        if (!settled) {
          settled = true;
          reject(
            new Error(
              `WebSocket closed before open (code=${code}${reason ? `, reason=${reason}` : ""})`
            )
          );
          return;
        }
        this.log(
          "warn",
          `Disconnected from Hub (code=${code}${reason ? `, reason=${reason}` : ""})`
        );
        if (this.ws === ws) {
          this.ws = null;
        }
        this.scheduleReconnect();
      });
    });
  }

  private scheduleReconnect(): void {
    if (this.closed || (this.options.reconnect ?? true) === false) {
      return;
    }
    if (this.reconnectTimer) return;
    const delayMs = this.options.reconnectDelayMs ?? 1500;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closed) return;
      this.openSocketOnce().catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.log("warn", `Reconnect attempt failed: ${message}`);
        this.scheduleReconnect();
      });
    }, delayMs);
  }

  private send(msg: DriverToHubMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    try {
      this.ws.send(JSON.stringify(msg));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.log("error", `Failed to send ${msg.type}: ${message}`);
    }
  }

  private async sendHelloAndObservation(): Promise<void> {
    if (!this.page || this.page.isClosed()) return;
    const tabUrl = this.page.url();
    const tabTitle = await this.page.title().catch(() => "");
    this.send({
      type: "driver:hello",
      driverId: this.driverId,
      kind: "playwright",
      tabUrl,
      tabTitle,
    });

    try {
      const observation = await observePlaywrightPage(this.page);
      this.send({
        type: "driver:observation",
        driverId: this.driverId,
        observation,
      });
    } catch {
      // Page may still be navigating; next observe or navigation will refresh.
    }
  }

  private handleRawMessage(raw: WebSocket.RawData): void {
    let msg: HubToDriverMessage;
    try {
      const text =
        typeof raw === "string"
          ? raw
          : Buffer.isBuffer(raw)
            ? raw.toString("utf8")
            : Array.isArray(raw)
              ? Buffer.concat(raw).toString("utf8")
              : Buffer.from(raw).toString("utf8");
      msg = JSON.parse(text) as HubToDriverMessage;
    } catch (err) {
      this.log(
        "warn",
        `Ignoring malformed Hub message: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }

    switch (msg.type) {
      case "driver:ping": {
        this.send({
          type: "driver:pong",
          driverId: this.driverId,
          timestamp: new Date().toISOString(),
        });
        break;
      }

      case "driver:observe": {
        void this.handleObserve();
        break;
      }

      case "driver:clear_highlight": {
        if (this.page && !this.page.isClosed()) {
          void clearSpotlightOnPage(this.page);
        }
        break;
      }

      case "driver:cancel": {
        this.currentGeneration = Math.max(
          this.currentGeneration,
          msg.generation
        );
        this.log(
          "info",
          `Cancelling active execution (generation=${msg.generation}, reason=${msg.reason})`
        );
        this.activeAbortController?.abort(new Error(msg.reason));
        break;
      }

      case "driver:execute_function": {
        this.enqueueExecution(msg);
        break;
      }
    }
  }

  private async handleObserve(): Promise<void> {
    if (!this.page || this.page.isClosed()) return;
    try {
      const observation = await observePlaywrightPage(this.page);
      this.send({
        type: "driver:observation",
        driverId: this.driverId,
        observation,
      });
    } catch (err) {
      this.log(
        "warn",
        `Observe failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private enqueueExecution(
    msg: Extract<HubToDriverMessage, { type: "driver:execute_function" }>
  ): void {
    if (msg.generation < this.currentGeneration) {
      const now = new Date().toISOString();
      const staleReceipt: ActionReceipt = {
        receiptId: `rcpt_${randomUUID().slice(0, 8)}`,
        occurrenceId: msg.occurrenceId,
        functionId: msg.functionId,
        ...(msg.beatId ? { beatId: msg.beatId } : {}),
        status: "cancelled",
        startedAt: now,
        finishedAt: now,
        durationMs: 0,
        error: `Stale generation ${msg.generation} < ${this.currentGeneration}`,
      };
      this.send({
        type: "driver:receipt",
        driverId: this.driverId,
        receipt: staleReceipt,
      });
      return;
    }

    this.currentGeneration = Math.max(this.currentGeneration, msg.generation);

    this.executionChain = this.executionChain
      .then(async () => {
        if (this.closed || !this.page || this.page.isClosed()) {
          const now = new Date().toISOString();
          this.send({
            type: "driver:receipt",
            driverId: this.driverId,
            receipt: {
              receiptId: `rcpt_${randomUUID().slice(0, 8)}`,
              occurrenceId: msg.occurrenceId,
              functionId: msg.functionId,
              ...(msg.beatId ? { beatId: msg.beatId } : {}),
              status: "failed",
              startedAt: now,
              finishedAt: now,
              durationMs: 0,
              error: "Playwright page is not available",
            },
          });
          return;
        }

        if (msg.generation < this.currentGeneration) {
          const now = new Date().toISOString();
          this.send({
            type: "driver:receipt",
            driverId: this.driverId,
            receipt: {
              receiptId: `rcpt_${randomUUID().slice(0, 8)}`,
              occurrenceId: msg.occurrenceId,
              functionId: msg.functionId,
              ...(msg.beatId ? { beatId: msg.beatId } : {}),
              status: "cancelled",
              startedAt: now,
              finishedAt: now,
              durationMs: 0,
              error: "Cancelled before execution started",
            },
          });
          return;
        }

        const controller = new AbortController();
        this.activeAbortController = controller;

        try {
          if(msg.origin && new URL(this.page.url()).origin!==msg.origin){
            const now=new Date().toISOString();
            this.send({type:"driver:receipt",driverId:this.driverId,receipt:{
              receiptId:randomUUID(),occurrenceId:msg.occurrenceId,functionId:msg.functionId,beatId:msg.beatId,
              startedAt:now,finishedAt:now,durationMs:0,status:"failed",error:"Page left the approved origin",
            }});
            return;
          }
          const receipt = await executeStepsOnPage(this.page, msg.steps, {
            occurrenceId: msg.occurrenceId,
            functionId: msg.functionId,
            beatId: msg.beatId,
            stepTimeoutMs: this.options.stepTimeoutMs ?? 5000,
            signal: controller.signal,
            isCancelled: () => msg.generation < this.currentGeneration,
          });

          this.send({
            type: "driver:receipt",
            driverId: this.driverId,
            receipt,
          });

          if (receipt.status === "verified" && this.page && !this.page.isClosed()) {
            const observation = await observePlaywrightPage(this.page).catch(
              () => null
            );
            if (observation) {
              this.send({
                type: "driver:observation",
                driverId: this.driverId,
                observation,
              });
            }
          }
        } finally {
          if (this.activeAbortController === controller) {
            this.activeAbortController = null;
          }
        }
      })
      .catch((err) => {
        this.log(
          "error",
          `Unexpected driver execution error: ${err instanceof Error ? err.message : String(err)}`
        );
      });
  }
}
