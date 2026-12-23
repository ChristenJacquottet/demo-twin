import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeRepo, writeDemoPack, loadDemoPack } from "../packages/analyzer/dist/index.js";
import { createDemoTwinHub } from "../packages/hub/dist/index.js";
import { PlaywrightDriverClient, launchChromium } from "../packages/runner/dist/index.js";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const ROOT = resolve(__dirname, "..");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function serveDist(distDir: string, port: number): Promise<{ server: Server; url: string }> {
  return new Promise((res, rej) => {
    const server = createServer((req, response) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      const safePath = normalize(pathname === "/" ? "/index.html" : pathname).replace(
        /^(\.\.[/\\])+/,
        ""
      );
      let filePath = join(distDir, safePath);
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        filePath = join(distDir, "index.html");
      }
      const data = readFileSync(filePath);
      response.writeHead(200, {
        "Content-Type": MIME_TYPES[extname(filePath)] ?? "application/octet-stream",
      });
      response.end(data);
    });
    server.on("error", rej);
    server.listen(port, "127.0.0.1", () => {
      res({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  const getFlag = (name: string): string | undefined => {
    const idx = args.indexOf(name);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const offline = args.includes("--offline");
  const usePlaywright = args.includes("--playwright");
  const packPath = getFlag("--pack");
  const saved = packPath ? loadDemoPack(packPath) : undefined;
  const repoPath = resolve(getFlag("--repo") ?? join(ROOT, "fixtures", "sample-app"));
  let targetUrl = getFlag("--url") ?? saved?.targetUrl ?? saved?.script.targetUrl;
  if (
    saved &&
    (!targetUrl ||
      new URL(saved.targetUrl ?? saved.script.targetUrl ?? "").origin !== new URL(targetUrl).origin)
  ) {
    throw Error("Use a pack with the same approved origin as the demo URL.");
  }
  const hubPort = Number(getFlag("--port") ?? process.env.DEMO_TWIN_PORT ?? 4777);

  let sampleServer: Server | null = null;
  if (!saved && !targetUrl && repoPath === resolve(ROOT, "fixtures", "sample-app")) {
    const distDir = join(repoPath, "dist");
    const served = await serveDist(distDir, Number(getFlag("--sample-port") ?? 4173));
    sampleServer = served.server;
    targetUrl = served.url;
  }

  console.log(saved ? "Opening reviewed pack " + packPath : "Analyzing repository " + repoPath);
  const pack =
    saved ??
    (await analyzeRepo({ repoPath, targetUrl, offline: offline || !process.env.OPENAI_API_KEY }));
  const packOut = join(ROOT, ".demo-twin", "active-pack");
  if (!saved) writeDemoPack(pack, packOut);

  const hub = await createDemoTwinHub({
    port: hubPort,
    offline,
    pack,
    companionDistDir: join(ROOT, "packages", "companion", "dist"),
  });

  console.log("\n=====================================================================");
  console.log("  DEMO TWIN LIVE SESSION READY");
  console.log("=====================================================================");
  console.log(`  2nd-Monitor Companion UI : ${hub.url}`);
  if (targetUrl) {
    console.log(`  Demo Target URL          : ${targetUrl}`);
  }
  console.log(`  Chrome Extension Path    : ${join(ROOT, "packages", "extension", "dist")}`);
  console.log(`  Extension WebSocket URL  : ${hub.wsUrl}?role=driver&kind=extension`);
  console.log(
    `  Voice Engine Mode        : ${hub.getState().realtimeMode === "openai" ? "OpenAI Realtime configured" : "Offline simulator"}`
  );
  const budget = hub.getState().budget;
  if (budget)
    console.log(
      "  API budget               : " +
        budget.status +
        " · $" +
        budget.limit +
        " limit · $" +
        budget.spent.toFixed(6) +
        " estimated · $" +
        budget.pending.toFixed(6) +
        " reserved"
    );
  console.log(
    `  Loaded Pack              : ${pack.name} (${pack.functions.length} functions, ${pack.script.beats.length} beats, ${pack.knowledge.chunks.length} Q&A chunks)`
  );
  console.log("=====================================================================\n");

  let driver: PlaywrightDriverClient | null = null;
  if (usePlaywright && targetUrl) {
    console.log("Launching headed Chromium Playwright driver...");
    const browser = await launchChromium({ headless: false });
    const page = await browser.newPage();
    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
    driver = new PlaywrightDriverClient({
      page,
      hubUrl: hub.wsUrl,
    });
    await driver.start();
    console.log("Playwright driver attached! Open Companion UI in another window to direct it.");
  } else {
    console.log(
      "Tip: Load packages/extension/dist as an unpacked Chrome extension and click 'Attach This Tab',"
    );
    console.log(
      "     or rerun with `pnpm demo -- --playwright` to launch an attached Chromium window.\n"
    );
  }

  const shutdown = async () => {
    await driver?.close().catch(() => undefined);
    await hub.close();
    sampleServer?.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
