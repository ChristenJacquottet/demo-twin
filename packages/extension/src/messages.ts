import type { ActionReceipt, ActionStep, PageObservation } from "@demo-twin/core";

/** Messages sent from background service worker to content scripts */
export type BackgroundToContentMessage =
  | {
      type: "EXECUTE_FUNCTION";
      occurrenceId: string;
      generation: number;
      functionId: string;
      beatId?: string;
      steps: ActionStep[];
      origin:string;
    }
  | {
      type: "CANCEL";
      generation: number;
      reason: string;
    }
  | {
      type: "CLEAR_HIGHLIGHT";
    }
  | {
      type: "OBSERVE";
    }
  | {
      type: "PING";
    }
  | {
      type: "TEST_SPOTLIGHT";
      label?: string;
    };

/** Response from content script for EXECUTE_FUNCTION */
export interface ExecuteFunctionResponse {
  receipt?: ActionReceipt;
}

/** Response from content script for PING */
export interface PingResponse {
  ok: true;
  isTopFrame: boolean;
  url: string;
  title: string;
}

/** Response from content script for OBSERVE */
export interface ObserveResponse {
  ok: true;
  observation: PageObservation;
}

/** Messages sent from content script to background service worker */
export type ContentToBackgroundMessage = {
  type: "MANUAL_YIELD";
  occurrenceId:string;
  reason: string;
  timestamp: string;
};

/** Messages sent from popup UI to background service worker */
export type PopupToBackgroundMessage =
  | { type: "GET_STATUS" }
  | { type: "ATTACH_ACTIVE_TAB" }
  | { type: "DETACH" }
  | { type: "SET_HUB_URL"; hubUrl: string }
  | { type: "TEST_SPOTLIGHT" };

export interface TabSummary {
  id: number;
  url: string;
  title: string;
  attachable?: boolean;
}

export interface ExtensionStatusResponse {
  connected: boolean;
  connectionState: "connected" | "connecting" | "disconnected";
  hubUrl: string;
  driverId: string;
  attachedTab: TabSummary | null;
  activeTab: TabSummary | null;
  lastError: string | null;
}
