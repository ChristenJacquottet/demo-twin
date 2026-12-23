import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type {
  ActionReceipt,
  CompanionToHubMessage,
  DemoPack,
  DriverToHubMessage,
  Flashcard,
  HubStateSnapshot,
  HubToCompanionMessage,
  HubToDriverMessage,
  TranscriptEvent,
} from "@demo-twin/core";
import {
  QAEngine,
  createDemoTwinHub,
  type DemoTwinHub,
  type HealthResponse,
} from "../index.js";

function createFixturePack(): DemoPack {
  return {
    schemaVersion: 1,
    packId: "acme_analytics",
    name: "Acme Analytics Demo",
    targetUrl: "http://localhost:3000",
    generatedAt: "2026-01-01T00:00:00.000Z",
    functions: [
      {
        id: "search_campaigns",
        name: "Search Campaigns",
        description: "Filter campaigns by brand or keyword",
        category: "search",
        pageHint: "/campaigns",
        parameters: [
          {
            name: "query",
            type: "string",
            description: "Brand or campaign search query",
            required: true,
            defaultValue: "Oak & Ember",
          },
        ],
        steps: [
          {
            op: "fill",
            target: [{ kind: "dataUi", value: "campaign-search-input" }],
            value: "{{query}}",
            replace: true,
          },
          {
            op: "click",
            target: [{ kind: "dataUi", value: "campaign-search-submit" }],
          },
        ],
      },
      {
        id: "open_evidence",
        name: "Open Evidence Drawer",
        description: "Open the underlying SQL and citation evidence drawer",
        category: "inspection",
        pageHint: "/campaigns",
        parameters: [],
        steps: [
          {
            op: "click",
            target: [{ kind: "dataUi", value: "evidence-drawer-btn" }],
          },
        ],
      },
    ],
    script: {
      schemaVersion: 1,
      demoId: "acme_analytics",
      title: "Acme Analytics Live Walkthrough",
      targetUrl: "http://localhost:3000",
      beats: [
        {
          id: "beat_search_brand",
          index: 0,
          scene: "Campaigns",
          title: "Filter campaigns for Oak & Ember",
          triggerMode: "auto",
          triggerPhrases: [
            "filter campaigns by oak and ember",
            "search for oak and ember campaigns",
          ],
          functionCalls: [
            {
              functionId: "search_campaigns",
              args: { query: "Oak & Ember" },
            },
          ],
          speakerNotes: "Show instant campaign filtering scoped to the signed-in tenant.",
        },
        {
          id: "beat_open_evidence",
          index: 1,
          scene: "Governance",
          title: "Inspect Evidence Drawer",
          triggerMode: "auto",
          triggerPhrases: ["open the evidence drawer", "inspect the evidence panel"],
          functionCalls: [
            {
              functionId: "open_evidence",
              args: {},
            },
          ],
          speakerNotes: "Explain how every metric links back to verified queries.",
        },
      ],
    },
    knowledge: {
      schemaVersion: 1,
      demoId: "acme_analytics",
      generatedAt: "2026-01-01T00:00:00.000Z",
      chunks: [
        {
          id: "chunk_rls_1",
          filePath: "docs/security.md",
          lineStart: 12,
          lineEnd: 28,
          heading: "Row-Level Security (RLS)",
          content:
            "Row-Level Security (RLS) isolates every tenant at query time using signed session tokens. Each token binds acme_tenant_id and acme_brand_ids so a tenant can never read another tenant's rows.",
          keywords: ["rls", "row", "level", "security", "tenant", "isolation", "token"],
          sourceType: "doc",
        },
        {
          id: "chunk_pdf_1",
          filePath: "src/api/pdf.ts",
          lineStart: 1,
          lineEnd: 34,
          heading: "Dashboard PDF Export",
          content:
            "Dashboard PDF export streams a server-rendered PDF through /api/dashboards/pdf while preserving the active tenant filter scope.",
          keywords: ["pdf", "export", "dashboard", "report", "download"],
          sourceType: "code",
        },
      ],
    },
  };
}

class MockWsClient<TIncoming, TOutgoing> {
  public readonly ws: WebSocket;
  public readonly received: TIncoming[] = [];
  private waiters: Array<{
    predicate: (msg: TIncoming) => boolean;
    resolve: (msg: TIncoming) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on("message", (raw) => {
      const text =
        typeof raw === "string"
          ? raw
          : Buffer.isBuffer(raw)
            ? raw.toString("utf8")
            : Array.isArray(raw)
              ? Buffer.concat(raw).toString("utf8")
              : Buffer.from(raw).toString("utf8");
      const msg = JSON.parse(text) as TIncoming;
      this.received.push(msg);

      for (let i = 0; i < this.waiters.length; i++) {
        const waiter = this.waiters[i];
        if (waiter.predicate(msg)) {
          this.waiters.splice(i, 1);
          clearTimeout(waiter.timer);
          waiter.resolve(msg);
          i--;
        }
      }
    });
  }

  static connect<TIncoming, TOutgoing>(
    url: string
  ): Promise<MockWsClient<TIncoming, TOutgoing>> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const client = new MockWsClient<TIncoming, TOutgoing>(ws);
      ws.once("open", () => resolve(client));
      ws.once("error", (err) => reject(err));
    });
  }

  send(msg: TOutgoing): void {
    this.ws.send(JSON.stringify(msg));
  }

  waitFor<TMatch extends TIncoming>(
    predicate: (msg: TIncoming) => msg is TMatch,
    options?: { fromIndex?: number; timeoutMs?: number }
  ): Promise<TMatch>;
  waitFor(
    predicate: (msg: TIncoming) => boolean,
    options?: { fromIndex?: number; timeoutMs?: number }
  ): Promise<TIncoming>;
  waitFor(
    predicate: (msg: TIncoming) => boolean,
    options: { fromIndex?: number; timeoutMs?: number } = {}
  ): Promise<TIncoming> {
    const startIdx = options.fromIndex ?? 0;
    for (let i = startIdx; i < this.received.length; i++) {
      if (predicate(this.received[i])) {
        return Promise.resolve(this.received[i]);
      }
    }

    const timeoutMs = options.timeoutMs ?? 3000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.timer !== timer);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for WebSocket message`));
      }, timeoutMs);
      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  async close(): Promise<void> {
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
    }
    this.waiters = [];

    if (
      this.ws.readyState === WebSocket.CLOSED ||
      this.ws.readyState === WebSocket.CLOSING
    ) {
      return;
    }

    await new Promise<void>((resolve) => {
      this.ws.once("close", () => resolve());
      this.ws.close();
    });
  }
}

describe("@demo-twin/hub integration", () => {
  const hubsToClose: DemoTwinHub[] = [];
  const socketsToClose: Array<MockWsClient<unknown, unknown>> = [];

  afterEach(async () => {
    while (socketsToClose.length > 0) {
      const sock = socketsToClose.pop();
      if (sock) await sock.close();
    }
    while (hubsToClose.length > 0) {
      const hub = hubsToClose.pop();
      if (hub) await hub.close();
    }
  });

  async function startTestHub(pack: DemoPack | null = createFixturePack()) {
    const hub = await createDemoTwinHub({
      port: 0,
      host: "127.0.0.1",
      ...(pack ? { pack } : {}),
      offline: true,
    });
    hubsToClose.push(hub);
    return hub;
  }

  async function connectCompanion(hub: DemoTwinHub) {
    const client = await MockWsClient.connect<HubToCompanionMessage, CompanionToHubMessage>(
      `${hub.wsUrl}?role=companion`
    );
    socketsToClose.push(client as MockWsClient<unknown, unknown>);
    // Companion always receives initial hub:state on connect
    await client.waitFor((m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> => m.type === "hub:state");
    return client;
  }

  async function connectDriver(hub: DemoTwinHub, driverId = "mock_drv_1") {
    const client = await MockWsClient.connect<HubToDriverMessage, DriverToHubMessage>(
      `${hub.wsUrl}?role=driver&kind=mock&driverId=${driverId}`
    );
    socketsToClose.push(client as MockWsClient<unknown, unknown>);
    client.send({
      type: "driver:hello",
      driverId,
      kind: "mock",
      tabUrl: "http://localhost:3000/campaigns",
      tabTitle: "Acme Campaigns",
    });
    return client;
  }

  it("serves GET /api/health, GET /api/state, mock realtime session, STT 501, and POST /api/qa", async () => {
    const hub = await startTestHub();
    expect(hub.port).toBeGreaterThan(0);

    const healthBefore = (await fetch(`${hub.url}/api/health`).then((r) =>
      r.json()
    )) as HealthResponse;
    expect(healthBefore.ok).toBe(true);
    expect(healthBefore.status).toBe("ready");
    expect(healthBefore.realtimeMode).toBe("mock");
    expect(healthBefore.driverConnected).toBe(false);
    expect(healthBefore.packLoaded).toBe(true);

    const companion = await connectCompanion(hub);
    const driver = await connectDriver(hub, "mock_drv_health");

    await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.activeDriver?.driverId === "mock_drv_health"
    );

    const healthAfter = (await fetch(`${hub.url}/api/health`).then((r) =>
      r.json()
    )) as HealthResponse;
    expect(healthAfter.driverConnected).toBe(true);
    expect(healthAfter.runId).toBe(healthBefore.runId);

    const stateSnapshot = (await fetch(`${hub.url}/api/state`).then((r) =>
      r.json()
    )) as HubStateSnapshot;
    expect(stateSnapshot.pack?.packId).toBe("acme_analytics");
    expect(stateSnapshot.activeDriver?.driverId).toBe("mock_drv_health");
    expect(stateSnapshot.activeDriver?.tabUrl).toBe("http://localhost:3000/campaigns");
    expect(stateSnapshot.armedBeat?.id).toBe("beat_search_brand");

    // Mock realtime session response
    const rtRes = await fetch(`${hub.url}/api/realtime/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: "presenter" }),
    });
    expect(rtRes.status).toBe(200);
    const rtPayload = (await rtRes.json()) as { mode: string; message: string };
    expect(rtPayload.mode).toBe("mock");
    expect(rtPayload.message).toContain("OPENAI_API_KEY");

    // Local STT returns 501 when LOCAL_STT_URL is unset
    const savedStt = process.env.LOCAL_STT_URL;
    delete process.env.LOCAL_STT_URL;
    try {
      const sttRes = await fetch(`${hub.url}/api/stt/transcribe`, {
        method: "POST",
        body: new Uint8Array([1, 2, 3, 4]),
      });
      expect(sttRes.status).toBe(501);
      const sttErr = (await sttRes.json()) as { error: string };
      expect(sttErr.error).toContain("LOCAL_STT_URL");
    } finally {
      if (savedStt !== undefined) process.env.LOCAL_STT_URL = savedStt;
    }

    // POST /api/qa returns a cited Flashcard and broadcasts hub:flashcard
    const fromIdx = companion.received.length;
    const qaRes = await fetch(`${hub.url}/api/qa`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "How does RLS isolate tenants?", source: "manual" }),
    });
    expect(qaRes.status).toBe(200);
    const card = (await qaRes.json()) as Flashcard;
    expect(card.citations.length).toBeGreaterThan(0);
    expect(card.citations[0].filePath).toBe("docs/security.md");
    expect(card.citations[0].lineStart).toBe(12);

    const pushedCard = await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:flashcard" }> =>
        m.type === "hub:flashcard" && m.flashcard.id === card.id,
      { fromIndex: fromIdx }
    );
    expect(pushedCard.flashcard.citations[0].filePath).toBe("docs/security.md");

    // Static Companion UI index.html served on /
    if (hub.companionDistDir) {
      const uiRes = await fetch(`${hub.url}/`);
      expect(uiRes.status).toBe(200);
      expect(uiRes.headers.get("content-type")).toContain("text/html");
    }

    await driver.close();
  });

  it("dispatches armed beat on matching presenter narration and advances beat after verified receipt", async () => {
    const hub = await startTestHub();
    const companion = await connectCompanion(hub);
    const driver = await connectDriver(hub, "mock_drv_beat");

    await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.activeDriver?.driverId === "mock_drv_beat"
    );

    // Start run -> armed on beat 0
    const beforeStart = companion.received.length;
    companion.send({ type: "companion:start_run" });
    const armedState = await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.status === "armed",
      { fromIndex: beforeStart }
    );
    expect(armedState.state.currentBeatIndex).toBe(0);
    expect(armedState.state.armedBeat?.id).toBe("beat_search_brand");

    // Send presenter narration matching armed beat
    const narrationEvent: TranscriptEvent = {
      id: "tr_beat_0",
      text: "Now let's filter campaigns by oak and ember to inspect their performance.",
      isFinal: true,
      source: "presenter",
      timestamp: new Date().toISOString(),
    };
    companion.send({ type: "companion:transcript", event: narrationEvent });

    // Driver receives driver:execute_function with resolved arguments
    const execMsg = await driver.waitFor(
      (m): m is Extract<HubToDriverMessage, { type: "driver:execute_function" }> =>
        m.type === "driver:execute_function"
    );
    expect(execMsg.functionId).toBe("search_campaigns");
    expect(execMsg.beatId).toBe("beat_search_brand");
    expect(execMsg.steps[0].value).toBe("Oak & Ember");

    // Driver sends back verified receipt
    const beforeReceipt = companion.received.length;
    const now = new Date().toISOString();
    const receipt: ActionReceipt = {
      receiptId: "rcpt_verified_1",
      occurrenceId: execMsg.occurrenceId,
      functionId: execMsg.functionId,
      beatId: execMsg.beatId,
      status: "verified",
      startedAt: now,
      finishedAt: now,
      durationMs: 42,
      matchedLocator: '[data-ui="campaign-search-input"]',
      readbackValue: "Oak & Ember",
    };
    driver.send({
      type: "driver:receipt",
      driverId: "mock_drv_beat",
      receipt,
    });

    // Companion receives hub:receipt AND updated hub:state advanced to beat 1
    const hubReceipt = await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:receipt" }> =>
        m.type === "hub:receipt" && m.receipt.receiptId === "rcpt_verified_1",
      { fromIndex: beforeReceipt }
    );
    expect(hubReceipt.receipt.status).toBe("verified");

    const advancedState = await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" &&
        m.state.currentBeatIndex === 1 &&
        m.state.completedBeatIds.includes("beat_search_brand"),
      { fromIndex: beforeReceipt }
    );
    expect(advancedState.state.status).toBe("armed");
    expect(advancedState.state.armedBeat?.id).toBe("beat_open_evidence");
  });

  it("keeps meeting-source transcripts strictly read-only (flashcard with citations only, never dispatches driver actions)", async () => {
    const hub = await startTestHub();
    const companion = await connectCompanion(hub);
    const driver = await connectDriver(hub, "mock_drv_meeting");

    await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.activeDriver?.driverId === "mock_drv_meeting"
    );

    companion.send({ type: "companion:start_run" });
    await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.status === "armed"
    );

    const compIdx = companion.received.length;
    const drvIdx = driver.received.length;

    // Deliberately include BOTH a technical question AND armed beat trigger words + wake word
    companion.send({
      type: "companion:transcript",
      event: {
        id: "tr_meeting_1",
        text: "Hey Twin, filter campaigns by oak and ember — how does row-level security isolate tenants?",
        isFinal: true,
        source: "meeting",
        timestamp: new Date().toISOString(),
      },
    });

    const flashcardMsg = await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:flashcard" }> =>
        m.type === "hub:flashcard" && m.flashcard.source === "meeting",
      { fromIndex: compIdx }
    );
    expect(flashcardMsg.flashcard.citations.length).toBeGreaterThan(0);
    expect(flashcardMsg.flashcard.citations[0].filePath).toBe("docs/security.md");

    // Give a brief settle window and verify ZERO driver dispatches and ZERO spoken replies occurred
    await new Promise((r) => setTimeout(r, 120));
    const driverMessagesAfter = driver.received.slice(drvIdx);
    expect(
      driverMessagesAfter.filter((m) => m.type === "driver:execute_function")
    ).toHaveLength(0);

    const spokenAfter = companion.received
      .slice(compIdx)
      .filter((m) => m.type === "hub:spoken_reply");
    expect(spokenAfter).toHaveLength(0);
  });

  it('emits hub:flashcard and hub:spoken_reply (shouldSpeak: true) on "Hey Twin, I\'m blanking on RLS, help me out", and suppresses shouldSpeak when muted', async () => {
    const hub = await startTestHub();
    const companion = await connectCompanion(hub);

    // 1. Unmuted: shouldSpeak === true
    const idx1 = companion.received.length;
    companion.send({
      type: "companion:transcript",
      event: {
        id: "tr_blanking_1",
        text: "Hey Twin, I'm blanking on RLS, help me out",
        isFinal: true,
        source: "presenter",
        timestamp: new Date().toISOString(),
      },
    });

    const card1 = await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:flashcard" }> =>
        m.type === "hub:flashcard",
      { fromIndex: idx1 }
    );
    expect(card1.flashcard.source).toBe("voice_command");
    expect(card1.flashcard.citations.length).toBeGreaterThan(0);
    expect(card1.flashcard.citations[0].filePath).toBe("docs/security.md");

    const spoken1 = await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:spoken_reply" }> =>
        m.type === "hub:spoken_reply",
      { fromIndex: idx1 }
    );
    expect(spoken1.reply.reason).toBe("blanking_assist");
    expect(spoken1.reply.shouldSpeak).toBe(true);
    expect(spoken1.reply.text.length).toBeGreaterThan(10);

    // 2. Mute voice replies
    const idxMute = companion.received.length;
    companion.send({ type: "companion:set_voice_muted", muted: true });
    await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.voiceMuted === true,
      { fromIndex: idxMute }
    );

    // 3. Same blanking prompt while muted -> shouldSpeak === false
    const idx2 = companion.received.length;
    companion.send({
      type: "companion:transcript",
      event: {
        id: "tr_blanking_2",
        text: "Hey Twin, I'm blanking on RLS, help me out",
        isFinal: true,
        source: "presenter",
        timestamp: new Date().toISOString(),
      },
    });

    const card2 = await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:flashcard" }> =>
        m.type === "hub:flashcard",
      { fromIndex: idx2 }
    );
    expect(card2.flashcard.citations.length).toBeGreaterThan(0);

    const spoken2 = await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:spoken_reply" }> =>
        m.type === "hub:spoken_reply",
      { fromIndex: idx2 }
    );
    expect(spoken2.reply.reason).toBe("blanking_assist");
    expect(spoken2.reply.shouldSpeak).toBe(false);
  });

  it("transitions Hub to manual state and sends driver:cancel on driver:manual_yield", async () => {
    const hub = await startTestHub();
    const companion = await connectCompanion(hub);
    const driver = await connectDriver(hub, "mock_drv_yield");

    await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.activeDriver?.driverId === "mock_drv_yield"
    );

    companion.send({ type: "companion:start_run" });
    await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.status === "armed"
    );

    // Trigger execution so Hub is actively executing
    companion.send({ type: "companion:run_next" });
    const execMsg = await driver.waitFor(
      (m): m is Extract<HubToDriverMessage, { type: "driver:execute_function" }> =>
        m.type === "driver:execute_function"
    );
    const genBeforeYield = execMsg.generation;

    const compIdx = companion.received.length;
    const drvIdx = driver.received.length;

    // Driver signals presenter took manual control
    driver.send({
      type: "driver:manual_yield",
      driverId: "mock_drv_yield",
      reason: "Presenter typed in search box",
      timestamp: new Date().toISOString(),
    });

    const cancelMsg = await driver.waitFor(
      (m): m is Extract<HubToDriverMessage, { type: "driver:cancel" }> =>
        m.type === "driver:cancel",
      { fromIndex: drvIdx }
    );
    expect(cancelMsg.generation).toBeGreaterThan(genBeforeYield);
    expect(cancelMsg.reason).toBe("Presenter typed in search box");

    const manualState = await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.status === "manual",
      { fromIndex: compIdx }
    );
    expect(manualState.state.status).toBe("manual");
    expect(manualState.state.holdReason).toBe("Presenter typed in search box");
    expect(manualState.state.generation).toBe(cancelMsg.generation);
  });

  it("supports POST /api/pack/load, live beat arg edits, and LOCAL_STT_URL proxying", async () => {
    const hub = await startTestHub(null);
    expect(hub.getState().pack).toBeNull();

    const companion = await connectCompanion(hub);
    const driver = await connectDriver(hub, "mock_drv_pack");

    await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.activeDriver?.driverId === "mock_drv_pack"
    );

    const beforeLoad = companion.received.length;
    const loadRes = await fetch(`${hub.url}/api/pack/load`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pack: createFixturePack() }),
    });
    expect(loadRes.status).toBe(200);

    await companion.waitFor(
      (m): m is Extract<HubToCompanionMessage, { type: "hub:state" }> =>
        m.type === "hub:state" && m.state.pack?.packId === "acme_analytics",
      { fromIndex: beforeLoad }
    );

    // Edit beat arg live and run beat directly
    companion.send({
      type: "companion:edit_beat_arg",
      beatId: "beat_search_brand",
      callIndex: 0,
      argName: "query",
      value: "Halftone Coffee",
    });
    companion.send({
      type: "companion:run_beat",
      beatId: "beat_search_brand",
    });

    const execMsg = await driver.waitFor(
      (m): m is Extract<HubToDriverMessage, { type: "driver:execute_function" }> =>
        m.type === "driver:execute_function"
    );
    expect(execMsg.steps[0].value).toBe("Halftone Coffee");

    // Verify LOCAL_STT_URL forwarding returns { text }
    const sttServer = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ text: "How does RLS work?" }));
    });
    await new Promise<void>((resolve) => sttServer.listen(0, "127.0.0.1", resolve));
    const sttPort = (sttServer.address() as AddressInfo).port;
    const prevStt = process.env.LOCAL_STT_URL;
    process.env.LOCAL_STT_URL = `http://127.0.0.1:${sttPort}/transcribe`;

    try {
      const sttRes = await fetch(`${hub.url}/api/stt/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "audio/webm" },
        body: new Uint8Array([10, 20, 30, 40]),
      });
      expect(sttRes.status).toBe(200);
      const sttBody = (await sttRes.json()) as { text: string };
      expect(sttBody.text).toBe("How does RLS work?");
    } finally {
      if (prevStt === undefined) {
        delete process.env.LOCAL_STT_URL;
      } else {
        process.env.LOCAL_STT_URL = prevStt;
      }
      await new Promise<void>((resolve) => sttServer.close(() => resolve()));
    }
  });

  it("QAEngine refines answers via OpenAI-compatible endpoint while preserving citations and falls back cleanly on error", async () => {
    const pack = createFixturePack();
    const mockOpenAi = createServer((req, res) => {
      if (req.url === "/ok/chat/completions") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    answerBullets: [
                      "RLS isolates tenants at query time via signed session tokens.",
                      "Tokens bind acme_tenant_id and acme_brand_ids to prevent cross-tenant reads.",
                    ],
                    spokenSummary:
                      "Row-level security binds tenant and brand IDs in signed session tokens so tenants never see each other's data.",
                  }),
                },
              },
            ],
          })
        );
        return;
      }
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "upstream failure" }));
    });

    await new Promise<void>((resolve) => mockOpenAi.listen(0, "127.0.0.1", resolve));
    const port = (mockOpenAi.address() as AddressInfo).port;

    try {
      const refinedEngine = new QAEngine(pack.knowledge, {
        apiKey: "test-key",
        baseUrl: `http://127.0.0.1:${port}/ok`,
        timeoutMs: 2000,
      });
      const refined = await refinedEngine.answer("How does RLS work?", "manual");
      expect(refined).not.toBeNull();
      expect(refined!.answerBullets[0]).toContain("signed session tokens");
      expect(refined!.spokenSummary).toContain("Row-level security");
      expect(refined!.citations[0].filePath).toBe("docs/security.md");
      expect(refined!.citations[0].lineStart).toBe(12);

      const fallbackEngine = new QAEngine(pack.knowledge, {
        apiKey: "test-key",
        baseUrl: `http://127.0.0.1:${port}/fail`,
        timeoutMs: 2000,
      });
      const fallback = await fallbackEngine.answer("How does RLS work?", "manual");
      expect(fallback).not.toBeNull();
      expect(fallback!.citations[0].filePath).toBe("docs/security.md");
      expect(fallback!.answerBullets.length).toBeGreaterThan(0);
    } finally {
      await new Promise<void>((resolve) => mockOpenAi.close(() => resolve()));
    }
  });
});
