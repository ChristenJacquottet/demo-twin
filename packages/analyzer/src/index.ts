import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { z } from "zod";
import {
  DemoPackSchema,
  DemoScriptSchema,
  KnowledgeIndexSchema,
  UIFunctionSchema,
  type DemoPack,
} from "@demo-twin/core";
import { humanizeSlug, scanRepo, slugify } from "./scanner.js";
import { buildKnowledgeIndex } from "./knowledge-builder.js";
import { buildDemoScript } from "./script-builder.js";
import { applyReview } from "./review.js";
import { enrichDemoPack } from "./llm-enricher.js";

export interface AnalyzeRepoOptions {
  repoPath: string;
  targetUrl?: string;
  scriptPath?: string;
  offline?: boolean;
  packName?: string;
  packId?: string;
}

export interface WrittenDemoPackPaths {
  outDir: string;
  packPath: string;
  functionsPath: string;
  scriptPath: string;
  knowledgePath: string;
}

function inferRepoName(absRepoPath: string): string {
  const pkgPath = join(absRepoPath, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: string };
      if (pkg.name && typeof pkg.name === "string") {
        const clean = pkg.name.replace(/^@[^/]+\//, "").trim();
        if (clean) return humanizeSlug(clean);
      }
    } catch {
      // ignore invalid package.json
    }
  }
  return humanizeSlug(basename(absRepoPath) || "demo");
}

/**
 * Analyze a repository statically (plus optional OpenAI polish when online & keyed)
 * and return a Zod-validated DemoPack containing UI functions, DemoScript, and KnowledgeIndex.
 */
export async function analyzeRepo(options: AnalyzeRepoOptions): Promise<DemoPack> {
  const absRepo = resolve(options.repoPath);
  if (!existsSync(absRepo)) {
    throw new Error(`Repository path does not exist: ${absRepo}`);
  }

  const name = options.packName?.trim() || inferRepoName(absRepo);
  const packId = options.packId?.trim() || slugify(basename(absRepo) || name) || "demo_pack";

  const scan = scanRepo(absRepo);
  const knowledge = buildKnowledgeIndex(packId, scan.files);
  const { script } = buildDemoScript({
    demoId: packId,
    title: name,
    repoPath: absRepo,
    files: scan.files,
    functions: scan.functions,
    scriptPath: options.scriptPath,
    targetUrl: options.targetUrl,
  });

  // Validate individual artifacts before assembling DemoPack
  const validatedFunctions = z.array(UIFunctionSchema).parse(scan.functions);
  const validatedScript = DemoScriptSchema.parse(script);
  const validatedKnowledge = KnowledgeIndexSchema.parse(knowledge);

  const basePack: DemoPack = DemoPackSchema.parse({
    schemaVersion: 1,
    packId,
    name,
    repoPath: absRepo,
    ...(options.targetUrl ? { targetUrl: options.targetUrl } : {}),
    generatedAt: new Date().toISOString(),
    functions: validatedFunctions,
    script: validatedScript,
    knowledge: validatedKnowledge,
  });

  const enriched = await enrichDemoPack(basePack, {
    offline: options.offline,
    repoPath: absRepo,
  });

  return DemoPackSchema.parse({...enriched.pack,script:applyReview(absRepo,enriched.pack.script)});
}

/**
 * Write a validated DemoPack to disk as `functions.json`, `script.json`,
 * `knowledge.json`, and combined `pack.json`.
 */
export function writeDemoPack(pack: DemoPack, outDir?: string): WrittenDemoPackPaths {
  const validated = DemoPackSchema.parse(pack);
  const targetDir = resolve(
    outDir ?? (validated.repoPath ? join(validated.repoPath, ".demo-twin") : ".demo-twin")
  );

  mkdirSync(targetDir, { recursive: true });

  const functionsPath = join(targetDir, "functions.json");
  const scriptPath = join(targetDir, "script.json");
  const knowledgePath = join(targetDir, "knowledge.json");
  const packPath = join(targetDir, "pack.json");

  writeFileSync(functionsPath, JSON.stringify(validated.functions, null, 2) + "\n", "utf8");
  writeFileSync(scriptPath, JSON.stringify(validated.script, null, 2) + "\n", "utf8");
  writeFileSync(knowledgePath, JSON.stringify(validated.knowledge, null, 2) + "\n", "utf8");
  writeFileSync(packPath, JSON.stringify(validated, null, 2) + "\n", "utf8");

  return {
    outDir: targetDir,
    packPath,
    functionsPath,
    scriptPath,
    knowledgePath,
  };
}

/**
 * Load and Zod-validate a DemoPack from a `.demo-twin` directory (or direct path to `pack.json`).
 */
export function loadDemoPack(packDirOrFile: string): DemoPack {
  const resolved = resolve(packDirOrFile);
  if (!existsSync(resolved)) {
    throw new Error(`Demo pack path does not exist: ${resolved}`);
  }

  const stat = statSync(resolved);
  if (stat.isFile()) {
    const raw = JSON.parse(readFileSync(resolved, "utf8")) as unknown;
    return DemoPackSchema.parse(raw);
  }

  const packFile = join(resolved, "pack.json");
  if (existsSync(packFile)) {
    const raw = JSON.parse(readFileSync(packFile, "utf8")) as unknown;
    return DemoPackSchema.parse(raw);
  }

  // Fallback: assemble from individual files if pack.json isn't present
  const functionsPath = join(resolved, "functions.json");
  const scriptPath = join(resolved, "script.json");
  const knowledgePath = join(resolved, "knowledge.json");

  if (!existsSync(functionsPath) || !existsSync(scriptPath) || !existsSync(knowledgePath)) {
    throw new Error(
      `Demo pack directory is missing required files (pack.json or functions.json + script.json + knowledge.json): ${resolved}`
    );
  }

  const functions = z.array(UIFunctionSchema).parse(JSON.parse(readFileSync(functionsPath, "utf8")));
  const script = DemoScriptSchema.parse(JSON.parse(readFileSync(scriptPath, "utf8")));
  const knowledge = KnowledgeIndexSchema.parse(JSON.parse(readFileSync(knowledgePath, "utf8")));

  return DemoPackSchema.parse({
    schemaVersion: 1,
    packId: script.demoId,
    name: script.title,
    ...(script.targetUrl ? { targetUrl: script.targetUrl } : {}),
    generatedAt: knowledge.generatedAt,
    functions,
    script,
    knowledge,
  });
}

export * from "./scanner.js";
export * from "./knowledge-builder.js";
export * from "./script-builder.js";
export * from "./llm-enricher.js";
