import type {
  ActionReceipt,
  ActionStep,
  Beat,
  DemoPack,
  Flashcard,
  PageObservation,
  RunStatus,
  TranscriptEvent,
} from "./schemas.js";

export interface DriverInfo {
  driverId: string;
  kind: "extension" | "playwright" | "mock";
  tabUrl?: string;
  tabTitle?: string;
  connectedAt: string;
}

export interface HubStateSnapshot {
  runId: string;
  status: RunStatus;
  generation: number;
  pack: DemoPack | null;
  currentBeatIndex: number;
  armedBeat: Beat | null;
  completedBeatIds: string[];
  voiceMuted: boolean;
  realtimeMode: "openai" | "mock";
  localSttConfigured: boolean;
  budget?: import("./spending.js").SpendSnapshot;
  activeDriver: DriverInfo | null;
  lastObservation: PageObservation | null;
  holdReason: string | null;
  recentReceipts: ActionReceipt[];
  flashcards: Flashcard[];
  recentTranscripts: TranscriptEvent[];
}

export interface SpokenReplyEvent {
  id: string;
  text: string;
  reason: "hey_twin_qa" | "hey_twin_command" | "blanking_assist";
  shouldSpeak: boolean;
  timestamp: string;
}

/** Messages sent from a Driver (Chrome Extension / Playwright) to Hub */
export type DriverToHubMessage =
  | {
      type: "driver:hello";
      driverId: string;
      kind: "extension" | "playwright" | "mock";
      tabUrl?: string;
      tabTitle?: string;
    }
  | {
      type: "driver:observation";
      driverId: string;
      observation: PageObservation;
    }
  | {
      type: "driver:receipt";
      driverId: string;
      receipt: ActionReceipt;
    }
  | {
      type: "driver:manual_yield";
      occurrenceId?: string;
      driverId: string;
      reason: string;
      timestamp: string;
    }
  | {
      type: "driver:pong";
      driverId: string;
      timestamp: string;
    };

/** Messages sent from Hub to a Driver */
export type HubToDriverMessage =
  | {
      type: "driver:execute_function";
      origin?: string;
      occurrenceId: string;
      generation: number;
      functionId: string;
      beatId?: string;
      steps: ActionStep[];
    }
  | {
      type: "driver:clear_highlight";
    }
  | {
      type: "driver:cancel";
      generation: number;
      reason: string;
    }
  | {
      type: "driver:observe";
    }
  | {
      type: "driver:ping";
    };

/** Messages sent from 2nd-Monitor Companion UI to Hub */
export type CompanionToHubMessage =
  | { type: "companion:hello" }
  | { type: "companion:transcript"; event: TranscriptEvent }
  | { type: "companion:run_next" }
  | { type: "companion:run_beat"; beatId: string }
  | { type: "companion:skip" }
  | { type: "companion:jump"; beatIndex: number }
  | { type: "companion:hold"; reason?: string }
  | { type: "companion:resume" }
  | { type: "companion:set_voice_muted"; muted: boolean }
  | {
      type: "companion:edit_beat_arg";
      beatId: string;
      callIndex: number;
      argName: string;
      value: string;
    }
  | {
      type: "companion:run_function";
      functionId: string;
      args?: Record<string, string | number | boolean>;
    }
  | { type: "companion:ask_qa"; question: string; source?: "manual" | "meeting" | "mic" }
  | { type: "companion:clear_highlight" }
  | { type: "companion:reset_run" }
  | { type: "companion:start_run" };

/** Messages sent from Hub to Companion UI */
export type HubToCompanionMessage =
  | { type: "hub:state"; state: HubStateSnapshot }
  | { type: "hub:transcript"; event: TranscriptEvent }
  | { type: "hub:receipt"; receipt: ActionReceipt }
  | { type: "hub:flashcard"; flashcard: Flashcard }
  | { type: "hub:spoken_reply"; reply: SpokenReplyEvent }
  | { type: "hub:log"; level: "info" | "warn" | "error"; message: string; timestamp: string };
