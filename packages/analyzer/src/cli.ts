#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { KnowledgeRetriever, type DemoPack } from "@demo-twin/core";
import { analyzeRepo, loadDemoPack, writeDemoPack } from "./index.js";

function printHelp(): void {
  console.log(`demo-twin — Repo Analyzer & Demo Pack CLI

Usage:
  demo-twin init <repoPath> [--url <targetUrl>] [--out <outDir>] [--script <scriptPath>] [--offline]
  demo-twin qa <packDir> "<question>"
  demo-twin inspect <packDir>

Options:
  --url <targetUrl>      Target application URL recorded in the Demo Pack
  --out <outDir>         Output directory (default: <repoPath>/.demo-twin)
  --script <scriptPath>  Path to a Markdown demo script
  --offline              Skip optional OpenAI enrichment even if OPENAI_API_KEY is set
  -h, --help             Show this help message
`);
}

function summarizePack(pack: DemoPack): string {
  const byPrefix = {
    fill: pack.functions.filter((f) => f.id.startsWith("fill_")).length,
    select: pack.functions.filter((f) => f.id.startsWith("select_")).length,
    click: pack.functions.filter((f) => f.id.startsWith("click_")).length,
    highlight: pack.functions.filter((f) => f.id.startsWith("highlight_")).length,
    navigate: pack.functions.filter((f) => f.id.startsWith("navigate_")).length,
  };

  const docChunks = pack.knowledge.chunks.filter((c) => c.sourceType === "doc").length;
  const codeChunks = pack.knowledge.chunks.filter((c) => c.sourceType === "code").length;
  const scriptChunks = pack.knowledge.chunks.filter((c) => c.sourceType === "script").length;

  return [
    `Pack:       ${pack.name} (${pack.packId})`,
    pack.targetUrl ? `Target URL: ${pack.targetUrl}` : null,
    `Generated:  ${pack.generatedAt}`,
    `Functions:  ${pack.functions.length} (fill: ${byPrefix.fill}, select: ${byPrefix.select}, click: ${byPrefix.click}, highlight: ${byPrefix.highlight}, navigate: ${byPrefix.navigate})`,
    `Beats:      ${pack.script.beats.length} ("${pack.script.title}")`,
    `Knowledge:  ${pack.knowledge.chunks.length} chunks (doc: ${docChunks}, code: ${codeChunks}, script: ${scriptChunks})`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function runInit(args: string[]): Promise<void> {
  let repoPath: string | undefined;
  let targetUrl: string | undefined;
  let outDir: string | undefined;
  let scriptPath: string | undefined;
  let offline = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--url") {
      targetUrl = args[++i];
    } else if (arg === "--out") {
      outDir = args[++i];
    } else if (arg === "--script") {
      scriptPath = args[++i];
    } else if (arg === "--offline") {
      offline = true;
    } else if (!arg.startsWith("-") && !repoPath) {
      repoPath = arg;
    } else {
      throw new Error(`Unknown argument for init: ${arg}`);
    }
  }

  if (!repoPath) {
    throw new Error("Missing <repoPath>. Example: demo-twin init ./my-app --offline");
  }

  const pack = await analyzeRepo({
    repoPath: resolve(repoPath),
    targetUrl,
    scriptPath,
    offline,
  });

  const written = writeDemoPack(pack, outDir);
  console.log(summarizePack(pack));
  console.log(`\nWritten Demo Pack to ${written.outDir}:`);
  console.log(`  - ${written.functionsPath}`);
  console.log(`  - ${written.scriptPath}`);
  console.log(`  - ${written.knowledgePath}`);
  console.log(`  - ${written.packPath}`);
  if (pack.script.beats.some((beat) => !beat.checks?.length)) {
    const path = resolve(written.outDir, "review.draft.json");
    const beats = pack.script.beats.map((beat) => ({
      calls: beat.functionCalls.map((call) => call.functionId),
      mode: beat.triggerMode,
      cues: beat.triggerPhrases,
      checks: beat.checks ?? [],
    }));
    try {
      writeFileSync(path, JSON.stringify({ version: 1, beats }, null, 2) + "\n", { flag: "wx" });
      console.log("Review template saved to " + path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      console.log("Kept your existing review draft at " + path);
    }
    console.log(
      "Review the cues, add checks and save demo-twin.review.json in the app root. Then run init again."
    );
  } else if (pack.script.beats.length) {
    console.log("All steps have checks. Run pnpm verify:pack against a disposable demo environment.");
  }
}

function runQa(args: string[]): void {
  const [packDir, ...questionParts] = args;
  const question = questionParts.join(" ").trim();
  if (!packDir || !question) {
    throw new Error('Usage: demo-twin qa <packDir> "<question>"');
  }

  const pack = loadDemoPack(packDir);
  const retriever = new KnowledgeRetriever(pack.knowledge);
  const card = retriever.buildOfflineFlashcard(question, "manual");

  if (!card) {
    console.log(`No grounded answer found in ${packDir} for: "${question}"`);
    return;
  }

  console.log(`Q: ${card.question}`);
  console.log(`Question term coverage: ${Math.round(card.confidence * 100)}%\n`);
  console.log("Key Points:");
  for (const bullet of card.answerBullets) {
    console.log(`  • ${bullet}`);
  }
  console.log("\nCitations:");
  for (const cite of card.citations) {
    console.log(`  - ${cite.filePath}:${cite.lineStart}-${cite.lineEnd} [${cite.heading}]`);
  }
}

function runInspect(args: string[]): void {
  const [packDir] = args;
  if (!packDir) {
    throw new Error("Usage: demo-twin inspect <packDir>");
  }

  const pack = loadDemoPack(packDir);
  console.log(summarizePack(pack));

  console.log("\nTop UI Functions:");
  for (const fn of pack.functions.slice(0, 20)) {
    const primaryTarget = fn.steps[0]?.target?.[0];
    const targetDesc = primaryTarget
      ? primaryTarget.kind === "dataUi"
        ? `[data-ui="${primaryTarget.value}"]`
        : primaryTarget.kind === "testId"
          ? `[data-testid="${primaryTarget.value}"]`
          : primaryTarget.kind === "css"
            ? primaryTarget.selector
            : `${primaryTarget.kind}`
      : (fn.steps[0]?.url ?? fn.steps[0]?.op);
    console.log(`  - ${fn.id} (${fn.pageHint ?? "/"}) -> ${targetDesc}`);
  }
  if (pack.functions.length > 20) {
    console.log(`  ... and ${pack.functions.length - 20} more`);
  }

  console.log("\nDemo Script Beats:");
  for (const beat of pack.script.beats.slice(0, 20)) {
    const calls = beat.functionCalls.map((c) => c.functionId).join(", ") || "narration";
    console.log(
      `  ${String(beat.index + 1).padStart(2, "0")}. [${beat.triggerMode}] ${beat.scene} — ${beat.title} (${calls})`
    );
  }
  if (pack.script.beats.length > 20) {
    console.log(`  ... and ${pack.script.beats.length - 20} more`);
  }

  const fileCounts = new Map<string, number>();
  for (const chunk of pack.knowledge.chunks) {
    fileCounts.set(chunk.filePath, (fileCounts.get(chunk.filePath) ?? 0) + 1);
  }
  const topFiles = Array.from(fileCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  console.log("\nTop Knowledge Sources:");
  for (const [filePath, count] of topFiles) {
    console.log(`  - ${filePath} (${count} chunk${count === 1 ? "" : "s"})`);
  }
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  // Strip optional leading "--" forwarded by pnpm scripts
  const args = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;
  const cmd = args[0];

  if (!cmd || cmd === "-h" || cmd === "--help") {
    printHelp();
    return;
  }

  if (cmd === "init") {
    await runInit(args.slice(1));
  } else if (cmd === "qa") {
    runQa(args.slice(1));
  } else if (cmd === "inspect") {
    runInspect(args.slice(1));
  } else {
    throw new Error(`Unknown command: ${cmd}`);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
