import type { ExtensionStatusResponse, PopupToBackgroundMessage } from "./messages.js";

const hubStatusDot = document.getElementById("hubStatusDot") as HTMLSpanElement;
const hubStatusText = document.getElementById("hubStatusText") as HTMLSpanElement;
const attachedTitle = document.getElementById("attachedTitle") as HTMLDivElement;
const attachedUrl = document.getElementById("attachedUrl") as HTMLDivElement;
const attachBtn = document.getElementById("attachBtn") as HTMLButtonElement;
const detachBtn = document.getElementById("detachBtn") as HTMLButtonElement;
const hubUrlInput = document.getElementById("hubUrlInput") as HTMLInputElement;
const saveHubBtn = document.getElementById("saveHubBtn") as HTMLButtonElement;
const spotlightBtn = document.getElementById("spotlightBtn") as HTMLButtonElement;
const driverIdText = document.getElementById("driverIdText") as HTMLSpanElement;
const feedbackText = document.getElementById("feedbackText") as HTMLDivElement;

let userEditedUrl = false;

function setFeedback(text: string, kind: "info" | "ok" | "err" = "info"): void {
  feedbackText.textContent = text;
  feedbackText.className = kind === "info" ? "feedback" : `feedback ${kind}`;
}

async function sendBg<T>(msg: PopupToBackgroundMessage): Promise<T> {
  return (await chrome.runtime.sendMessage(msg)) as T;
}

function renderStatus(status: ExtensionStatusResponse): void {
  hubStatusDot.className = "status-dot";
  if (status.connectionState === "connected") {
    hubStatusDot.classList.add("connected");
    hubStatusText.textContent = "Hub Connected";
  } else if (status.connectionState === "connecting") {
    hubStatusDot.classList.add("connecting");
    hubStatusText.textContent = "Connecting…";
  } else {
    hubStatusText.textContent = "Disconnected";
  }

  driverIdText.textContent = status.driverId;

  if (!userEditedUrl) {
    hubUrlInput.value = status.hubUrl;
  }

  if (status.attachedTab) {
    attachedTitle.textContent = status.attachedTab.title || "Attached Tab";
    attachedUrl.textContent = status.attachedTab.url;
    const isSameAsActive =
      status.activeTab !== null && status.activeTab.id === status.attachedTab.id;

    detachBtn.style.display = "inline-block";
    if (isSameAsActive) {
      attachBtn.style.display = "none";
    } else {
      attachBtn.style.display = "inline-block";
      attachBtn.textContent = "Switch to This Tab";
      attachBtn.disabled = !(status.activeTab?.attachable ?? false);
    }
  } else {
    attachedTitle.textContent = "No tab attached";
    attachedUrl.textContent =
      status.activeTab && status.activeTab.attachable
        ? `Ready to attach: ${status.activeTab.url}`
        : "Open an http:// or https:// demo tab";
    attachBtn.style.display = "inline-block";
    attachBtn.textContent = "Attach This Tab";
    attachBtn.disabled = !(status.activeTab?.attachable ?? false);
    detachBtn.style.display = "none";
  }

  if (status.lastError && status.connectionState !== "connected") {
    setFeedback(status.lastError, "err");
  }
}

async function refreshStatus(): Promise<void> {
  try {
    const status = await sendBg<ExtensionStatusResponse>({ type: "GET_STATUS" });
    renderStatus(status);
  } catch (err) {
    setFeedback(err instanceof Error ? err.message : "Unable to read status", "err");
  }
}

hubUrlInput.addEventListener("input", () => {
  userEditedUrl = true;
});

attachBtn.addEventListener("click", async () => {
  setFeedback("Attaching active tab…");
  const resp = await sendBg<{
    ok: boolean;
    error?: string;
    status: ExtensionStatusResponse;
  }>({ type: "ATTACH_ACTIVE_TAB" });
  renderStatus(resp.status);
  if (resp.ok) {
    setFeedback("Attached to current tab.", "ok");
  } else {
    setFeedback(resp.error ?? "Could not attach tab.", "err");
  }
});

detachBtn.addEventListener("click", async () => {
  const resp = await sendBg<{
    ok: boolean;
    status: ExtensionStatusResponse;
  }>({ type: "DETACH" });
  renderStatus(resp.status);
  setFeedback("Detached from tab.");
});

saveHubBtn.addEventListener("click", async () => {
  const nextUrl = hubUrlInput.value.trim();
  if (!nextUrl) {
    setFeedback("Enter a valid ws:// or wss:// URL.", "err");
    return;
  }
  userEditedUrl = false;
  setFeedback("Saving Hub URL and reconnecting…");
  const resp = await sendBg<{
    ok: boolean;
    status: ExtensionStatusResponse;
  }>({ type: "SET_HUB_URL", hubUrl: nextUrl });
  renderStatus(resp.status);
  setFeedback("Hub URL saved. Reconnecting…", "ok");
  window.setTimeout(() => void refreshStatus(), 700);
});

spotlightBtn.addEventListener("click", async () => {
  spotlightBtn.disabled = true;
  setFeedback("Triggering UI spotlight…");
  try {
    const resp = await sendBg<{ ok: boolean; error?: string }>({ type: "TEST_SPOTLIGHT" });
    if (resp.ok) {
      setFeedback("Spotlight displayed on demo tab!", "ok");
    } else {
      setFeedback(resp.error ?? "Spotlight failed.", "err");
    }
  } catch (err) {
    setFeedback(err instanceof Error ? err.message : "Spotlight failed.", "err");
  } finally {
    spotlightBtn.disabled = false;
  }
});

void refreshStatus();
window.setInterval(() => void refreshStatus(), 2000);
