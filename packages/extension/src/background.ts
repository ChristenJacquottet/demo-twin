import type { ActionReceipt, DriverToHubMessage, HubToDriverMessage } from "@demo-twin/core";
import type {
  BackgroundToContentMessage,
  ContentToBackgroundMessage,
  ExecuteFunctionResponse,
  ExtensionStatusResponse,
  ObserveResponse,
  PopupToBackgroundMessage,
  TabSummary,
} from "./messages.js";

const DEFAULT_HUB_URL = "ws://127.0.0.1:4777/ws?role=driver&kind=extension";
const STORAGE_KEYS = {
  hubUrl: "hubUrl",
  attachedTabId: "attachedTabId",
  driverId: "driverId",
} as const;

let hubUrl = DEFAULT_HUB_URL;
let attachedTabId: number | null = null;
let driverId = `ext_${crypto.randomUUID().slice(0, 8)}`;
let attachedOrigin: string | null = null;

let ws: WebSocket | null = null;
let connectionState: "connected" | "connecting" | "disconnected" = "disconnected";
let lastError: string | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let reconnectDelayMs = 500;
let latestCancelledGeneration = 0;

function normalizeHubUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_HUB_URL;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:") parsed.protocol = "ws:";
    if (parsed.protocol === "https:") parsed.protocol = "wss:";
    if (!parsed.pathname || parsed.pathname === "/") {
      parsed.pathname = "/ws";
    }
    if (!parsed.searchParams.has("role")) {
      parsed.searchParams.set("role", "driver");
    }
    if (!parsed.searchParams.has("kind")) {
      parsed.searchParams.set("kind", "extension");
    }
    if (!["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) || parsed.protocol !== "ws:")
      return DEFAULT_HUB_URL;
    return parsed.toString();
  } catch {
    return DEFAULT_HUB_URL;
  }
}

function isAttachableUrl(url?: string): url is string {
  return typeof url === "string" && (url.startsWith("http://") || url.startsWith("https://"));
}

function toTabSummary(tab: chrome.tabs.Tab | null | undefined): TabSummary | null {
  if (!tab || tab.id === undefined) return null;
  const url = tab.url ?? "";
  return {
    id: tab.id,
    url,
    title: tab.title ?? url ?? "Untitled Tab",
    attachable: isAttachableUrl(url),
  };
}

function updateBadge(): void {
  try {
    if (connectionState === "connected" && attachedTabId !== null) {
      void chrome.action.setBadgeText({ text: "ON" });
      void chrome.action.setBadgeBackgroundColor({ color: "#10b981" });
    } else if (connectionState === "connected") {
      void chrome.action.setBadgeText({ text: "WS" });
      void chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" });
    } else {
      void chrome.action.setBadgeText({ text: "" });
    }
  } catch {
    // Ignore in environments where badge API is unavailable
  }
}

async function persistAttachedTabId(tabId: number | null, origin: string | null = null): Promise<void> {
  if (attachedTabId !== null && tabId !== attachedTabId) {
    void chrome.tabs
      .sendMessage(
        attachedTabId,
        { type: "CANCEL", generation: latestCancelledGeneration, reason: "Tab detached" },
        { frameId: 0 }
      )
      .catch(() => {});
    disconnectSocket();
  }
  attachedOrigin = origin;
  attachedTabId = tabId;
  try {
    if (tabId === null) {
      await chrome.storage.session.remove(["attachedOrigin", "attachedTabId"]);
    } else {
      await chrome.storage.session.set({ attachedOrigin, attachedTabId: tabId });
    }
  } catch {
    // Ignore storage write errors
  }
  updateBadge();
}

async function hydrateState(): Promise<void> {
  try {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.hubUrl,
      STORAGE_KEYS.attachedTabId,
      STORAGE_KEYS.driverId,
    ]);

    if (typeof stored[STORAGE_KEYS.hubUrl] === "string" && stored[STORAGE_KEYS.hubUrl].trim()) {
      hubUrl = normalizeHubUrl(stored[STORAGE_KEYS.hubUrl]);
    } else {
      hubUrl = DEFAULT_HUB_URL;
      await chrome.storage.local.set({ [STORAGE_KEYS.hubUrl]: hubUrl });
    }

    if (typeof stored[STORAGE_KEYS.driverId] === "string" && stored[STORAGE_KEYS.driverId].trim()) {
      driverId = stored[STORAGE_KEYS.driverId];
    } else {
      await chrome.storage.local.set({ [STORAGE_KEYS.driverId]: driverId });
    }

    const binding = await chrome.storage.session.get(["attachedOrigin", "attachedTabId"]);
    if (typeof binding.attachedTabId === "number" && typeof binding.attachedOrigin === "string") {
      attachedOrigin = binding.attachedOrigin;
      attachedTabId = binding.attachedTabId;
    }
  } catch {
    // Keep defaults if storage fails
  }
  updateBadge();
}

const initPromise = hydrateState();

function sendToHub(msg: DriverToHubMessage): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(msg));
    return true;
  } catch {
    return false;
  }
}

async function getValidAttachedTab(): Promise<chrome.tabs.Tab | null> {
  if (attachedTabId === null) return null;
  try {
    const tab = await chrome.tabs.get(attachedTabId);
    if (
      tab &&
      tab.id !== undefined &&
      isAttachableUrl(tab.url) &&
      new URL(tab.url).origin === attachedOrigin
    ) {
      return tab;
    }
  } catch {
    // Tab no longer exists
  }
  await persistAttachedTabId(null);
  return null;
}

async function announceHello(tab?: chrome.tabs.Tab | null): Promise<void> {
  const resolvedTab = tab === undefined ? await getValidAttachedTab() : tab;
  sendToHub({
    type: "driver:hello",
    driverId,
    kind: "extension",
    ...(resolvedTab?.url ? { tabUrl: resolvedTab.url } : {}),
    ...(resolvedTab?.title ? { tabTitle: resolvedTab.title } : {}),
  });
}

async function installOnBoundTab(tabId: number): Promise<void> {
  if (tabId !== attachedTabId) return;
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ["content.js"] });
}

async function sendTabMessageWithRetry<T>(
  tabId: number,
  msg: BackgroundToContentMessage,
  options?: { frameId?: number; retries?: number; delayMs?: number }
): Promise<T> {
  const retries = options?.retries ?? 5;
  const delayMs = options?.delayMs ?? 200;

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response =
        options?.frameId !== undefined
          ? await chrome.tabs.sendMessage(tabId, msg, { frameId: options.frameId })
          : await chrome.tabs.sendMessage(tabId, msg);
      return response as T;
    } catch (err) {
      lastErr = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      const isTransient =
        errMsg.includes("Receiving end does not exist") ||
        errMsg.includes("Could not establish connection");
      if (!isTransient || attempt === retries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

async function observeAndReport(tabId?: number): Promise<void> {
  const targetTab =
    tabId !== undefined ? ({ id: tabId } as chrome.tabs.Tab) : await getValidAttachedTab();
  if (!targetTab?.id) return;

  try {
    const resp = await sendTabMessageWithRetry<ObserveResponse>(
      targetTab.id,
      { type: "OBSERVE" },
      { frameId: 0, retries: 3, delayMs: 180 }
    );
    if (resp?.ok && resp.observation) {
      sendToHub({
        type: "driver:observation",
        driverId,
        observation: resp.observation,
      });
    }
  } catch {
    // Tab may still be loading or not injectable
  }
}

function makeFallbackReceipt(
  msg: Extract<HubToDriverMessage, { type: "driver:execute_function" }>,
  status: ActionReceipt["status"],
  error: string,
  startedAt: string,
  startMs: number
): ActionReceipt {
  return {
    receiptId: `rcpt_${crypto.randomUUID().slice(0, 8)}`,
    occurrenceId: msg.occurrenceId,
    functionId: msg.functionId,
    ...(msg.beatId ? { beatId: msg.beatId } : {}),
    status,
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startMs),
    error,
  };
}

async function handleExecuteFunction(
  msg: Extract<HubToDriverMessage, { type: "driver:execute_function" }>
): Promise<void> {
  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  if (msg.generation < latestCancelledGeneration) {
    sendToHub({
      type: "driver:receipt",
      driverId,
      receipt: makeFallbackReceipt(
        msg,
        "cancelled",
        `Stale generation ${msg.generation} (< ${latestCancelledGeneration})`,
        startedAt,
        startMs
      ),
    });
    return;
  }

  // The popup is the sole authority to bind a tab.
  const tab = await getValidAttachedTab();
  if (!tab?.id || !tab.url || (msg.origin && msg.origin !== attachedOrigin)) {
    sendToHub({
      type: "driver:receipt",
      driverId,
      receipt: makeFallbackReceipt(msg, "failed", "Attach the demo tab explicitly", startedAt, startMs),
    });
    return;
  }

  const payload: BackgroundToContentMessage = {
    type: "EXECUTE_FUNCTION",
    origin: new URL(tab.url).origin,
    occurrenceId: msg.occurrenceId,
    generation: msg.generation,
    functionId: msg.functionId,
    beatId: msg.beatId,
    steps: msg.steps,
  };

  try {
    if (msg.generation < latestCancelledGeneration || tab.id !== attachedTabId)
      throw new Error("Action cancelled before dispatch");
    const response = await sendTabMessageWithRetry<ExecuteFunctionResponse>(tab.id, payload, {
      frameId: 0,
      retries: 0,
    });

    const receipt =
      response?.receipt ??
      makeFallbackReceipt(msg, "failed", "Content script returned no receipt", startedAt, startMs);

    sendToHub({
      type: "driver:receipt",
      driverId,
      receipt,
    });

    if (receipt.status === "verified") {
      setTimeout(() => {
        if (tab.id === attachedTabId) void observeAndReport(tab.id);
      }, 150);
    }
  } catch (err) {
    const errText = err instanceof Error ? err.message : String(err);
    sendToHub({
      type: "driver:receipt",
      driverId,
      receipt: makeFallbackReceipt(
        msg,
        "failed",
        `Failed to message tab ${tab.id}: ${errText}`,
        startedAt,
        startMs
      ),
    });
  }
}

async function handleCancel(generation: number, reason: string): Promise<void> {
  latestCancelledGeneration = Math.max(latestCancelledGeneration, generation);
  const tab = await getValidAttachedTab();
  if (!tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, {
      type: "CANCEL",
      generation,
      reason,
    } satisfies BackgroundToContentMessage);
  } catch {
    // Ignore if content script is unavailable
  }
}

async function handleClearHighlight(): Promise<void> {
  const tab = await getValidAttachedTab();
  if (!tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, {
      type: "CLEAR_HIGHLIGHT",
    } satisfies BackgroundToContentMessage);
  } catch {
    // Ignore
  }
}

function handleHubMessage(raw: string): void {
  let msg: HubToDriverMessage;
  try {
    msg = JSON.parse(raw) as HubToDriverMessage;
  } catch {
    return;
  }
  if (!msg || typeof msg !== "object" || !("type" in msg)) return;

  switch (msg.type) {
    case "driver:ping":
      sendToHub({
        type: "driver:pong",
        driverId,
        timestamp: new Date().toISOString(),
      });
      break;
    case "driver:observe":
      void observeAndReport();
      break;
    case "driver:clear_highlight":
      void handleClearHighlight();
      break;
    case "driver:cancel":
      void handleCancel(msg.generation, msg.reason);
      break;
    case "driver:execute_function":
      void handleExecuteFunction(msg);
      break;
  }
}

function clearTimers(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (heartbeatTimer !== null) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer !== null) return;
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(4000, Math.round(reconnectDelayMs * 1.6));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectToHub();
  }, delay);
}

function disconnectSocket(): void {
  clearTimers();
  if (ws) {
    const old = ws;
    ws = null;
    try {
      old.close();
    } catch {
      // ignore
    }
  }
  connectionState = "disconnected";
  updateBadge();
}

async function connectToHub(): Promise<void> {
  await initPromise;
  if (attachedTabId === null || !attachedOrigin) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  clearTimers();
  connectionState = "connecting";
  updateBadge();

  let socket: WebSocket;
  try {
    socket = new WebSocket(hubUrl);
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    connectionState = "disconnected";
    updateBadge();
    scheduleReconnect();
    return;
  }

  ws = socket;

  socket.addEventListener("open", () => {
    if (ws !== socket) return;
    latestCancelledGeneration = 0;
    connectionState = "connected";
    lastError = null;
    reconnectDelayMs = 500;
    updateBadge();

    // Keep MV3 service worker awake while WebSocket is connected
    heartbeatTimer = setInterval(() => {
      sendToHub({
        type: "driver:pong",
        driverId,
        timestamp: new Date().toISOString(),
      });
    }, 20_000);

    void (async () => {
      const tab = await getValidAttachedTab();
      await announceHello(tab);
      if (tab?.id) {
        void observeAndReport(tab.id);
      }
    })();
  });

  socket.addEventListener("message", (event) => {
    if (ws !== socket) return;
    if (typeof event.data === "string") {
      handleHubMessage(event.data);
    }
  });

  socket.addEventListener("error", () => {
    if (ws !== socket) return;
    lastError = `Unable to reach Hub at ${hubUrl}`;
  });

  socket.addEventListener("close", () => {
    if (ws !== socket) return;
    clearTimers();
    ws = null;
    if (attachedTabId !== null)
      void chrome.tabs
        .sendMessage(
          attachedTabId,
          { type: "CANCEL", generation: latestCancelledGeneration, reason: "Hub disconnected" },
          { frameId: 0 }
        )
        .catch(() => {});
    connectionState = "disconnected";
    updateBadge();
    scheduleReconnect();
  });
}

async function buildStatusResponse(): Promise<ExtensionStatusResponse> {
  await initPromise;
  const attachedTab = await getValidAttachedTab();
  let activeTab: chrome.tabs.Tab | null = null;
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    activeTab = tabs[0] ?? null;
  } catch {
    activeTab = null;
  }

  return {
    connected: connectionState === "connected",
    connectionState,
    hubUrl,
    driverId,
    attachedTab: toTabSummary(attachedTab),
    activeTab: toTabSummary(activeTab),
    lastError,
  };
}

// --- Chrome Event Listeners ---

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    await initPromise;
    if (tabId === attachedTabId) {
      await persistAttachedTabId(null);
      await announceHello(null);
    }
  })();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  void (async () => {
    await initPromise;
    if (tabId === attachedTabId) {
      if (!isAttachableUrl(tab.url) || new URL(tab.url).origin !== attachedOrigin) {
        await persistAttachedTabId(null);
        await announceHello(null);
        return;
      }
      if (changeInfo.url || changeInfo.title || changeInfo.status === "complete") {
        if (isAttachableUrl(tab.url)) {
          await announceHello(tab);
          if (changeInfo.status === "complete") {
            await installOnBoundTab(tabId).catch(() => persistAttachedTabId(null));
            if (tabId === attachedTabId) void observeAndReport(tabId);
          }
        }
      }
      return;
    }
  })();
});

// Only the session binding enables a driver connection.
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "session" && changes.attachedTabId) {
    void (async () => {
      const binding = await chrome.storage.session.get(["attachedOrigin", "attachedTabId"]);
      if (attachedTabId === binding.attachedTabId) return;
      attachedTabId = binding.attachedTabId ?? null;
      attachedOrigin = binding.attachedOrigin ?? null;
      const tab = await getValidAttachedTab();
      if (tab?.id) {
        await installOnBoundTab(tab.id);
        await connectToHub();
      } else disconnectSocket();
      await announceHello(tab);
    })();
  }
  if (areaName !== "local") return;
  const hubChange = changes[STORAGE_KEYS.hubUrl];
  if (hubChange && typeof hubChange.newValue === "string") {
    const normalized = normalizeHubUrl(hubChange.newValue);
    if (normalized !== hubUrl) {
      hubUrl = normalized;
      reconnectDelayMs = 500;
      disconnectSocket();
      void connectToHub();
    }
  }
});

chrome.runtime.onMessage.addListener(
  (
    msg: ContentToBackgroundMessage | PopupToBackgroundMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void
  ): boolean => {
    if (!msg || typeof msg !== "object" || !("type" in msg)) {
      return false;
    }

    // Content script -> Background
    if (msg.type === "MANUAL_YIELD") {
      if (_sender.tab?.id !== attachedTabId) return false;
      sendToHub({
        type: "driver:manual_yield",
        occurrenceId: msg.occurrenceId,
        driverId,
        reason: msg.reason,
        timestamp: msg.timestamp,
      });
      sendResponse({ ok: true });
      return false;
    }

    // Popup -> Background
    switch (msg.type) {
      case "GET_STATUS": {
        void buildStatusResponse().then((status) => sendResponse(status));
        return true;
      }

      case "ATTACH_ACTIVE_TAB": {
        void (async () => {
          await initPromise;
          const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          const active = tabs[0];
          if (!active || active.id === undefined || !isAttachableUrl(active.url)) {
            sendResponse({
              ok: false,
              error: "Active tab must be an http:// or https:// page",
              status: await buildStatusResponse(),
            });
            return;
          }
          await persistAttachedTabId(active.id, new URL(active.url).origin);
          try {
            await installOnBoundTab(active.id);
          } catch {
            await persistAttachedTabId(null);
            sendResponse({ ok: false, error: "Cannot access this tab" });
            return;
          }
          await connectToHub();
          await announceHello(active);
          void observeAndReport(active.id);
          sendResponse({
            ok: true,
            status: await buildStatusResponse(),
          });
        })();
        return true;
      }

      case "DETACH": {
        void (async () => {
          await initPromise;
          await persistAttachedTabId(null);
          await announceHello(null);
          sendResponse({
            ok: true,
            status: await buildStatusResponse(),
          });
        })();
        return true;
      }

      case "SET_HUB_URL": {
        void (async () => {
          await initPromise;
          const normalized = normalizeHubUrl(msg.hubUrl);
          hubUrl = normalized;
          reconnectDelayMs = 500;
          await chrome.storage.local.set({ [STORAGE_KEYS.hubUrl]: normalized });
          disconnectSocket();
          void connectToHub();
          sendResponse({
            ok: true,
            status: await buildStatusResponse(),
          });
        })();
        return true;
      }

      case "TEST_SPOTLIGHT": {
        void (async () => {
          await initPromise;
          let tab = await getValidAttachedTab();
          if (!tab) {
            const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
            const active = tabs[0];
            if (active && active.id !== undefined && isAttachableUrl(active.url)) {
              tab = active;
            }
          }
          if (!tab?.id) {
            sendResponse({
              ok: false,
              error: "No HTTP(S) tab available for spotlight test",
            });
            return;
          }
          try {
            const resp = await sendTabMessageWithRetry<{ ok: boolean; error?: string }>(
              tab.id,
              { type: "TEST_SPOTLIGHT", label: "Demo Twin Spotlight Active" },
              { frameId: 0, retries: 2, delayMs: 150 }
            );
            sendResponse(resp ?? { ok: true });
          } catch (err) {
            sendResponse({
              ok: false,
              error:
                err instanceof Error
                  ? `Could not reach page (try refreshing tab): ${err.message}`
                  : "Could not reach page",
            });
          }
        })();
        return true;
      }

      default:
        return false;
    }
  }
);

chrome.runtime.onInstalled.addListener(() => {
  void connectToHub();
});

chrome.runtime.onStartup.addListener(() => {
  void connectToHub();
});

// Boot WebSocket connection immediately when service worker activates
void connectToHub();
