import { useCallback, useEffect, useRef } from "react";
import type { SpokenReplyEvent } from "@demo-twin/core";
import { useHubConnection } from "./hooks/useHubConnection";
import { useVoiceEngine } from "./hooks/useVoiceEngine";
import { TopBar } from "./components/TopBar";
import { BeatList } from "./components/BeatList";
import { DirectorPanel } from "./components/DirectorPanel";
import { FlashcardsPanel } from "./components/FlashcardsPanel";

function isInteractiveInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

function isFocusableControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "BUTTON" || tag === "A";
}

export function App() {
  const spokenReplyHandlerRef = useRef<(reply: SpokenReplyEvent) => void>(() => {});

  const hub = useHubConnection({
    onSpokenReply: (reply) => {
      spokenReplyHandlerRef.current(reply);
    },
  });

  const voice = useVoiceEngine({
    state: hub.state,
    send: hub.send,
  });

  useEffect(() => {
    spokenReplyHandlerRef.current = voice.handleSpokenReply;
  }, [voice.handleSpokenReply]);

  const status = hub.state?.status ?? "ready";
  const voiceMuted = hub.state?.voiceMuted ?? false;

  const handleStartOrResume = useCallback(() => {
    if (status === "held" || status === "manual") {
      hub.send({ type: "companion:resume" });
    } else if (status === "ended") {
      hub.send({ type: "companion:reset_run" });
      hub.send({ type: "companion:start_run" });
    } else if (status === "ready") {
      hub.send({ type: "companion:start_run" });
    }
  }, [hub, status]);

  const handleRunNext = useCallback(() => {
    hub.send({ type: "companion:run_next" });
  }, [hub]);

  const handleSkip = useCallback(() => {
    hub.send({ type: "companion:skip" });
  }, [hub]);

  const handleHold = useCallback(
    (reason = "Presenter pressed Hold") => {
      voice.bargeIn();
      hub.send({ type: "companion:hold", reason });
    },
    [hub, voice]
  );

  const handleToggleMute = useCallback(() => {
    const nextMuted = !voiceMuted;
    if (nextMuted) {
      voice.bargeIn();
    }
    hub.send({ type: "companion:set_voice_muted", muted: nextMuted });
  }, [hub, voice, voiceMuted]);

  const handleClearHighlight = useCallback(() => {
    hub.send({ type: "companion:clear_highlight" });
  }, [hub]);

  const handleResetRun = useCallback(() => {
    voice.bargeIn();
    hub.send({ type: "companion:reset_run" });
  }, [hub, voice]);

  const handleRunBeat = useCallback(
    (beatId: string) => {
      hub.send({ type: "companion:run_beat", beatId });
    },
    [hub]
  );

  const handleJumpBeat = useCallback(
    (beatIndex: number) => {
      hub.send({ type: "companion:jump", beatIndex });
    },
    [hub]
  );

  const handleEditBeatArg = useCallback(
    (beatId: string, callIndex: number, argName: string, value: string) => {
      hub.send({
        type: "companion:edit_beat_arg",
        beatId,
        callIndex,
        argName,
        value,
      });
    },
    [hub]
  );

  const handleRunFunction = useCallback(
    (functionId: string, args: Record<string, string | number | boolean>) => {
      hub.send({ type: "companion:run_function", functionId, args });
    },
    [hub]
  );

  const handleAskQa = useCallback(
    (question: string) => {
      hub.send({ type: "companion:ask_qa", question, source: "manual" });
    },
    [hub]
  );

  const handleSpeakFlashcard = useCallback(
    (text: string) => {
      voice.speakAloud(text);
    },
    [voice]
  );

  // Global presenter hotkeys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Escape is ALWAYS active as emergency Hold / Stop + Barge-In!
      if (e.key === "Escape") {
        e.preventDefault();
        handleHold("Presenter pressed Escape");
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isInteractiveInput(e.target)) return;

      if (e.code === "Space") {
        if (isFocusableControl(e.target)) return;
        e.preventDefault();
        handleStartOrResume();
        return;
      }

      if (e.key === "ArrowRight") {
        e.preventDefault();
        handleRunNext();
        return;
      }

      if (e.key === "Enter") {
        if (isFocusableControl(e.target)) return;
        e.preventDefault();
        handleRunNext();
        return;
      }

      if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        handleSkip();
        return;
      }

      if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        handleToggleMute();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleHold, handleRunNext, handleSkip, handleStartOrResume, handleToggleMute]);

  return (
    <div className="console-shell">
      <TopBar
        connectionStatus={hub.connectionStatus}
        state={hub.state}
        isSpeaking={voice.isSpeaking}
        onStartOrResume={handleStartOrResume}
        onRunNext={handleRunNext}
        onSkip={handleSkip}
        onHold={() => handleHold("Presenter pressed Hold")}
        onToggleMute={handleToggleMute}
        onClearHighlight={handleClearHighlight}
        onResetRun={handleResetRun}
        onReconnect={hub.reconnect}
      />

      <main className="console-grid">
        <BeatList
          pack={hub.state?.pack ?? null}
          status={status}
          currentBeatIndex={hub.state?.currentBeatIndex ?? 0}
          completedBeatIds={hub.state?.completedBeatIds ?? []}
          onRunBeat={handleRunBeat}
          onJumpBeat={handleJumpBeat}
          onEditBeatArg={handleEditBeatArg}
        />

        <DirectorPanel
          state={hub.state}
          logs={hub.logs}
          voice={voice}
          onRunNext={handleRunNext}
          onResume={() => hub.send({ type: "companion:resume" })}
          onResetRun={handleResetRun}
          onRunFunction={handleRunFunction}
          onClearLogs={hub.clearLogs}
        />

        <FlashcardsPanel
          state={hub.state}
          flashcards={hub.state?.flashcards ?? []}
          lastSpokenReply={hub.lastSpokenReply}
          isSpeaking={voice.isSpeaking}
          onAskQa={handleAskQa}
          onSpeakAloud={handleSpeakFlashcard}
          onBargeIn={voice.bargeIn}
        />
      </main>
    </div>
  );
}
export default App;
