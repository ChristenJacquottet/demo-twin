import { randomUUID } from "node:crypto";
import type {
  ActionReceipt,
  ActionStep,
  Beat,
  DemoPack,
  Flashcard,
  RunStatus,
  TranscriptEvent,
  UIFunction,
} from "./schemas.js";
import { outcomeSteps, resolveFunctionSteps } from "./schemas.js";
import {
  detectQuestion,
  matchArmedBeat,
  normalizeText,
  parseWakeCommand,
  type DirectCommand,
} from "./matcher.js";

export interface DispatchIntent {
  occurrenceId: string;
  generation: number;
  functionId: string;
  beatId?: string;
  steps: ActionStep[];
  reason: string;
}

export type StateMachineEffect =
  | { type: "dispatch"; intent: DispatchIntent }
  | { type: "cancel_driver"; generation: number; reason: string }
  | { type: "clear_highlight" }
  | {
      type: "generate_flashcard";
      question: string;
      source: Flashcard["source"];
      speakAloud: boolean;
      reason: "hey_twin_qa" | "blanking_assist" | "passive_qa";
    }
  | { type: "spoken_ack"; text: string; reason: "hey_twin_command" }
  | { type: "log"; level: "info" | "warn" | "error"; message: string };

/**
 * Deterministic local execution engine for Demo Twin.
 * Owns run state, beat progression, cancellation generation, dedupe, and control priority.
 */
export class DemoStateMachine {
  public runId: string;
  public status: RunStatus = "ready";
  public generation = 1;
  public pack: DemoPack | null = null;
  public currentBeatIndex = 0;
  public completedBeatIds: string[] = [];
  public voiceMuted = false;
  public holdReason: string | null = null;
  public receipts: ActionReceipt[] = [];
  public flashcards: Flashcard[] = [];
  public transcripts: TranscriptEvent[] = [];

  private activeBeatQueue: {
    beatId: string;
    remainingCalls: { functionId: string; args: Record<string, string | number | boolean> }[];
  } | null = null;
  private pending: DispatchIntent | null = null;
  private uncertain = false;
  private physicalMute = false;

  get inFlight(): DispatchIntent | null {
    return this.pending;
  }

  private blocked(message = "Rejoin or start before running an action"): StateMachineEffect[] {
    return [{ type: "log", level: "warn", message }];
  }

  private issue(intent: DispatchIntent): StateMachineEffect[] {
    if (this.pending) return this.blocked("An action is already running");
    if (
      intent.steps.length === 0 ||
      intent.steps.some((s) => [s.value, s.url].some((v) => v?.includes("{{")))
    ) {
      return this.hold("Action has unresolved parameters");
    }
    this.pending = intent;
    this.status = "executing";
    return [{ type: "dispatch", intent }];
  }

  private invalidate(): void {
    if (this.pending?.steps.some((s) => ["click", "pressKey", "navigate"].includes(s.op)))
      this.uncertain = true;
    this.pending = null;
    this.activeBeatQueue = null;
    this.generation++;
  }

  private seenTranscriptIds = new Set<string>();
  private recentQuestions = new Map<string, number>();

  constructor(pack: DemoPack | null = null) {
    this.runId = `run_${randomUUID().slice(0, 8)}`;
    if (pack) {
      this.loadPack(pack);
    }
  }

  loadPack(pack: DemoPack): void {
    // Deep clone so presenter live payload edits never mutate caller references
    this.pack = JSON.parse(JSON.stringify(pack)) as DemoPack;
    this.resetRun();
  }

  resetRun(): void {
    this.runId = `run_${randomUUID().slice(0, 8)}`;
    this.invalidate();
    this.uncertain = false;
    this.flashcards = [];
    this.status = "ready";
    this.currentBeatIndex = 0;
    this.completedBeatIds = [];
    this.holdReason = null;
    this.activeBeatQueue = null;
    this.receipts = [];
    this.transcripts = [];
    this.seenTranscriptIds.clear();
    this.recentQuestions.clear();
  }

  getArmedBeat(): Beat | null {
    if (!this.pack) return null;
    return this.pack.script.beats[this.currentBeatIndex] ?? null;
  }

  findFunction(functionId: string): UIFunction | undefined {
    return this.pack?.functions.find((f) => f.id === functionId);
  }

  start(): StateMachineEffect[] {
    if (this.status !== "ready") return this.blocked();
    if (!this.pack) {
      return [{ type: "log", level: "warn", message: "No demo pack loaded" }];
    }
    this.holdReason = null;
    this.status = this.getArmedBeat() ? "armed" : "ended";
    return [
      {
        type: "log",
        level: "info",
        message: `Run ${this.runId} armed on beat ${this.currentBeatIndex + 1}`,
      },
    ];
  }

  hold(reason = "Presenter pressed Hold"): StateMachineEffect[] {
    this.invalidate();
    this.status = "held";
    this.holdReason = this.uncertain
      ? reason + ". Outcome unknown. Inspect the app before replay."
      : reason;
    return [
      { type: "cancel_driver", generation: this.generation, reason },
      { type: "log", level: "warn", message: `Held: ${reason}` },
    ];
  }

  manualYield(reason = "Presenter started typing or clicking"): StateMachineEffect[] {
    this.invalidate();
    this.status = "manual";
    this.holdReason = reason;
    this.activeBeatQueue = null;
    return [
      { type: "cancel_driver", generation: this.generation, reason },
      { type: "log", level: "warn", message: `Yielded to presenter: ${reason}` },
    ];
  }

  resume(): StateMachineEffect[] {
    if (this.status !== "held" && this.status !== "manual") return this.blocked();
    this.holdReason = this.uncertain
      ? "Inspect the app. Skip this step if it happened, or use Run on the step to retry."
      : null;
    this.status = this.getArmedBeat() ? "armed" : "ended";
    return [{ type: "log", level: "info", message: `Resumed on beat ${this.currentBeatIndex + 1}` }];
  }

  setVoiceMuted(muted: boolean, physical = true): StateMachineEffect[] {
    if (physical) this.physicalMute = muted;
    if (!muted && this.physicalMute) return this.blocked("Unmute with the presenter controls");
    this.voiceMuted = muted;
    return [
      {
        type: "log",
        level: "info",
        message: muted ? "Voice replies muted" : "Voice replies unmuted",
      },
    ];
  }

  skip(): StateMachineEffect[] {
    if (this.status === "held" || this.status === "manual" || this.pending) return this.blocked();
    this.uncertain = false;
    if (!this.pack) return [];
    this.invalidate();
    this.holdReason = null;
    this.activeBeatQueue = null;
    this.currentBeatIndex = Math.min(this.currentBeatIndex + 1, this.pack.script.beats.length);
    this.status = this.getArmedBeat() ? "armed" : "ended";
    return [
      { type: "cancel_driver", generation: this.generation, reason: "Skipped beat" },
      { type: "log", level: "info", message: `Skipped to beat ${this.currentBeatIndex + 1}` },
    ];
  }

  jumpTo(beatIndex: number): StateMachineEffect[] {
    if (this.status === "held" || this.status === "manual" || this.pending) return this.blocked();
    this.uncertain = false;
    if (!this.pack) return [];
    const clamped = Math.max(0, Math.min(beatIndex, this.pack.script.beats.length - 1));
    this.invalidate();
    this.activeBeatQueue = null;
    this.currentBeatIndex = clamped;
    this.holdReason = null;
    this.status = this.getArmedBeat() ? "armed" : "ended";
    return [
      { type: "cancel_driver", generation: this.generation, reason: `Jumped to beat ${clamped + 1}` },
      {
        type: "log",
        level: "info",
        message: `Jumped to beat ${clamped + 1}: ${this.getArmedBeat()?.title ?? ""}`,
      },
    ];
  }

  editBeatArg(beatId: string, callIndex: number, argName: string, value: string): StateMachineEffect[] {
    if (!this.pack) return [];
    const beat = this.pack.script.beats.find((b) => b.id === beatId);
    if (!beat || !beat.functionCalls[callIndex]) {
      return [{ type: "log", level: "warn", message: `Beat/call not found: ${beatId}[${callIndex}]` }];
    }
    beat.functionCalls[callIndex].args[argName] = value;
    return [
      {
        type: "log",
        level: "info",
        message: `Updated ${beat.title} → ${argName} = "${value}"`,
      },
    ];
  }

  runNext(): StateMachineEffect[] {
    if (this.status !== "armed" || this.pending || this.uncertain)
      return this.blocked("Start or rejoin first. Review any uncertain action before explicit replay.");
    const beat = this.getArmedBeat();
    if (!beat) {
      this.status = "ended";
      return [{ type: "log", level: "info", message: "All demo beats completed" }];
    }
    return this.executeBeat(beat, "presenter_run_next");
  }

  runBeatById(beatId: string): StateMachineEffect[] {
    if (this.pending || this.status === "held" || this.status === "manual") return this.blocked();
    if (!this.pack) return [];
    const idx = this.pack.script.beats.findIndex((b) => b.id === beatId);
    if (idx === -1) {
      return [{ type: "log", level: "warn", message: `Beat not found: ${beatId}` }];
    }
    this.uncertain = false;
    this.currentBeatIndex = idx;
    return this.executeBeat(this.pack.script.beats[idx], "presenter_run_beat");
  }

  runFunction(
    functionId: string,
    args: Record<string, string | number | boolean> = {},
    reason = "direct_function"
  ): StateMachineEffect[] {
    const fn = this.findFunction(functionId);
    if (!fn) {
      return [{ type: "log", level: "error", message: `Unknown registered function: ${functionId}` }];
    }
    if (this.pending || this.status !== "armed" || this.uncertain) return this.blocked();
    let steps = resolveFunctionSteps(fn, args);
    if (reason === "hey_twin_fill") {
      const fill = steps.find((s) => s.op === "fill");
      if (!fill) return this.blocked("Select an editable field first");
      steps = [{ ...fill, replace: false }];
    }
    return this.issue({
      occurrenceId: randomUUID(),
      generation: this.generation,
      functionId: fn.id,
      steps,
      reason,
    });
  }

  private executeBeat(beat: Beat, reason: string): StateMachineEffect[] {
    if (!this.pack) return [];
    if (beat.functionCalls.length === 0) {
      this.markBeatCompleted(beat.id);
      return [{ type: "log", level: "info", message: `Completed narration beat: ${beat.title}` }];
    }

    const [firstCall, ...rest] = beat.functionCalls;
    const fn = this.findFunction(firstCall.functionId);
    if (!fn) {
      this.status = "held";
      this.holdReason = `Missing function "${firstCall.functionId}" in pack`;
      return [{ type: "log", level: "error", message: this.holdReason }];
    }

    this.activeBeatQueue = {
      beatId: beat.id,
      remainingCalls: rest,
    };
    this.status = "executing";
    this.holdReason = null;

    const steps = resolveFunctionSteps(fn, firstCall.args);
    if (!rest.length) steps.push(...outcomeSteps(beat));
    return this.issue({
      occurrenceId: randomUUID(),
      generation: this.generation,
      functionId: fn.id,
      beatId: beat.id,
      steps,
      reason,
    });
  }

  handleReceipt(receipt: ActionReceipt): StateMachineEffect[] {
    const issued = this.pending;
    if (
      !issued ||
      issued.occurrenceId !== receipt.occurrenceId ||
      issued.generation !== this.generation ||
      issued.functionId !== receipt.functionId ||
      issued.beatId !== receipt.beatId
    ) {
      return this.blocked("Stale or duplicate receipt ignored");
    }
    this.pending = null;
    const expectedChecks = issued.steps.filter((s) => s.op === "assert").length;
    if (receipt.status === "verified" && expectedChecks && receipt.checked !== expectedChecks) {
      receipt = { ...receipt, status: "failed", error: "Driver did not confirm the required outcome" };
    }
    this.receipts.unshift(receipt);
    if (this.receipts.length > 50) this.receipts.pop();

    if (receipt.status === "yielded") {
      return this.manualYield(receipt.error ?? "Presenter interacted with browser");
    }
    if (receipt.status === "cancelled") {
      return this.hold("Driver cancelled the action");
    }
    if (receipt.status === "failed") {
      this.status = "held";
      this.uncertain = issued.steps.some((s) => s.op === "click" || s.op === "pressKey");
      this.holdReason = receipt.error ?? `Action ${receipt.functionId} failed`;
      this.activeBeatQueue = null;
      return [{ type: "log", level: "error", message: `Held after failure: ${this.holdReason}` }];
    }

    // Verified! Continue multi-call beat queue if any
    if (this.activeBeatQueue && receipt.beatId === this.activeBeatQueue.beatId) {
      const nextCall = this.activeBeatQueue.remainingCalls.shift();
      if (nextCall) {
        const fn = this.findFunction(nextCall.functionId);
        if (!fn) {
          this.status = "held";
          this.holdReason = `Missing function "${nextCall.functionId}"`;
          this.activeBeatQueue = null;
          return [{ type: "log", level: "error", message: this.holdReason }];
        }
        const steps = resolveFunctionSteps(fn, nextCall.args);
        // The field must still contain the authorized payload when the next
        // action begins. A changed draft or missing binding fails closed.
        const filled = issued.steps.find((step) => step.op === "fill");
        if (filled && steps.some((step) => step.op === "click" || step.op === "pressKey")) {
          const field = filled.target?.find((loc) => loc.kind === "dataUi");
          if (!field || filled.value === undefined || receipt.readbackValue !== filled.value) {
            return this.hold("Check the draft before submitting");
          }
          steps.unshift({
            op: "assert",
            check: { dataUi: field.value, value: filled.value, timeoutMs: 100 },
          });
        }
        if (!this.activeBeatQueue.remainingCalls.length)
          steps.push(...outcomeSteps(this.getArmedBeat()));
        return this.issue({
          occurrenceId: randomUUID(),
          generation: this.generation,
          functionId: fn.id,
          beatId: this.activeBeatQueue.beatId,
          steps,
          reason: "beat_substep",
        });
      }

      const completedId = this.activeBeatQueue.beatId;
      this.activeBeatQueue = null;
      this.markBeatCompleted(completedId);
      return [{ type: "log", level: "info", message: `Beat "${completedId}" verified` }];
    }

    // Ad-hoc function completed: return to armed (unless held/manual)
    if (this.status === "executing") {
      this.status = this.getArmedBeat() ? "armed" : "ended";
    }
    return [{ type: "log", level: "info", message: `Function "${receipt.functionId}" verified` }];
  }

  private markBeatCompleted(beatId: string): void {
    if (!this.completedBeatIds.includes(beatId)) {
      this.completedBeatIds.push(beatId);
    }
    if (this.pack && this.getArmedBeat()?.id === beatId) {
      this.currentBeatIndex += 1;
    }
    this.status = this.getArmedBeat() ? "armed" : "ended";
  }

  handleTranscript(event: TranscriptEvent): StateMachineEffect[] {
    if (this.seenTranscriptIds.has(event.id)) {
      return [];
    }
    if (event.isFinal) {
      this.seenTranscriptIds.add(event.id);
    }

    this.transcripts.push(event);
    if (this.transcripts.length > 80) this.transcripts.shift();

    const effects: StateMachineEffect[] = [];

    // SAFETY INVARIANT: Meeting/audience audio is STRICTLY READ-ONLY (Q&A flashcards only, never UI actions!)
    if (event.source === "meeting") {
      if (event.isFinal) {
        const question = detectQuestion(event.text);
        if (question && this.shouldEmitQuestion(question)) {
          effects.push({
            type: "generate_flashcard",
            question,
            source: "meeting",
            speakAloud: false,
            reason: "passive_qa",
          });
        }
      }
      return effects;
    }

    if (!event.isFinal) {
      return effects;
    }

    // Priority 1 & 2: Direct "Hey Twin" command
    const cmd = parseWakeCommand(event.text, this.pack?.functions ?? []);
    if (cmd) {
      if (cmd.kind === "hold") return this.hold("Spoken Hold command");
      const qa = cmd.kind === "help_blanking" || cmd.kind === "spoken_qa";
      if (!qa && cmd.kind !== "mute" && (this.status !== "armed" || this.pending || this.uncertain))
        return this.blocked();
      if (qa && (this.status === "held" || this.status === "manual" || this.status === "ended"))
        return this.blocked();
      return this.applyDirectCommand(cmd);
    }

    // Priority 3: Passive Q&A detection on presenter mic (e.g. repeating an audience question aloud)
    const question = detectQuestion(event.text);
    if (question && this.shouldEmitQuestion(question)) {
      effects.push({
        type: "generate_flashcard",
        question,
        source: "mic",
        speakAloud: false,
        reason: "passive_qa",
      });
    }

    // Priority 4: Armed rehearsed beat (only while armed!)
    if (this.status === "armed" && !this.pending && !this.uncertain) {
      const armed = this.getArmedBeat();
      const match = matchArmedBeat(event.text, armed, event.isFinal);
      if (match.matched && armed) {
        effects.push(
          ...this.executeBeat(armed, `narration_match(${match.confidence}:${match.matchedPhrase ?? ""})`)
        );
      }
    }

    return effects;
  }

  private applyDirectCommand(cmd: DirectCommand): StateMachineEffect[] {
    switch (cmd.kind) {
      case "hold":
        return this.hold("Spoken Hold command");
      case "resume":
        return this.resume();
      case "mute":
        return this.setVoiceMuted(true, false);
      case "unmute":
        return this.setVoiceMuted(false, false);
      case "skip":
        return this.skip();
      case "next":
        return this.runNext();
      case "clear_highlight":
        return [{ type: "clear_highlight" }];
      case "jump": {
        if (!this.pack) return [];
        const normTarget = normalizeText(cmd.targetQuery);
        const idx = this.pack.script.beats.findIndex((b) =>
          normalizeText(`${b.scene} ${b.title} ${b.id}`).includes(normTarget)
        );
        if (idx >= 0) {
          return [
            ...this.jumpTo(idx),
            {
              type: "spoken_ack",
              text: `Jumped to ${this.pack.script.beats[idx].title}.`,
              reason: "hey_twin_command",
            },
          ];
        }
        return [
          {
            type: "log",
            level: "warn",
            message: `Could not find beat matching "${cmd.targetQuery}"`,
          },
        ];
      }
      case "fill": {
        const ids = this.getArmedBeat()?.functionCalls.map((c) => c.functionId) ?? [];
        const targets =
          this.pack?.functions.filter(
            (fn) => ids.includes(fn.id) && fn.steps.some((s) => s.op === "fill")
          ) ?? [];
        if (targets.length !== 1) return this.blocked("Arm one fill target before dictating");
        const target = targets[0];
        return this.runFunction(
          target.id,
          { [target.parameters[0]?.name ?? "text"]: cmd.payload },
          "hey_twin_fill"
        );
      }
      case "highlight": {
        return this.issue({
          occurrenceId: randomUUID(),
          generation: this.generation,
          functionId: "__ad_hoc_highlight__",
          steps: [
            {
              op: "highlight",
              target: [
                { kind: "text", text: cmd.targetQuery },
                { kind: "role", role: "button", name: cmd.targetQuery },
                { kind: "label", text: cmd.targetQuery },
              ],
              label: cmd.targetQuery,
              durationMs: 6000,
            },
          ],
          reason: "hey_twin_highlight",
        });
      }
      case "invoke_function":
        return this.runFunction(cmd.functionId, cmd.args, "hey_twin_function");
      case "help_blanking":
        return [
          {
            type: "generate_flashcard",
            question: cmd.question,
            source: "voice_command",
            speakAloud: !this.voiceMuted,
            reason: "blanking_assist",
          },
        ];
      case "spoken_qa":
        return [
          {
            type: "generate_flashcard",
            question: cmd.question,
            source: "voice_command",
            speakAloud: !this.voiceMuted,
            reason: "hey_twin_qa",
          },
        ];
    }
  }

  addFlashcard(card: Flashcard): void {
    this.flashcards.unshift(card);
    if (this.flashcards.length > 25) this.flashcards.pop();
  }

  private shouldEmitQuestion(question: string): boolean {
    const key = normalizeText(question);
    const now = Date.now();
    const last = this.recentQuestions.get(key);
    if (last && now - last < 15000) {
      return false;
    }
    this.recentQuestions.set(key, now);
    return true;
  }
}
