#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DemoPackSchema } from "@demo-twin/core";
import { PlaywrightDriverClient } from "./driver-client.js";
import { verifyDemoPack } from "./verifier.js";

interface ParsedArgs {
  command?: string;
  positionals: string[];
  flags: Map<string, string | boolean>;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx !== -1) {
        flags.set(token.slice(2, eqIdx), token.slice(eqIdx + 1));
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        const isBooleanFlag =
          key === "headed" || key === "help" || key === "json" || key === "stop-on-failure";
        if (!isBooleanFlag && next !== undefined && !next.startsWith("--")) {
          flags.set(key, next);
          i += 1;
        } else {
          flags.set(key, true);
        }
      }
    } else if (token === "-h") {
      flags.set("help", true);
    } else {
      positionals.push(token);
    }
  }

  const [command, ...rest] = positionals;
  return { command, positionals: rest, flags };
}

function getStringFlag(
  flags: Map<string, string | boolean>,
  name: string
): string | undefined {
  const val = flags.get(name);
  return typeof val === "string" && val.length > 0 ? val : undefined;
}

function getNumberFlag(
  flags: Map<string, string | boolean>,
  name: string
): number | undefined {
  const raw = getStringFlag(flags, name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function printUsage(): void {
  console.log(`@demo-twin/runner CLI

Usage:
  verify <packPath> --url <url> [--headed] [--export-timeline <path>] [--record-video <dir>] [--slow-mo <ms>] [--json]
  attach --url <url> [--hub ws://localhost:4777/ws] [--headed] [--slow-mo <ms>]

Commands:
  verify   Preflight-verify all beats in a DemoPack against a live URL and optionally export a VideoTimelineExport JSON.
  attach   Launch Chromium on a target URL and attach as a live Playwright driver to the Demo Twin Hub.
`);
}

async function runVerify(parsed: ParsedArgs): Promise<void> {
  const packPathArg = parsed.positionals[0];
  if (!packPathArg) {
    console.error("Error: verify requires <packPath>");
    printUsage();
    process.exit(1);
  }

  const absPackPath = resolve(process.cwd(), packPathArg);
  const rawJson = await readFile(absPackPath, "utf8");
  const pack = DemoPackSchema.parse(JSON.parse(rawJson));

  const targetUrl =
    getStringFlag(parsed.flags, "url") ??
    pack.targetUrl ??
    pack.script.targetUrl;

  if (!targetUrl) {
    console.error(
      "Error: --url <url> is required (or pack must specify targetUrl)"
    );
    process.exit(1);
  }

  const headed = parsed.flags.get("headed") === true;
  const exportTimelinePath = getStringFlag(parsed.flags, "export-timeline");
  const recordVideoDir = getStringFlag(parsed.flags, "record-video");
  const slowMoMs = getNumberFlag(parsed.flags, "slow-mo");
  const stopOnFailure = parsed.flags.get("stop-on-failure") === true;
  const jsonOutput = parsed.flags.get("json") === true;

  if (!jsonOutput) {
    console.log(
      `Verifying "${pack.name}" (${pack.script.beats.length} beats) against ${targetUrl} (${headed ? "headed" : "headless"})...`
    );
  }

  const report = await verifyDemoPack(pack, {
    url: targetUrl,
    headless: !headed,
    recordVideoDir: recordVideoDir
      ? resolve(process.cwd(), recordVideoDir)
      : undefined,
    slowMoMs,
    stopOnFailure,
  });

  if (exportTimelinePath) {
    const absTimelinePath = resolve(process.cwd(), exportTimelinePath);
    await mkdir(dirname(absTimelinePath), { recursive: true });
    await writeFile(
      absTimelinePath,
      JSON.stringify(report.timeline, null, 2),
      "utf8"
    );
    if (!jsonOutput) {
      console.log(`Exported video timeline JSON -> ${absTimelinePath}`);
    }
  }

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const beat of report.beats) {
      const icon = beat.passed ? "PASS" : "FAIL";
      const suffix = beat.error ? ` — ${beat.error}` : "";
      console.log(
        `  [${icon}] #${beat.index + 1} ${beat.scene} / ${beat.title} (${beat.durationMs}ms)${suffix}`
      );
    }
    console.log(
      `\nVerification ${report.passed ? "PASSED" : "FAILED"}: ${report.passedBeats}/${report.totalBeats} beats passed in ${report.durationMs}ms`
    );
    if (report.videoPath) {
      console.log(`Recorded video -> ${report.videoPath}`);
    }
  }

  process.exit(report.passed ? 0 : 1);
}

async function runAttach(parsed: ParsedArgs): Promise<void> {
  const targetUrl = getStringFlag(parsed.flags, "url");
  if (!targetUrl) {
    console.error("Error: attach requires --url <url>");
    printUsage();
    process.exit(1);
  }

  const hubUrl = getStringFlag(parsed.flags, "hub") ?? "ws://localhost:4777/ws";
  const headed = parsed.flags.get("headed") === true;
  const slowMoMs = getNumberFlag(parsed.flags, "slow-mo");

  let shuttingDown = false;
  const client = new PlaywrightDriverClient({
    url: targetUrl,
    hubUrl,
    headless: !headed,
    slowMoMs,
    reconnect: true,
    connectTimeoutMs: 0,
    onLog: (level, message) => {
      const prefix = `[runner:${level}]`;
      if (level === "error") {
        console.error(prefix, message);
      } else {
        console.log(prefix, message);
      }
    },
    onPageClosed: () => {
      if (!shuttingDown) {
        shuttingDown = true;
        process.exit(0);
      }
    },
  });

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("\nDetaching Playwright driver...");
    await client.close();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });

  console.log(
    `Launching Chromium (${headed ? "headed" : "headless"}) at ${targetUrl} and connecting to ${hubUrl}...`
  );
  await client.start();
  console.log(
    `Playwright driver "${client.getDriverId()}" attached to Hub (${client.wsUrl}). Press Ctrl+C to stop.`
  );
}

async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.flags.get("help") === true || !parsed.command) {
    printUsage();
    process.exit(parsed.flags.get("help") === true ? 0 : 1);
  }

  switch (parsed.command) {
    case "verify":
      await runVerify(parsed);
      break;
    case "attach":
      await runAttach(parsed);
      break;
    default:
      console.error(`Unknown command: ${parsed.command}`);
      printUsage();
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});
