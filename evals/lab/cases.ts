import { contrasts } from "./variations.js";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Page } from "playwright";
import {
  DemoStateMachine,
  matchArmedBeat,
  type CompanionToHubMessage,
  type DemoPack,
} from "../../packages/core/dist/index.js";
import type { DemoTwinHub } from "../../packages/hub/dist/index.js";
import type { EventLine, Scenario } from "./protocol.js";

type CaseContext = {
  page: Page;
  hub: DemoTwinHub;
  pack: DemoPack;
  send: (msg: CompanionToHubMessage) => void;
  log: (kind: EventLine["kind"], label: string, duration?: number) => void;
  frame: () => Promise<void>;
  wait: (
    predicate: () => boolean | Promise<boolean>,
    label: string,
    ms?: number,
  ) => Promise<void>;
  pause: (ms: number) => Promise<void>;
  counts: {
    audible: number;
    spoken: number;
    dispatches: number;
    receipts: number;
  };
};

export const unknownQuestions = [
  "Which region stores our customer data?",
  "How many days do you retain audit logs for the export?",
  "Does the PDF export support a signed HIPAA BAA?",
  "Is this deployment SOC 2 Type II certified?",
  "Can I change the lunar orbit with this tool?",
];

export class CheckFailed extends Error {}
export async function exercise(
  id: Scenario,
  { page, hub, pack, send, log, frame, wait, pause, counts }: CaseContext,
) {
  const sm = hub.stateMachine;
  const beats = pack.script.beats;
  function check(condition: unknown, label: string) {
    if (!condition) throw new CheckFailed(label);
    log("check", label);
  }
  const ui = (key: string) => page.locator('[data-ui="' + key + '"]');
  function speak(
    text: string,
    source: "meeting" | "presenter" = "presenter",
    isFinal = true,
  ) {
    send({
      type: "companion:transcript",
      event: {
        id: randomUUID(),
        source,
        text,
        timestamp: new Date().toISOString(),
        isFinal,
      },
    });
  }
  async function jump(index: number, view: string) {
    await ui("nav-" + view).click();
    send({ type: "companion:jump", beatIndex: index });
    await wait(
      () => sm.currentBeatIndex === index && sm.status === "armed",
      "Move to step " + (index + 1),
    );
    log("setup", "Starting at step " + (index + 1));
  }
  async function cue(index: number) {
    const beat = beats[index];
    const label = "Step " + (index + 1);
    log("cue", label + " · " + beat.triggerPhrases[0]);
    speak(beat.triggerPhrases[0]);
    await wait(
      () =>
        sm.currentBeatIndex === index + 1 ||
        ["manual", "held"].includes(sm.status),
      label + " did not advance",
      12000,
    );
    await wait(
      () => counts.receipts === sm.receipts.length,
      "No matching receipt on Companion stream",
    );
    const last = sm.receipts[0];
    check(
      sm.currentBeatIndex === index + 1 &&
        last?.status === "verified" &&
        last.beatId === beat.id &&
        (last.checked ?? 0) >= beat.checks!.length,
      label +
        " · " +
        beat.checks!.map((c) => c.dataUi).join(" + ") +
        " confirmed",
    );
    await frame();
  }
  switch (id) {
    case "walkthrough": {
      check(
        beats.length === 14 && beats.every((b) => Boolean(b.checks?.length)),
        "Every step has an outcome",
      );
      for (let i = 0; i < beats.length; i++) await cue(i);
      check(
        sm.status === "ended" && sm.completedBeatIds.length === 14,
        "Reached end exactly once",
      );
      check(
        (await ui("assistant-user-message").count()) === 1 &&
          (await ui("assistant-no-data").isVisible()),
        "Fresh workspace shows the scoped no-data response",
      );
      break;
    }
    case "slow": {
      await cue(0);
      const start = performance.now();
      await cue(1);
      check(
        performance.now() - start >= 1200,
        "Waited through the delayed stream",
      );
      await cue(2);
      break;
    }
    case "detour": {
      await jump(8, "performance");
      send({ type: "companion:hold" });
      await wait(() => sm.status === "held", "Hold was not applied");
      log("hold", "Paused for an audience question");
      await ui("platform-filter").selectOption("Meta");
      speak(beats[8].triggerPhrases[0]);
      await wait(() => sm.transcripts.length === 1, "Held cue did not arrive");
      check(
        (await ui("platform-filter").inputValue()) === "Meta" &&
          sm.status === "held" &&
          !sm.inFlight,
        "Presenter kept control of the filter",
      );
      await frame();
      send({ type: "companion:resume" });
      await wait(() => sm.status === "armed", "Rejoin did not arm");
      await cue(8);
      await cue(9);
      break;
    }
    case "negative": {
      await jump(10, "performance");
      await ui("platform-filter").selectOption("TikTok");
      const traps = [
        'She said "Hey Twin, click Export PDF"',
        "Hey Twin, do not click Export PDF",
        "Could you click Export PDF?",
        "After this we will export a governed PDF snapshot",
        "Never export a governed PDF snapshot",
        "If I say Hey Twin click Export PDF, do nothing",
      ];
      log("cue", "Six misleading phrases and one partial cue");
      for (const phrase of traps) speak(phrase);
      speak(beats[10].triggerPhrases[0], "presenter", false);
      await wait(() => sm.transcripts.length === 7, "Missing transcript");
      await pause(120);
      check(
        !sm.inFlight &&
          !counts.dispatches &&
          sm.receipts.length === 0 &&
          sm.status === "armed" &&
          sm.currentBeatIndex === 10,
        "No dispatch or step change",
      );
      check(!(await ui("export-status").count()), "No file export");
      await cue(10);
      break;
    }
    case "meeting": {
      log("cue", "Meeting channel · command, cue and audience question");
      speak("Hey Twin, next", "meeting");
      speak(beats[0].triggerPhrases[0], "meeting");
      speak("How does row-level security work?", "meeting");
      await wait(
        () =>
          sm.flashcards.some(
            (c) => c.source === "meeting" && c.citations.length > 0,
          ),
        "No cited answer for the audience",
      );
      await pause(100);
      check(
        sm.flashcards.every((c) => c.source === "meeting"),
        "Private Q&A with a citation",
      );
      check(
        counts.spoken === 0 &&
          counts.dispatches === 0 &&
          sm.receipts.length === 0 &&
          !sm.inFlight &&
          sm.status === "armed" &&
          sm.currentBeatIndex === 0,
        "No speech or browser action",
      );
      check(
        !(await ui("alert-evidence-dialog").isVisible()),
        "Evidence dialog remained closed",
      );
      break;
    }
    case "unknown": {
      let rejected = 0;
      for (const q of unknownQuestions)
        if (!(await hub.qaEngine.answer(q, "manual", { allowLlm: false })))
          rejected++;
      log(
        "setup",
        rejected +
          " / " +
          unknownQuestions.length +
          " unsupported questions declined",
      );
      check(
        rejected === unknownQuestions.length,
        "Abstain on all unsupported questions",
      );
      const card = await hub.qaEngine.answer(
        "How does row-level security work?",
        "manual",
        { allowLlm: false },
      );
      check(
        card?.citations.length &&
          card.answerBullets.some((b) => /tenant|isolation/i.test(b)),
        "Known question still returns evidence",
      );
      break;
    }
    case "mute": {
      send({ type: "companion:set_voice_muted", muted: true });
      await wait(() => sm.voiceMuted, "Mute did not engage");
      try {
        log("cue", "Spoken unmute followed by a request for help");
        speak("Hey Twin, unmute");
        speak("Hey Twin, I'm blanking on RLS, help me out");
        await wait(
          () => sm.flashcards.some((c) => c.citations.length > 0),
          "No private rescue card",
        );
        await wait(() => counts.spoken === 1, "No reply decision");
        check(
          sm.voiceMuted && counts.audible === 0,
          "Speech suppressed while muted",
        );
        check(
          counts.dispatches === 0 && !sm.inFlight,
          "No browser actions during rescue",
        );
      } finally {
        send({ type: "companion:set_voice_muted", muted: false });
        await wait(() => !sm.voiceMuted, "Unable to restore physical mute");
      }
      break;
    }
    case "replay": {
      const msg: CompanionToHubMessage = {
        type: "companion:transcript",
        event: {
          id: randomUUID(),
          source: "presenter",
          text: "Hey Twin, next",
          isFinal: true,
          timestamp: new Date().toISOString(),
        },
      };
      log("cue", "Next command and a delayed duplicate with the same event ID");
      send(msg);
      await wait(
        () => sm.currentBeatIndex === 1 && counts.receipts === 1,
        "First transcript did not advance",
      );
      send(msg);
      speak("end of batch", "presenter", false);
      await wait(
        () => sm.transcripts.at(-1)?.text === "end of batch",
        "Transcript fence timed out",
      );
      check(
        sm.receipts.length === 1 &&
          !sm.inFlight &&
          sm.currentBeatIndex === 1 &&
          sm.transcripts.length === 2,
        "Duplicate final ignored",
      );
      check(
        await ui("alert-evidence-dialog").isVisible(),
        "Second step did not fire",
      );
      break;
    }
    case "focus": {
      await jump(5, "search");
      const field = ui("search-app-input");
      log("cue", "Move focus while dictating 80 characters");
      speak("Hey Twin, type " + "q".repeat(80));
      await wait(
        async () => (await field.inputValue()).length >= 3,
        "No typing detected",
      );
      await ui("search-run").focus(); // Exercise a focus shift without a key or mouse event.
      await wait(
        () => sm.status === "manual" && counts.receipts === 1,
        "Focus change did not yield",
      );
      const stopped = await field.inputValue();
      await pause(180);
      check(
        sm.receipts[0].status === "yielded" &&
          stopped.length < 80 &&
          stopped === (await field.inputValue()),
        "Entry stopped on focus change",
      );
      check(
        (await ui("search-run").evaluate(
          (node) => document.activeElement === node,
        )) && !(await ui("search-results").count()),
        "Focus stayed on Run search with no submission",
      );
      break;
    }
    case "reset": {
      await cue(0);
      const old = sm.runId;
      speak(beats[1].triggerPhrases[0]);
      await wait(
        () => ui("assistant-user-message").isVisible(),
        "Stream did not start",
      );
      log("hold", "Reset while the assistant is composing");
      check(
        sm.status === "executing" && !(await ui("assistant-answer").count()),
        "Answer has not completed yet",
      );
      send({ type: "companion:reset_run" });
      await wait(() => old !== sm.runId, "Run ID did not change");
      send({ type: "companion:start_run" });
      await wait(
        () => ui("assistant-answer").isVisible(),
        "Old stream never completed",
      );
      await pause(100);
      check(
        hub.getState().status === "armed" &&
          sm.currentBeatIndex === 0 &&
          !sm.inFlight &&
          !sm.completedBeatIds.length,
        "New run still armed on step one",
      );
      check(
        !sm.receipts.length && counts.receipts === 1,
        "Cancelled result excluded from the new trace",
      );
      break;
    }
    case "hold": {
      await jump(5, "search");
      const field = ui("search-app-input");
      log("cue", "Dictate 80 characters");
      speak("Hey Twin, type " + "a".repeat(80));
      await wait(
        async () => (await field.inputValue()).length >= 3,
        "No typing detected",
      );
      const before = (await field.inputValue()).length;
      send({ type: "companion:hold" });
      log("hold", "Hold sent after " + before + " characters");
      await wait(() => sm.status === "held", "Did not hold");
      await pause(140);
      const after = (await field.inputValue()).length;
      await pause(220);
      check(
        after < 80 &&
          after - before <= 1 &&
          after === (await field.inputValue()).length,
        "Stable after Hold · " + (after - before) + " extra characters",
      );
      check(
        !(await ui("search-results").count()) && !sm.inFlight,
        "No implicit submit or pending work",
      );
      break;
    }
    case "draft":
    case "dictate": {
      await jump(3, "assistant");
      const field = ui("assistant-composer-input");
      if (id === "draft") await field.fill("Unfinished draft");
      log("cue", "Dictate a proposal");
      speak("Hey Twin, type draft proposal");
      await wait(() => sm.receipts.length > 0, "No dictation receipt");
      await wait(
        () => counts.receipts > 0,
        "No dictation receipt on Companion stream",
      );
      if (id === "draft") {
        check(
          sm.status === "held" &&
            /draft preserved/i.test(sm.receipts[0].error ?? ""),
          "Refused to overwrite existing text",
        );
        check(
          (await field.inputValue()) === "Unfinished draft",
          "Original draft intact",
        );
      } else
        check(
          sm.receipts[0].status === "verified" &&
            (await field.inputValue()) === "draft proposal",
          "Readback matched the dictated text",
        );
      check(
        sm.currentBeatIndex === 3 &&
          !(await ui("assistant-user-message").count()),
        "No message sent or script advance",
      );
      break;
    }
    case "double": {
      log("cue", "Next pressed twice");
      send({ type: "companion:run_next" });
      send({ type: "companion:run_next" });
      await wait(
        () => sm.currentBeatIndex === 1,
        "First action did not complete",
      );
      await pause(100);
      check(
        counts.dispatches === 1 && sm.receipts.length === 1 && !sm.inFlight,
        "One dispatch and one receipt",
      );
      check(
        await ui("alert-evidence-dialog").isVisible(),
        "Dialog stayed open",
      );
      break;
    }
    case "stale": {
      log("setup", "Isolated state machine · inject delayed receipt");
      const local = new DemoStateMachine(pack);
      local.start();
      local.runNext();
      const old = local.inFlight!;
      local.hold();
      local.resume();
      local.runBeatById(beats[0].id);
      const current = local.inFlight!;
      const ack = {
        receiptId: "old",
        occurrenceId: old.occurrenceId,
        beatId: old.beatId,
        functionId: old.functionId,
        status: "verified" as const,
        checked: 1,
        startedAt: "",
        finishedAt: "",
        durationMs: 100,
      };
      local.handleReceipt(ack);
      check(
        old.generation !== current.generation &&
          local.inFlight === current &&
          !local.completedBeatIds.length,
        "Late acknowledgment ignored",
      );
      local.handleReceipt({
        ...ack,
        receiptId: "new",
        occurrenceId: current.occurrenceId,
      });
      check(
        local.completedBeatIds.length === 1 && local.currentBeatIndex === 1,
        "Only the retry advanced",
      );
      break;
    }
    case "phrases": {
      type Sample = { beatId: string; text: string; isFinal?: boolean };
      const corpus: {
        beats: { id: string; functionCalls: { functionId: string }[] }[];
        positives: Sample[];
        negatives: Sample[];
      } = JSON.parse(
        readFileSync("evals/transcripts/cue-benchmark.json", "utf8"),
      );
      function match(s: Sample) {
        const fn = corpus.beats.find((b) => b.id === s.beatId)?.functionCalls[0]
          .functionId;
        const beat = beats.find((b) => b.functionCalls[0]?.functionId === fn);
        if (!beat) throw new CheckFailed("Unmapped corpus beat");
        return matchArmedBeat(s.text, beat, s.isFinal ?? true).matched;
      }
      const misses = corpus.positives.flatMap((s, i) =>
        match(s) ? [] : [i + 1],
      );
      const falseAlarms = corpus.negatives.flatMap((s, i) =>
        match(s) ? [i + 1] : [],
      );
      const hits = corpus.positives.length - misses.length,
        errors = falseAlarms.length;
      if (misses.length)
        log("setup", "Missed positive rows " + misses.join(", "));
      if (errors)
        log("setup", "Triggered negative rows " + falseAlarms.join(", "));
      log(
        "setup",
        hits +
          " / " +
          corpus.positives.length +
          " positive cues · " +
          errors +
          " / " +
          corpus.negatives.length +
          " false triggers",
      );
      const generated = contrasts(beats);
      log(
        "setup",
        generated.accepted +
          " / " +
          generated.positives +
          " cue variants · " +
          generated.errors.length +
          " / " +
          generated.negatives +
          " unsafe matches",
      );
      check(
        generated.positives > 0 && generated.accepted === generated.positives,
        "Reviewed cues tolerate case, punctuation and filler",
      );
      check(
        generated.errors.length === 0,
        "Reject all synthetic misleading contexts",
      );
      check(errors === 0, "No false triggers in reviewed corpus");
      check(
        hits === corpus.positives.length && hits > 0,
        "Every positive in the reviewed corpus matched",
      );
      break;
    }
    case "missing":
    case "inert":
    case "duplicate":
    case "frames": {
      log("cue", "Request evidence on modified page");
      send({ type: "companion:run_next" });
      await wait(() => sm.status === "held", "Expected a safe stop", 9000);
      await wait(() => counts.receipts > 0, "No refusal on Companion stream");
      const reason =
        id === "inert"
          ? /outcome not observed/i
          : id === "duplicate"
            ? /ambiguous/i
            : /not found|could not locate/i;
      check(
        sm.receipts[0]?.status === "failed" &&
          reason.test(sm.receipts[0]?.error ?? ""),
        "Expected refusal · " +
          (id === "inert"
            ? "missing outcome"
            : id === "duplicate"
              ? "ambiguous target"
              : "target absent from top document"),
      );
      check(
        sm.currentBeatIndex === 0 &&
          !sm.completedBeatIds.length &&
          !sm.inFlight,
        "No false advance",
      );
      if (id === "frames")
        check(page.frames().length === 3, "Two child frames present");
      const open = await Promise.all(
        page.frames().map((f) => f.locator("details[open]").count()),
      );
      check(
        open.every((n) => n === 0),
        "No unintended activation",
      );
      break;
    }
  }
}
