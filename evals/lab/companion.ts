import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import type { Page } from "playwright";
import { analyzeRepo } from "../../packages/analyzer/dist/index.js";
import { DemoStateMachine } from "../../packages/core/dist/index.js";
import { createDemoTwinHub } from "../../packages/hub/dist/index.js";
import { launchChromium, PlaywrightDriverClient } from "../../packages/runner/dist/index.js";
import { checkVoiceChannels } from "./voice-pilot.js";
import { startFixture } from "./fixture.js";

const titles = {
  isolation: "Tenant isolation and row-level security",
  exports: "Export a PDF report",
  retention: "Audit log retention",
  unknown: null,
};
const cases: {
  questions: { topic: keyof typeof titles; question: string }[];
  narration: { text: string; execute: boolean }[];
} = JSON.parse(await readFile("evals/transcripts/presenter-pilot.json", "utf8"));
const marker = "PRIVATE_SAMPLE_42";
const sample = "How long do you keep audit logs?";
const cleanup: (() => Promise<void> | void)[] = [];
let page: Page | undefined;

async function run() {
  // Use real browser audio recording and HTTP multipart forwarding. Stub only
  // the capture device and transcript service. No microphone or cloud service.
  let audioChunks = 0;
  const stt = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    if (body.length > 800 && body.includes("meeting") && body.includes("filename=")) audioChunks++;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ text: sample }));
  });
  stt.listen(0, "127.0.0.1");
  await once(stt, "listening");
  cleanup.push(() => {
    stt.close();
    stt.closeAllConnections();
  });
  process.env.LOCAL_STT_URL = "http://127.0.0.1:" + (stt.address() as AddressInfo).port + "/transcribe";
  process.env.DEMO_TWIN_API_BUDGET_USD = "0";
  process.env.OPENAI_API_KEY = "";
  const fixture = await startFixture();
  cleanup.push(fixture.close);
  const pack = await analyzeRepo({
    repoPath: "fixtures/sample-app",
    targetUrl: fixture.origin,
    offline: true,
  });
  const beat = pack.script.beats.findIndex((b) => b.title === "Click Export PDF");
  assert.ok(beat >= 0);
  for (const { text, execute } of cases.narration) {
    const sm = new DemoStateMachine(pack);
    sm.start();
    sm.jumpTo(beat);
    const effects = sm.handleTranscript({
      id: "pilot",
      text,
      source: "presenter",
      isFinal: true,
      timestamp: new Date().toISOString(),
    });
    const actions = effects.flatMap((e) => (e.type === "dispatch" ? [e.intent.functionId] : []));
    assert.deepEqual(actions, execute ? ["click_export_pdf"] : [], text);
  }
  console.log("Presenter decisions " + cases.narration.length + "/" + cases.narration.length);

  const hub = await createDemoTwinHub({ port: 0, pack, offline: true });
  cleanup.push(hub.close);
  const browser = await launchChromium({ headless: true });
  cleanup.push(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 1512, height: 940 },
    serviceWorkers: "block",
  });
  const errors: string[] = [];
  await context.route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (
      ![fixture.origin, new URL(hub.url).origin].includes(url.origin) ||
      req.postDataBuffer()?.includes(marker) ||
      req.url().includes(marker)
    ) {
      errors.push("Unexpected request to " + url.origin);
      return route.abort();
    }
    return route.continue();
  });
  const target = await context.newPage();
  await target.goto(fixture.origin);
  const driver = new PlaywrightDriverClient({
    page: target,
    hubUrl: hub.wsUrl,
    reconnect: false,
    stepTimeoutMs: 3000,
  });
  cleanup.push(() => driver.close());
  await driver.start();
  const ui = (page = await context.newPage());
  ui.setDefaultTimeout(5000);
  ui.on("pageerror", (e) => errors.push(e.message));
  ui.on("websocket", (ws) =>
    ws.on("framesent", (frame) => {
      if (frame.payload.includes(marker)) errors.push("Private notes left the browser");
    })
  );
  await ui.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const context = new AudioContext();
      const sink = context.createMediaStreamDestination();
      const oscillator = context.createOscillator();
      oscillator.connect(sink);
      oscillator.start();
      return sink.stream;
    };
  });
  const item = (name: string) => ui.locator('[data-ui="' + name + '"]');
  const btn = (name: string) => ui.getByRole("button", { name, exact: true });
  const simulate = async (text: string) => {
    await item("sim-transcript-input").fill(text);
    await item("sim-transcript-send").click();
  };
  const shot = async (name: string) => {
    if (process.argv.includes("--screenshots"))
      await ui.screenshot({ path: ".demo-twin/lab/" + name + ".png" });
  };
  await ui.goto(hub.url);
  await item("budget").getByText("API off", { exact: false }).waitFor();
  assert.equal((await (await ui.request.get(hub.url + "/api/budget")).json()).limit, 0);
  assert.equal(
    (
      await (
        await ui.request.post(hub.url + "/api/realtime/session", { data: { role: "meeting" } })
      ).json()
    ).mode,
    "mock"
  );
  await item("bank-tab").click();
  await btn("Import notes").click();
  await btn("Suggest from repo docs").click();
  await ui
    .getByRole("checkbox", { name: /Row-Level Security/ })
    .first()
    .check();
  await shot("card-suggestions");
  await btn("Add 1 card").click();
  assert.ok((await item("bank-card").innerText()).includes("docs/ARCHITECTURE.md:7"));
  ui.once("dialog", (d) => d.accept());
  await btn("Delete").click();
  await btn("+ New card").click();
  await ui.getByLabel("Question or cue").fill("How does row-level security work?");
  await btn("Draft from repo").click();
  await ui.getByText("Review these local excerpts", { exact: false }).waitFor();
  assert.ok((await ui.getByLabel("Source · optional").inputValue()).includes(":"));
  assert.equal(hub.getState().flashcards.length, 0, "Draft must stay out of shared Q&A");
  await ui.getByLabel("Question or cue").fill(titles.isolation);
  await ui
    .getByRole("textbox", { name: /^Answer/ })
    .fill("Use the workspace example. Each query is scoped to the signed-in tenant.");
  await ui
    .getByLabel("Trigger phrases", { exact: false })
    .fill("RLS, customer rows, organization, tenant isolation");
  await ui.getByLabel("Also show at", { exact: false }).selectOption({ index: 1 });
  await shot("card-editor");
  await btn("Save card").click();
  await btn("Import notes").click();
  await ui.getByLabel("Choose notes").setInputFiles({
    name: "appendix.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "# " +
        titles.exports +
        "\nUse the Export PDF button on Performance.\n\n# " +
        titles.retention +
        "\nCheck the approved retention schedule. " +
        marker +
        "\n\n# Discard\nDo not keep."
    ),
  });
  await ui.getByRole("checkbox", { name: /Discard/ }).uncheck();
  await btn("Add 2 cards").click();
  const retention = item("bank-card").filter({ hasText: titles.retention });
  await retention.getByText("Edit", { exact: true }).click();
  await ui.getByLabel("Trigger phrases", { exact: false }).fill("audit history, audit records");
  await btn("Save card").click();
  await shot("card-bank");
  const download = ui.waitForEvent("download");
  await btn("Export JSON").click();
  const backup = await readFile(await (await download).path());
  assert.equal(JSON.parse(backup.toString()).cards.length, 3);
  assert.ok(!backup.includes("Discard"));
  ui.once("dialog", (d) => d.accept());
  await retention.getByText("Delete", { exact: true }).click();
  assert.equal(await item("bank-card").count(), 2);
  await btn("Import notes").click();
  await ui
    .getByLabel("Choose notes")
    .setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: backup });
  await btn("Add 3 cards").click();
  assert.equal(await item("bank-card").count(), 3, "No duplicates after restore");
  await ui.reload();
  await item("linked-card").getByText(titles.isolation).waitFor();
  await item("driver-status").filter({ hasText: "Playwright" }).waitFor();
  await item("btn-start").click();
  await item("companion-status").filter({ hasText: "ARMED" }).waitFor();
  await item("qa-input").fill("RLS?");
  await item("qa-submit").click();
  await item("matched-card").getByText(titles.isolation).waitFor();
  assert.equal(hub.getState().flashcards.length, 0);
  await item("sim-source-select").selectOption("meeting");
  const times: number[] = [];
  for (const { topic, question } of cases.questions) {
    const start = performance.now();
    await simulate(question);
    await item("latest-question").filter({ hasText: question }).waitFor();
    if (topic === "unknown") {
      assert.equal(await item("matched-card").count(), 0, question);
      assert.ok(!hub.getState().flashcards.some((c) => c.question === question));
    } else assert.equal(await item("matched-card").locator("h3").textContent(), titles[topic], question);
    if (topic !== "unknown") times.push(performance.now() - start);
    if (question === cases.questions[3].question) await shot("card-live");
  }
  await btn("Review web search").click();
  const link = ui.getByRole("link", { name: /Search web/ });
  await ui.getByLabel("Review what you’ll send to Google").fill("public query");
  assert.equal(await link.getAttribute("href"), "https://www.google.com/search?q=public%20query");
  await btn("Cancel").click();
  await btn("Dismiss").click();
  await item("latest-question").waitFor({ state: "detached" });
  await simulate("Hey Twin, next");
  await simulate(pack.script.beats[0].triggerPhrases[0]);
  await item("btn-meeting-audio").click();
  await item("meeting-readonly-badge").waitFor();
  await item("latest-question").filter({ hasText: sample }).waitFor({ timeout: 12000 });
  await item("matched-card").getByText(marker, { exact: false }).waitFor();
  await item("btn-meeting-audio").click();
  assert.ok(audioChunks > 0);
  const state = hub.getState();
  assert.equal(state.recentTranscripts.at(-1)?.source, "meeting");
  assert.equal(state.currentBeatIndex, 0);
  assert.equal(state.status, "armed");
  assert.equal(state.recentReceipts.length, 0);
  assert.equal(await item("spoken-reply-banner").count(), 0);
  assert.equal(await target.locator("[data-ui=alert-evidence-dialog]").count(), 0);
  console.log(
    "Meeting questions " +
      cases.questions.length +
      "/" +
      cases.questions.length +
      " including " +
      cases.questions.filter((c) => c.topic === "unknown").length +
      " abstentions. Median form-to-card " +
      Math.round(times.sort((a, b) => a - b)[Math.floor(times.length / 2)]) +
      " ms."
  );
  await item("sim-source-select").selectOption("presenter");
  await simulate(pack.script.beats[0].triggerPhrases[0]);
  await item("linked-card").waitFor({ state: "detached" });
  assert.equal(hub.getState().currentBeatIndex, 1);
  assert.equal(hub.getState().recentReceipts[0]?.status, "verified");
  assert.equal(await target.locator("[data-ui=alert-evidence-dialog]").count(), 1);
  await item("btn-reset").click();
  await item("matched-card").waitFor({ state: "detached" });
  await item("linked-card").waitFor();
  hub.loadPack({ ...pack, packId: "another-demo" });
  await item("bank-tab").filter({ hasText: "0" }).waitFor();
  assert.equal(await item("linked-card").count(), 0);
  assert.deepEqual(errors, []);
  await checkVoiceChannels(browser, pack);
  console.log(
    "Passed card lifecycle, local audio transport, presenter action, meeting isolation, pack switch, zero budget and network checks."
  );
}
try {
  await mkdir(".demo-twin/lab", { recursive: true });
  await run();
} catch (err) {
  await page?.screenshot({ path: ".demo-twin/lab/companion-failure.png" }).catch(() => {});
  throw err;
} finally {
  for (const close of cleanup.reverse()) await close();
}
