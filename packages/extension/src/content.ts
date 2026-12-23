import { cancelActiveExecution, executeFunction, observePage } from "./executor.js";
import { isElementVisible } from "./locators.js";
import type {
  BackgroundToContentMessage,
  ContentToBackgroundMessage,
  ExecuteFunctionResponse,
  ObserveResponse,
  PingResponse,
} from "./messages.js";
import { clearHighlight, showSpotlight } from "./spotlight.js";

declare global {
  interface Window {
    __DEMO_TWIN_CONTENT_READY__?: boolean;
  }
}

function sendManualYieldToBackground(reason: string, occurrenceId: string): void {
  const payload: ContentToBackgroundMessage = {
    type: "MANUAL_YIELD",
    occurrenceId,
    reason,
    timestamp: new Date().toISOString(),
  };
  try {
    chrome.runtime.sendMessage(payload).catch(() => {
      // Ignore transient service worker wakeup errors
    });
  } catch {
    // Extension context invalidated
  }
}

function pickSpotlightTestElement(): HTMLElement | SVGElement | null {
  const selectors = ["[data-ui]", "h1", "h2", 'input:not([type="hidden"])', "button", "main", "header"];
  for (const selector of selectors) {
    const candidates = Array.from(document.querySelectorAll(selector));
    for (const el of candidates) {
      if (isElementVisible(el)) return el;
    }
  }
  return document.body instanceof HTMLElement ? document.body : null;
}

if (!window.__DEMO_TWIN_CONTENT_READY__) {
  window.__DEMO_TWIN_CONTENT_READY__ = true;
  const isTopFrame = window === window.top;

  chrome.runtime.onMessage.addListener(
    (
      msg: BackgroundToContentMessage,
      _sender: chrome.runtime.MessageSender,
      sendResponse: (response?: unknown) => void
    ): boolean => {
      if (!msg || typeof msg !== "object" || !("type" in msg)) {
        return false;
      }

      switch (msg.type) {
        case "PING": {
          if (!isTopFrame) return false;
          const resp: PingResponse = {
            ok: true,
            isTopFrame,
            url: window.location.href,
            title: document.title,
          };
          sendResponse(resp);
          return false;
        }

        case "OBSERVE": {
          if (!isTopFrame) return false;
          const resp: ObserveResponse = {
            ok: true,
            observation: observePage(),
          };
          sendResponse(resp);
          return false;
        }

        case "CLEAR_HIGHLIGHT": {
          clearHighlight();
          if (isTopFrame) {
            sendResponse({ ok: true });
          }
          return false;
        }

        case "CANCEL": {
          cancelActiveExecution(msg.reason);
          if (isTopFrame) {
            sendResponse({ ok: true });
          }
          return false;
        }

        case "TEST_SPOTLIGHT": {
          if (!isTopFrame) return false;
          const target = pickSpotlightTestElement();
          if (!target) {
            sendResponse({ ok: false, error: "No visible element found on page" });
            return false;
          }
          target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
          showSpotlight(target, msg.label ?? "Demo Twin Spotlight Active", 4500);
          sendResponse({ ok: true });
          return false;
        }

        case "EXECUTE_FUNCTION": {
          if (!isTopFrame || msg.origin !== window.location.origin) return false;
          void executeFunction(
            {
              occurrenceId: msg.occurrenceId,
              generation: msg.generation,
              functionId: msg.functionId,
              beatId: msg.beatId,
              steps: msg.steps,
            },
            {
              onManualYield: (reason) => sendManualYieldToBackground(reason, msg.occurrenceId),
            }
          ).then((result) => {
            const resp: ExecuteFunctionResponse = {
              receipt: result.receipt,
            };
            sendResponse(resp);
          });
          return true; // keep channel open for async response
        }

        default:
          return false;
      }
    }
  );
}
