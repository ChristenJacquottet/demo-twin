import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { analyzeRepo } from "../../packages/analyzer/dist/index.js";
import type {
  CompanionToHubMessage,
  HubToCompanionMessage,
} from "../../packages/core/dist/index.js";
import { createDemoTwinHub } from "../../packages/hub/dist/index.js";
import { PlaywrightDriverClient } from "../../packages/runner/dist/index.js";
import { launchLab, attachFixture } from "./browser.js";
import { exercise, CheckFailed } from "./cases.js";
import { startFixture } from "./fixture.js";
import {
  suiteVersion,
  scenarios,
  type Settings,
  type Update,
  type EventLine,
  type Report,
  type Result,
} from "./protocol.js";
import { save } from "./history.js";

export function parseSettings(raw: unknown): Settings {
  if (!raw || typeof raw !== "object") throw Error("Expected settings");
  const { engine, scenario, repeat } = raw as Settings;
  if (
    !["extension", "playwright"].includes(engine) ||
    ![1, 3, 10].includes(repeat) ||
    !(scenario === "all" || scenarios.some((c) => c.id === scenario)) ||
    Object.keys(raw).some((k) => !["scenario", "engine", "repeat"].includes(k))
  )
    throw Error("Invalid lab settings");
  return { engine, scenario, repeat };
}

function reason(message: string) {
  if (/ambiguous/i.test(message)) return "ambiguous target";
  if (/draft preserved/i.test(message)) return "existing draft";
  if (/outcome not observed/i.test(message)) return "outcome missing";
  if (/not found|could not locate/i.test(message)) return "missing target";
  if (/focus|yield/i.test(message)) return "manual input";
  if (/cancel/i.test(message)) return "cancelled";
  return "driver error";
}

export async function run(
  settings: Settings,
  emit: (u: Update) => void,
  signal: AbortSignal,
  frames = false,
) {
  const { engine, scenario, repeat } = parseSettings(settings);
  const cleanups: (() => Promise<void> | void)[] = [];
  const pause = (ms: number) => sleep(ms, undefined, { signal });
  async function wait(
    test: () => boolean | Promise<boolean>,
    label: string,
    ms = 4500,
  ) {
    const limit = performance.now() + ms;
    while (!(await test())) {
      if (performance.now() > limit) throw new CheckFailed(label);
      await pause(18);
    }
  }
  try {
    const fixture = await startFixture();
    cleanups.push(fixture.close);
    const { origin } = fixture;
    const pack = await analyzeRepo({
      repoPath: resolve("fixtures/sample-app"),
      targetUrl: origin,
      offline: true,
    });
    const hub = await createDemoTwinHub({ offline: true, pack, port: 0 });
    cleanups.push(hub.close);
    const sm = hub.stateMachine;
    const client = new WebSocket(hub.wsUrl + "?role=companion");
    cleanups.push(() => client.terminate());
    await once(client, "open");
    const send = (msg: CompanionToHubMessage) =>
      client.send(JSON.stringify(msg));
    const browser = await launchLab(engine);
    cleanups.push(browser.close);
    const { context } = browser;
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(3500);
    await page.goto(origin);
    await page.bringToFront();
    if (engine === "extension") await attachFixture(context, hub.wsUrl, origin);
    else {
      const driver = new PlaywrightDriverClient({
        page,
        hubUrl: hub.wsUrl,
        reconnect: false,
        stepTimeoutMs: 2500,
      });
      cleanups.push(() => driver.close());
      await driver.start();
    }
    await wait(
      () => hub.getState().activeDriver?.tabUrl?.startsWith(origin) === true,
      "Driver binding failed",
      9000,
    );
    const report: Report = {
      version: 1,
      suite: suiteVersion,
      runId: randomUUID(),
      date: new Date().toISOString(),
      engine,
      settings,
      browser: browser.version,
      results: [],
    };
    emit({ type: "begin", report: { ...report, results: [] } });
    for (let trial = 1; trial <= repeat; trial++) {
      for (const { id } of scenarios.filter(
        (c) => scenario === "all" || c.id === scenario,
      )) {
        signal.throwIfAborted();
        emit({ type: "case", id, trial });
        const events: EventLine[] = [];
        const start = performance.now();
        const elapsed = () => Math.round(performance.now() - start);
        function log(
          kind: EventLine["kind"],
          label: string,
          duration?: number,
        ) {
          const event = { ms: elapsed(), kind, label, duration };
          events.push(event);
          emit({ type: "event", event });
        }
        const counts = { audible: 0, dispatches: 0, spoken: 0, receipts: 0 };
        function listen(raw: WebSocket.RawData) {
          const message: HubToCompanionMessage = JSON.parse(raw.toString());
          if (message.type === "hub:spoken_reply") {
            counts.spoken++;
            if (message.reply.shouldSpeak) counts.audible++;
          }
          if (
            message.type === "hub:log" &&
            message.message.startsWith("Dispatched ")
          )
            counts.dispatches++;
          if (message.type === "hub:receipt") {
            counts.receipts++;
            const r = message.receipt;
            const name =
              pack.functions.find((f) => f.id === r.functionId)?.id ??
              "unregistered";
            log(
              "receipt",
              name +
                " · " +
                r.status +
                (r.error ? " · " + reason(r.error) : ""),
              Math.round(r.durationMs),
            );
          }
        }
        const frame = async () => {
          if (
            frames &&
            !["stale", "phrases", "unknown"].includes(id) &&
            !signal.aborted
          ) {
            const jpeg = await page.screenshot({
              type: "jpeg",
              quality: 66,
              timeout: 2500,
            });
            emit({ type: "frame", jpeg: jpeg.toString("base64") });
          }
        };
        let ok = false;
        try {
          const previous = sm.runId;
          send({ type: "companion:reset_run" });
          await wait(() => sm.runId !== previous, "Hub reset timed out");
          const path = ["missing", "duplicate", "frames", "inert"].includes(id)
            ? "/" + id
            : id === "slow" || id === "reset"
              ? "/?slow"
              : "/";
          await page.goto(origin + path);
          if (engine === "extension") {
            const sw = context.serviceWorkers()[0];
            await wait(
              () =>
                sw.evaluate(async () => {
                  const { attachedTabId } =
                    await chrome.storage.session.get("attachedTabId");
                  if (!attachedTabId) return false;
                  return chrome.tabs
                    .sendMessage(
                      attachedTabId,
                      { type: "PING" },
                      { frameId: 0 },
                    )
                    .then(
                      (r) => Boolean(r?.ok),
                      () => false,
                    );
                }),
              "Extension unavailable in fresh document",
            );
          }
          send({ type: "companion:start_run" });
          await wait(() => sm.status === "armed", "Unable to arm");
          client.on("message", listen);
          log("setup", "Fresh fixture · offline Hub armed");
          await frame();
          await exercise(id, {
            page,
            hub,
            pack,
            send,
            log,
            frame,
            wait,
            pause,
            counts,
          });
          if (id !== "reset")
            await wait(
              () => counts.receipts === sm.receipts.length,
              "Receipt stream did not settle",
            );
          ok = true;
        } catch (error) {
          signal.throwIfAborted();
          log(
            "error",
            error instanceof CheckFailed
              ? error.message
              : error instanceof Error && error.name === "TimeoutError"
                ? "Browser timed out during setup or observation"
                : "Unexpected scenario error",
          );
          if (process.env.LAB_DEBUG)
            console.error(error, sm.receipts[0]?.error);
        } finally {
          client.off("message", listen);
        }
        await frame().catch(() => {});
        const result: Result = { id, trial, ok, duration: elapsed(), events };
        report.results.push(result);
        emit({ type: "result", result });
      }
    }
    signal.throwIfAborted();
    const path = await save(report);
    emit({ type: "done", runId: report.runId });
    return { report, path };
  } finally {
    for (const close of cleanups.reverse())
      try {
        await close();
      } catch {
        /* Keep closing other resources. */
      }
  }
}
