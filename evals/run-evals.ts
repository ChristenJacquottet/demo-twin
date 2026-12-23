import { extensionChrome, attachFixture } from "./lab/browser.js";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import {
  DemoPackSchema,
  KnowledgeRetriever,
  matchArmedBeat,
  parseWakeCommand,
  type Beat,
} from "../packages/core/dist/index.js";
import { analyzeRepo, writeDemoPack } from "../packages/analyzer/dist/index.js";
import { createDemoTwinHub } from "../packages/hub/dist/index.js";
import { PlaywrightDriverClient, launchChromium } from "../packages/runner/dist/index.js";
import {
  handleAnalyzeRepo,
  handleQueryRepoQA,
  handleVerifyDemoPack,
} from "../packages/mcp/dist/index.js";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const ROOT = resolve(__dirname, "..");
const SAMPLE_APP_DIR = resolve(ROOT, "fixtures", "sample-app");
const SAMPLE_APP_DIST = resolve(SAMPLE_APP_DIR, "dist");
// Optional: any local checkout, for exercising the analyzer on a larger app.
const REFERENCE_REPO = process.env.DEMO_TWIN_REFERENCE_REPO?.trim()
  ? resolve(process.env.DEMO_TWIN_REFERENCE_REPO.trim())
  : null;
// Suites 1-3 are pure Node. Suites 4-6 launch headless Chromium.
const NO_BROWSER = process.argv.includes("--no-browser");
const BROWSER_SUITES = 3;
const EXTENSION_DIST = resolve(ROOT, "packages", "extension", "dist");
const COMPANION_DIST = resolve(ROOT, "packages", "companion", "dist");

interface EvalResult {
  suite: string;
  passed: boolean;
  durationMs: number;
  metrics: Record<string, string | number | boolean>;
  error?: string;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function startStaticServer(distDir: string): Promise<{ server: Server; url: string }> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      const safePath = normalize(pathname === "/" ? "/index.html" : pathname).replace(
        /^(\.\.[/\\])+/,
        ""
      );
      let filePath = join(distDir, safePath);
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        filePath = join(distDir, "index.html");
      }
      try {
        const body = readFileSync(filePath);
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[extname(filePath)] ?? "application/octet-stream",
        });
        res.end(body);
      } catch (err) {
        res.writeHead(500);
        res.end(String(err));
      }
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to bind static server"));
        return;
      }
      resolvePromise({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function validCitation(file: string, cit: { lineStart: number; lineEnd: number; snippet?: string }) {
  if (!existsSync(file) || cit.lineStart < 1 || cit.lineEnd < cit.lineStart || !cit.snippet)
    return false;
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
  return (
    cit.lineEnd <= lines.length &&
    normalize(lines.slice(cit.lineStart - 1, cit.lineEnd).join(" ")).includes(normalize(cit.snippet))
  );
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function runSuite(
  name: string,
  fn: () => Promise<Record<string, string | number | boolean>>
): Promise<EvalResult> {
  const start = Date.now();
  try {
    const metrics = await fn();
    return { suite: name, passed: true, durationMs: Date.now() - start, metrics };
  } catch (err) {
    return {
      suite: name,
      passed: false,
      durationMs: Date.now() - start,
      metrics: {},
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main(): Promise<void> {
  const results: EvalResult[] = [];
  const tempDirs: string[] = [];

  const mkTemp = (prefix: string) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  console.log("========================================================================");
  console.log("  DEMO TWIN · AUTOMATED END-TO-END EVALUATION HARNESS");
  console.log("========================================================================\n");

  // ---------------------------------------------------------------------------
  // Suite 1: Repo Analyzer (Sample App + Scriptless Repo + Optional Reference Repo)
  // ---------------------------------------------------------------------------
  results.push(
    await runSuite("1. Repo Analyzer & Schema Validity", async () => {
      const samplePack = await analyzeRepo({
        repoPath: SAMPLE_APP_DIR,
        targetUrl: "http://127.0.0.1:4173",
        offline: true,
      });
      DemoPackSchema.parse(samplePack);
      assert(
        samplePack.functions.length >= 20,
        `Expected >=20 sample functions, got ${samplePack.functions.length}`
      );
      assert(
        samplePack.script.beats.length === 14,
        `Expected 14 sample beats, got ${samplePack.script.beats.length}`
      );
      assert(samplePack.knowledge.chunks.length >= 20, "Expected >=20 sample knowledge chunks");

      // Also verify auto-synthesized script when a repo has NO DEMO-SCRIPT.md
      const scriptlessDir = mkTemp("dt-scriptless-");
      mkdirSync(join(scriptlessDir, "src"), { recursive: true });
      writeFileSync(
        join(scriptlessDir, "src", "App.tsx"),
        `export function App() {
          return (
            <form>
              <input data-ui="lead-search" placeholder="Search leads..." />
              <select data-ui="status-filter"><option value="open">Open</option><option value="won">Won</option></select>
              <button type="submit" data-ui="run-lead-search">Search</button>
            </form>
          );
        }`
      );
      const synthPack = await analyzeRepo({ repoPath: scriptlessDir, offline: true });
      DemoPackSchema.parse(synthPack);
      assert(synthPack.script.beats.length >= 2, "Expected auto-synthesized happy-path beats");

      const reference: Record<string, number> = {};
      if (REFERENCE_REPO) {
        const refPack = await analyzeRepo({ repoPath: REFERENCE_REPO, offline: true });
        DemoPackSchema.parse(refPack);
        assert(refPack.functions.length > 0, "Reference repo produced no UI functions");
        reference.referenceFunctions = refPack.functions.length;
        reference.referenceBeats = refPack.script.beats.length;
        reference.referenceChunks = refPack.knowledge.chunks.length;
      }

      return {
        sampleFunctions: samplePack.functions.length,
        sampleBeats: samplePack.script.beats.length,
        scriptlessAutoBeats: synthPack.script.beats.length,
        ...reference,
      };
    })
  );

  // ---------------------------------------------------------------------------
  // Suite 2: Cue Matching Paraphrase Recall, Zero False Positives & Hey Twin
  // ---------------------------------------------------------------------------
  results.push(
    await runSuite("2. Cue Matching Recall & Adversarial Safety", async () => {
      const bench = JSON.parse(
        readFileSync(join(ROOT, "evals", "transcripts", "cue-benchmark.json"), "utf8")
      ) as {
        beats: Beat[];
        positives: { beatId: string; text: string }[];
        negatives: { beatId: string; text: string; isFinal: boolean }[];
        commands: { text: string; expectedKind: string }[];
      };

      const beatById = new Map(bench.beats.map((b) => [b.id, b]));
      let posHits = 0;
      const missedPos: string[] = [];
      for (const p of bench.positives) {
        const beat = beatById.get(p.beatId)!;
        const res = matchArmedBeat(p.text, beat, true);
        if (res.matched) posHits++;
        else missedPos.push(`${p.beatId}: "${p.text}" (${res.confidence})`);
      }

      let falsePositives = 0;
      const badNegs: string[] = [];
      for (const n of bench.negatives) {
        const beat = beatById.get(n.beatId)!;
        const res = matchArmedBeat(n.text, beat, n.isFinal);
        if (res.matched) {
          falsePositives++;
          badNegs.push(`${n.beatId}: "${n.text}"`);
        }
      }

      let cmdHits = 0;
      const badCmds: string[] = [];
      for (const c of bench.commands) {
        const parsed = parseWakeCommand(c.text, []);
        if (parsed?.kind === c.expectedKind) cmdHits++;
        else badCmds.push(`"${c.text}" -> got ${parsed?.kind ?? "null"}, expected ${c.expectedKind}`);
      }

      const recallPct = Math.round((posHits / bench.positives.length) * 100);
      assert(recallPct >= 95, `Recall too low (${recallPct}%). Missed: ${missedPos.join("; ")}`);
      assert(falsePositives === 0, `False positives (${falsePositives}): ${badNegs.join("; ")}`);
      assert(cmdHits === bench.commands.length, `Command failures: ${badCmds.join("; ")}`);

      return {
        positiveRecall: `${posHits}/${bench.positives.length} (${recallPct}%)`,
        falsePositives: `${falsePositives}/${bench.negatives.length} (0%)`,
        heyTwinCommands: `${cmdHits}/${bench.commands.length}`,
      };
    })
  );

  // ---------------------------------------------------------------------------
  // Suite 3: Live Q&A Cheat-Sheet Flashcards & Citation Integrity
  // ---------------------------------------------------------------------------
  results.push(
    await runSuite("3. Repo-Grounded Q&A Flashcards & Citations", async () => {
      const samplePack = await analyzeRepo({ repoPath: SAMPLE_APP_DIR, offline: true });
      const sampleRetriever = new KnowledgeRetriever(samplePack.knowledge);

      const sampleQuestions = [
        { q: "How does row-level security work in this project?", expect: ["tenant", "isolation"] },
        { q: "How does AI streaming and follow-up chips work?", expect: ["stream", "follow"] },
        { q: "How does PDF export handle governance?", expect: ["pdf", "export"] },
        { q: "What happens when Brightline asks about Oak & Ember?", expect: ["brightline", "no"] },
      ];

      let validCitations = 0;
      let totalCitations = 0;

      for (const item of sampleQuestions) {
        const card = sampleRetriever.buildOfflineFlashcard(item.q, "meeting");
        assert(card && card.answerBullets.length > 0, `No flashcard for: ${item.q}`);
        assert(card.citations.length > 0, `No citations for: ${item.q}`);
        const joined =
          `${card.answerBullets.join(" ")} ${card.citations.map((c) => c.snippet).join(" ")}`.toLowerCase();
        assert(
          item.expect.some((kw) => joined.includes(kw)),
          `Flashcard answer for "${item.q}" missed expected keywords ${item.expect.join("/")}: ${joined}`
        );
        for (const cit of card.citations) {
          totalCitations++;
          const abs = join(SAMPLE_APP_DIR, cit.filePath);
          if (validCitation(abs, cit)) {
            validCitations++;
          }
        }
      }

      assert(
        validCitations === totalCitations,
        `Invalid citations: ${validCitations}/${totalCitations}`
      );
      return {
        sampleQuestionsPassed: `${sampleQuestions.length}/${sampleQuestions.length}`,
        verifiedFileLineCitations: `${validCitations}/${totalCitations} (100%)`,
      };
    })
  );

  if (NO_BROWSER) {
    for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
    printScorecard(results);
    return;
  }

  // Spin up shared static server for Suites 4, 5, 6
  assert(existsSync(SAMPLE_APP_DIST), "fixtures/sample-app/dist missing — run pnpm build first");
  const staticSrv = await startStaticServer(SAMPLE_APP_DIST);

  try {
    // -------------------------------------------------------------------------
    // Suite 4: Full 2-Monitor Live E2E (Sample App + Hub + Playwright + Companion UI)
    // -------------------------------------------------------------------------
    results.push(
      await runSuite("4. Live 2-Monitor E2E (Sample App + Hub + Companion UI)", async () => {
        const pack = await analyzeRepo({
          repoPath: SAMPLE_APP_DIR,
          targetUrl: staticSrv.url,
          offline: true,
        });
        const hub = await createDemoTwinHub({
          port: 0,
          pack,
          companionDistDir: COMPANION_DIST,
          offline: true,
        });

        const browser = await launchChromium({ headless: true });
        let driver: PlaywrightDriverClient | null = null;
        try {
          const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
          const demoPage = await context.newPage();
          await demoPage.goto(staticSrv.url, { waitUntil: "domcontentloaded" });

          driver = new PlaywrightDriverClient({
            page: demoPage,
            hubUrl: hub.wsUrl,
            driverId: "eval-pw-driver",
          });
          await driver.start();

          // Open Monitor 2: real Companion UI served by Hub
          const companionPage = await context.newPage();
          await companionPage.goto(hub.url, { waitUntil: "domcontentloaded" });
          await companionPage
            .locator('[data-ui="companion-status"]')
            .waitFor({ state: "visible", timeout: 8000 });

          // Start run via Companion Start button
          await companionPage.locator('[data-ui="btn-start"]').click();
          await companionPage.waitForFunction(
            () =>
              document
                .querySelector('[data-ui="companion-status"]')
                ?.textContent?.toUpperCase()
                .includes("ARMED"),
            undefined,
            { timeout: 5000 }
          );

          // Beat 1 via simulated presenter voice on Monitor 2: Show evidence modal on Monitor 1!
          await companionPage
            .locator('[data-ui="sim-transcript-input"]')
            .fill("Let's pull up the governed evidence right from this alert card.");
          const t0 = Date.now();
          await companionPage.locator('[data-ui="sim-transcript-send"]').click();
          await demoPage
            .locator('[data-ui="alert-evidence-dialog"]')
            .waitFor({ state: "visible", timeout: 6000 });
          const simulatedTranscriptToDomMs = Date.now() - t0;

          // Read-Only Meeting Audio Safety Check:
          // Send a meeting-source transcript containing BOTH a wake command AND an RLS question.
          // Must pop up a Flashcard on Monitor 2 while leaving Monitor 1 untouched (modal still open!).
          await companionPage.locator('[data-ui="sim-source-select"]').selectOption("meeting");
          await companionPage
            .locator('[data-ui="sim-transcript-input"]')
            .fill("Hey Twin, click Ask why? Also how does row-level security work in this project?");
          await companionPage.locator('[data-ui="sim-transcript-send"]').click();
          await companionPage
            .locator('[data-ui="flashcard-item"]')
            .first()
            .waitFor({ state: "visible", timeout: 6000 });
          const modalStillOpen = await demoPage.locator('[data-ui="alert-evidence-dialog"]').isVisible();
          assert(modalStillOpen, "Meeting audio must NEVER trigger UI clicks!");

          // Switch simulator back to Presenter Mic and test "Hey Twin, highlight Ask why"
          await companionPage.locator('[data-ui="sim-source-select"]').selectOption("presenter");
          await companionPage
            .locator('[data-ui="sim-transcript-input"]')
            .fill("Hey Twin, highlight Ask why");
          await companionPage.locator('[data-ui="sim-transcript-send"]').click();
          await demoPage
            .locator('[data-demo-twin-spotlight="active"]')
            .waitFor({ state: "visible", timeout: 6000 });

          // Test "Hey Twin, I'm blanking on RLS, help me out" -> spoken reply + flashcard
          await companionPage
            .locator('[data-ui="sim-transcript-input"]')
            .fill("Hey Twin, I'm blanking here, how does row-level security work?");
          await companionPage.locator('[data-ui="sim-transcript-send"]').click();
          await companionPage.waitForTimeout(300);

          // Test HOLD button -> status becomes HELD
          await companionPage.locator('[data-ui="btn-hold"]').click();
          await companionPage.waitForFunction(
            () =>
              document
                .querySelector('[data-ui="companion-status"]')
                ?.textContent?.toUpperCase()
                .includes("HELD"),
            undefined,
            { timeout: 5000 }
          );

          const receiptCount = await companionPage.locator('[data-ui="receipt-item"]').count();
          const flashcardCount = await companionPage.locator('[data-ui="flashcard-item"]').count();
          assert(
            receiptCount >= 2,
            `Expected >=2 verified receipts in Companion UI, got ${receiptCount}`
          );
          assert(
            flashcardCount >= 1,
            `Expected >=1 live Q&A flashcard in Companion UI, got ${flashcardCount}`
          );

          return {
            simulatedTranscriptToDomLatencyMs: simulatedTranscriptToDomMs,
            meetingReadOnlySafe: true,
            spotlightRendered: true,
            companionReceipts: receiptCount,
            companionFlashcards: flashcardCount,
            holdTransitioned: true,
          };
        } finally {
          await driver?.close().catch(() => undefined);
          await browser.close();
          await hub.close();
        }
      })
    );

    // -------------------------------------------------------------------------
    // Suite 5: Real Unpacked Chrome MV3 Extension E2E (React typing + Spotlight + Manual Yield)
    // -------------------------------------------------------------------------
    results.push(
      await runSuite("5. Real Chrome MV3 Extension E2E (Typing, Spotlight & Yield)", async () => {
        assert(existsSync(join(EXTENSION_DIST, "manifest.json")), "packages/extension/dist missing");
        const pack = await analyzeRepo({
          repoPath: SAMPLE_APP_DIR,
          targetUrl: staticSrv.url,
          offline: true,
        });

        // Hub on ephemeral port; we'll configure the extension service worker with its exact WS URL
        const hub = await createDemoTwinHub({ port: 0, pack, offline: true });
        const userDataDir = mkTemp("dt-chrome-ext-");

        const executablePath = extensionChrome();
        const context = await chromium.launchPersistentContext(userDataDir, {
          ...(executablePath ? { executablePath } : { channel: "chromium" }),
          headless: true,
          args: [`--disable-extensions-except=${EXTENSION_DIST}`, `--load-extension=${EXTENSION_DIST}`],
        });

        try {
          // Wait for MV3 service worker to spin up
          let [sw] = context.serviceWorkers();
          if (!sw) {
            sw = await context.waitForEvent("serviceworker", { timeout: 10000 });
          }

          // Open sample-app tab first so extension auto-attaches to it
          const page = await context.newPage();
          await page.goto(staticSrv.url, { waitUntil: "domcontentloaded" });
          await page.bringToFront();

          await attachFixture(context, hub.wsUrl, staticSrv.url);
          const deadline = Date.now() + 8000;
          while (!hub.getState().activeDriver?.tabUrl && Date.now() < deadline)
            await page.waitForTimeout(30);
          assert(
            hub.getState().activeDriver?.tabUrl?.startsWith(staticSrv.url),
            "Fixture tab not bound"
          );
          hub.stateMachine.start();

          // Cleanly drive Hub -> Extension via a real Companion WebSocket client
          const { WebSocket } = await import("ws");
          const compWs = new WebSocket(`${hub.wsUrl}?role=companion`);
          await new Promise<void>((res) => compWs.once("open", () => res()));

          const waitForReceipt = (fnId: string, timeoutMs = 8000) =>
            new Promise<{ status: string; readbackValue?: string; error?: string }>((res, rej) => {
              const timer = setTimeout(
                () => rej(new Error(`Timeout waiting for receipt of ${fnId}`)),
                timeoutMs
              );
              const onMsg = (raw: Buffer) => {
                const msg = JSON.parse(raw.toString());
                if (msg.type === "hub:receipt" && msg.receipt.functionId === fnId) {
                  clearTimeout(timer);
                  compWs.off("message", onMsg);
                  res(msg.receipt);
                }
              };
              compWs.on("message", onMsg);
            });

          // Click Natural Search via Extension
          const pNav = waitForReceipt("click_nav_search");
          compWs.send(
            JSON.stringify({ type: "companion:run_function", functionId: "click_nav_search" })
          );
          const navRec = await pNav;
          assert(navRec.status === "verified", `Extension nav click failed: ${navRec.error}`);

          // Fill React controlled input via Extension character-by-character typing!
          const pFill = waitForReceipt("fill_search_app_input");
          compWs.send(
            JSON.stringify({
              type: "companion:run_function",
              functionId: "fill_search_app_input",
              args: { query: "CPA by platform, last 14 days" },
            })
          );
          const fillRec = await pFill;
          assert(fillRec.status === "verified", `Extension React fill failed: ${fillRec.error}`);
          const actualInputVal = await page.locator('[data-ui="search-app-input"]').inputValue();
          assert(
            actualInputVal === "CPA by platform, last 14 days",
            `React input value mismatch: "${actualInputVal}"`
          );

          assert(
            (await page.locator('[data-ui="search-results"]').count()) === 0,
            "Dictation submitted a query"
          );
          const search = waitForReceipt("click_search_run");
          compWs.send(
            JSON.stringify({ type: "companion:run_function", functionId: "click_search_run" })
          );
          assert((await search).status === "verified", "Explicit search failed");
          await page.locator('[data-ui="search-results"]').waitFor({ state: "visible" });

          // Verify real DOM Spotlight via Extension ("Hey Twin, highlight How Acme read this")
          const pSpot = waitForReceipt("__ad_hoc_highlight__");
          compWs.send(
            JSON.stringify({
              type: "companion:transcript",
              event: {
                id: "ext-spot-1",
                text: "Hey Twin, highlight How Acme read this",
                isFinal: true,
                source: "presenter",
                timestamp: new Date().toISOString(),
              },
            })
          );
          const spotRec = await pSpot;
          assert(spotRec.status === "verified", `Extension spotlight failed: ${spotRec.error}`);
          await page
            .locator('[data-demo-twin-spotlight="active"]')
            .waitFor({ state: "visible", timeout: 4000 });

          // Verify Instant Manual Yield: start slow typing via Extension, then fire real trusted keypress!
          const slowFillFnId = "fill_search_app_input";
          const slowFn = hub.stateMachine.findFunction(slowFillFnId)!;
          slowFn.steps[0].typingDelayMs = 80;
          await page.locator('[data-ui="search-app-input"]').fill("");
          const pYield = waitForReceipt(slowFillFnId, 8000);
          compWs.send(
            JSON.stringify({
              type: "companion:run_function",
              functionId: slowFillFnId,
              args: { query: "A very long query that will be interrupted mid typing by presenter" },
            })
          );
          await page.waitForFunction(() =>
            (
              document.querySelector('[data-ui="search-app-input"]') as HTMLInputElement
            )?.value.startsWith("A v")
          );
          // Dispatch real trusted user keyboard press!
          await page.keyboard.press("Escape");
          const yieldRec = await pYield;
          assert(
            yieldRec.status === "yielded",
            `Expected instant manual yield, got status="${yieldRec.status}"`
          );
          assert(
            hub.getState().status === "manual",
            `Expected Hub status="manual", got "${hub.getState().status}"`
          );

          compWs.close();
          return {
            extensionConnected: true,
            reactTypingVerified: true,
            spotlightRendered: true,
            manualYieldVerified: true,
          };
        } finally {
          await context.close();
          await hub.close();
        }
      })
    );

    // -------------------------------------------------------------------------
    // Suite 6: MCP Server + 14-Beat Full-Show Dry-Run Verifier + Video Timeline Export
    // -------------------------------------------------------------------------
    results.push(
      await runSuite("6. MCP Tools + 14-Beat Full-Show Verification & Video Export", async () => {
        const packDir = mkTemp("dt-mcp-pack-");
        const timelineOut = join(packDir, "video-timeline.json");

        const analyzed = await handleAnalyzeRepo({
          repoPath: SAMPLE_APP_DIR,
          targetUrl: staticSrv.url,
          outDir: packDir,
          offline: true,
        });
        assert(analyzed.beatCount === 14, `Expected 14 beats via MCP, got ${analyzed.beatCount}`);

        const verified = await handleVerifyDemoPack({
          packDir,
          url: staticSrv.url,
          headless: true,
          exportTimelinePath: timelineOut,
        });
        assert(
          verified.passed && verified.passedBeats === 14 && verified.failedBeats === 0,
          `Full 14-beat show verification failed: ${verified.passedBeats}/${verified.totalBeats} passed. Errors: ${verified.receipts
            .filter((r) => r.status !== "verified")
            .map((r) => `${r.functionId}: ${r.error}`)
            .join("; ")}`
        );

        assert(existsSync(timelineOut), "Exported video timeline JSON missing");
        const exported = JSON.parse(readFileSync(timelineOut, "utf8"));
        assert(
          exported.generatedAt === verified.timeline.generatedAt && exported.verification.passed,
          "Timeline does not belong to this rehearsal"
        );
        assert(exported.screenStudioMarkers.length === 14, "Expected 14 Screen Studio markers");
        assert(exported.elevenLabsSegments.length >= 10, "Expected ElevenLabs narration segments");

        const qa = await handleQueryRepoQA({
          packDir,
          question: "How does row-level security work in Acme Insights?",
        });
        assert(qa.found && qa.citations.length > 0, "MCP query_repo_qa returned no citations");

        return {
          fullShowBeatsPassed: `${verified.passedBeats}/${verified.totalBeats}`,
          screenStudioMarkers: exported.screenStudioMarkers.length,
          elevenLabsSegments: exported.elevenLabsSegments.length,
          mcpQaCitations: qa.citations.length,
        };
      })
    );
  } finally {
    await new Promise<void>((r) => staticSrv.server.close(() => r()));
    for (const d of tempDirs) {
      rmSync(d, { recursive: true, force: true });
    }
  }

  printScorecard(results);
}

function printScorecard(results: EvalResult[]): void {
  console.log("RESULTS SCORECARD");
  console.log("------------------------------------------------------------------------");
  let allPassed = true;
  for (const r of results) {
    const badge = r.passed ? "PASS" : "FAIL";
    console.log(`[${badge}] ${r.suite} (${r.durationMs} ms)`);
    if (r.passed) {
      for (const [k, v] of Object.entries(r.metrics)) {
        console.log(`       ${k}: ${v}`);
      }
    } else {
      allPassed = false;
      console.log(`       ERROR: ${r.error}`);
    }
  }
  console.log("------------------------------------------------------------------------");
  const passedCount = results.filter((r) => r.passed).length;
  console.log(`SUMMARY: ${passedCount}/${results.length} suites passed.`);
  if (NO_BROWSER) {
    console.log(`SKIPPED: ${BROWSER_SUITES} headless Chromium suites (--no-browser). Run pnpm eval for all 6.`);
  }

  mkdirSync(join(ROOT, ".demo-twin"), { recursive: true });
  writeFileSync(
    join(ROOT, ".demo-twin", "eval-report.json"),
    JSON.stringify({ timestamp: new Date().toISOString(), allPassed, browserSuitesSkipped: NO_BROWSER, results }, null, 2)
  );

  if (!allPassed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Fatal eval error:", err);
  process.exitCode = 1;
});
