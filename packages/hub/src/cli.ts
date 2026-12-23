#!/usr/bin/env node
import { createDemoTwinHub, type HubServerOptions } from "./server.js";

function printHelp(): void {
  console.log(`demo-twin-hub — Local HTTP + WebSocket Hub Daemon

Usage:
  demo-twin-hub [--port 4777] [--host 127.0.0.1] [--pack <dir>] [--repo <path>] [--url <targetUrl>] [--offline]

Options:
  --port <port>            HTTP/WS port (default: DEMO_TWIN_PORT or 4777)
  --host <host>            Bind host (default: 127.0.0.1)
  --pack <dir>             Path to a .demo-twin pack directory or pack.json
  --repo <path>            Analyze a repository on startup if --pack is not provided
  --url <targetUrl>        Target application URL recorded when analyzing a repo
  --companion-dir <dir>    Override static Companion UI build directory
  --offline                Disable paid text requests regardless of shell budget
  -h, --help               Show this help message
`);
}

function parseCliArgs(argv: string[]): { help: boolean; options: HubServerOptions } {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const options: HubServerOptions = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-h" || arg === "--help") {
      return { help: true, options };
    }
    if (arg === "--port") {
      const next = args[++i];
      const parsed = Number(next);
      if (next === undefined || !Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        throw new Error(`Invalid --port value: ${next ?? "(missing)"}`);
      }
      options.port = parsed;
    } else if (arg === "--host") {
      const next = args[++i];
      if (!next) throw new Error("Missing value for --host");
      options.host = next;
    } else if (arg === "--pack") {
      const next = args[++i];
      if (!next) throw new Error("Missing value for --pack");
      options.packDir = next;
    } else if (arg === "--repo") {
      const next = args[++i];
      if (!next) throw new Error("Missing value for --repo");
      options.repoPath = next;
    } else if (arg === "--url") {
      const next = args[++i];
      if (!next) throw new Error("Missing value for --url");
      options.targetUrl = next;
    } else if (arg === "--companion-dir") {
      const next = args[++i];
      if (!next) throw new Error("Missing value for --companion-dir");
      options.companionDistDir = next;
    } else if (arg === "--offline") {
      options.offline = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { help: false, options };
}

async function main(): Promise<void> {
  const { help, options } = parseCliArgs(process.argv.slice(2));
  if (help) {
    printHelp();
    return;
  }

  const hub = await createDemoTwinHub({
    ...options,
    onLog: (level, message) => {
      const prefix = `[hub:${level}]`;
      if (level === "error") {
        console.error(`${prefix} ${message}`);
      } else if (level === "warn") {
        console.warn(`${prefix} ${message}`);
      } else {
        console.log(`${prefix} ${message}`);
      }
    },
  });

  const state = hub.getState();
  const displayHost = hub.host === "127.0.0.1" || hub.host === "0.0.0.0" ? "localhost" : hub.host;
  const companionUrl = `http://${displayHost}:${hub.port}`;
  const driverWsUrl = `ws://${displayHost}:${hub.port}/ws?role=driver&kind=extension`;

  const packLine = state.pack
    ? `${state.pack.name} (${state.pack.packId}) — ${state.pack.script.beats.length} beats, ${state.pack.functions.length} functions, ${state.pack.knowledge.chunks.length} knowledge chunks`
    : "None (load via POST /api/pack/load or pass --pack / --repo)";

  console.log("");
  console.log("============================================================");
  console.log("  Demo Twin Hub Daemon");
  console.log("============================================================");
  console.log(`  Companion UI:   ${companionUrl}`);
  console.log(`  Driver WS URL:  ${driverWsUrl}`);
  console.log(`  Health API:     ${companionUrl}/api/health`);
  console.log(`  Demo Pack:      ${packLine}`);
  console.log(
    `  Realtime Mode:  ${state.realtimeMode}${
      state.realtimeMode === "mock" ? " (offline/deterministic)" : " (OpenAI Realtime enabled)"
    }`
  );
  if (state.budget)
    console.log(`  API budget:     ${state.budget.status} · ${state.budget.limit} limit · /api/budget`);
  console.log(`  Local STT:      ${state.localSttConfigured ? "configured" : "not configured"}`);
  console.log(`  Static UI Dir:  ${hub.companionDistDir ?? "not found (build @demo-twin/companion)"}`);
  console.log("============================================================");
  console.log("  Press Ctrl+C to stop.");
  console.log("");

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[hub:info] Received ${signal}, shutting down...`);
    await hub.close();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
