import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  DemoPackSchema,
  DemoScriptSchema,
  KnowledgeIndexSchema,
  KnowledgeRetriever,
  UIFunctionSchema,
  matchArmedBeat,
  resolveFunctionSteps,
} from "@demo-twin/core";
import {
  analyzeRepo,
  enrichDemoPack,
  loadDemoPack,
  writeDemoPack,
} from "../index.js";

const tempDirs: string[] = [];

function createTempRepo(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeRel(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  mkdirSync(resolve(full, ".."), { recursive: true });
  writeFileSync(full, content, "utf8");
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("@demo-twin/analyzer synthetic React repo", () => {
  it("extracts fill_, select_, click_, highlight_ functions, parses Markdown script, builds doc+code knowledge, and round-trips DemoPack", async () => {
    const repo = createTempRepo("demo-twin-synth-");

    writeRel(
      repo,
      "package.json",
      JSON.stringify({ name: "@acme/pulse-analytics", version: "1.0.0" }, null, 2)
    );

    writeRel(
      repo,
      "src/app/page.tsx",
      `import { SearchBar } from "../components/search-bar";
export default function HomePage() {
  return <main><SearchBar /></main>;
}
`
    );

    writeRel(
      repo,
      "src/app/reports/page.tsx",
      `export default function ReportsPage() {
  return <section data-ui="reports-summary"><h1>Reports</h1></section>;
}
`
    );

    writeRel(
      repo,
      "src/components/search-bar.tsx",
      `"use client";
import React from "react";

export function SearchBar() {
  const [query, setQuery] = React.useState<string>("");
  const [region, setRegion] = React.useState("us");
  return (
    <section data-ui="analytics-panel">
      <form onSubmit={(e) => e.preventDefault()}>
        <input
          type="text"
          data-ui="metric-search-input"
          data-testid="search-box"
          placeholder="Ask about revenue or CPA..."
          aria-label="Metric search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" data-ui="run-search-btn">Run Search</button>
      </form>
      <select
        data-ui="region-filter"
        aria-label="Region"
        value={region}
        onChange={(e) => setRegion(e.target.value)}
      >
        <option value="all">All regions</option>
        <option value="us">United States</option>
        <option value="eu">Europe</option>
        <option value="apac">APAC</option>
      </select>
      <button type="button" data-ui="export-pdf-btn" onClick={() => console.log("export")}>
        Export PDF
      </button>
    </section>
  );
}
`
    );

    writeRel(
      repo,
      "README.md",
      `# Pulse Analytics

Pulse Analytics is a multi-tenant marketing intelligence workbench.

## Architecture Overview

Queries run against the governed warehouse using per-request tokens. Every chart enforces strict tenant isolation.

## Row-Level Security

All fact tables apply a single combined row-level security predicate matching both \`TENANT_ID\` and authorized \`BRAND_ID\` values from the signed session token. Deny-by-default rules return zero rows when no token claim is present.
`
    );

    writeRel(
      repo,
      "src/lib/rls-isolation.ts",
      `// Enforce multi-tenant row-level security and tenant isolation on every query.
export interface TenantClaim {
  tenantId: string;
  brandIds: string[];
}

export function buildRlsPredicate(claim: TenantClaim): string {
  if (!claim.tenantId || claim.brandIds.length === 0) {
    return "1 = 0"; // deny by default
  }
  const brands = claim.brandIds.map((b) => "'" + b + "'").join(", ");
  return \`TENANT_ID = '\${claim.tenantId}' AND BRAND_ID IN (\${brands})\`;
}
`
    );

    writeRel(
      repo,
      "docs/DEMO-SCRIPT.md",
      `# Pulse Live Demo

## Scene 1 · Metric Search (2 min)

> Let me start by asking a natural language question directly in the search bar.

[Type: "CPA by platform, last 14 days" in Metric search]

**Expected:** Chart renders platform CPA breakdown.

## Scene 2 · Regional Breakdown (1 min)

> Now let us filter down to Europe and export the report.

[Select: "eu" in Region]

[Click: Export PDF]
`
    );

    const pack = await analyzeRepo({
      repoPath: repo,
      targetUrl: "http://localhost:3000",
      offline: true,
    });

    // Strict Zod schema validation
    expect(() => DemoPackSchema.parse(pack)).not.toThrow();
    expect(() => z.array(UIFunctionSchema).parse(pack.functions)).not.toThrow();
    expect(() => DemoScriptSchema.parse(pack.script)).not.toThrow();
    expect(() => KnowledgeIndexSchema.parse(pack.knowledge)).not.toThrow();

    expect(pack.targetUrl).toBe("http://localhost:3000");

    // Verify fill_ function with resilient ordered locators + submit step
    const fillSearch = pack.functions.find((f) => f.id === "fill_metric_search_input");
    expect(fillSearch).toBeDefined();
    expect(fillSearch!.parameters[0]?.name).toBe("query");
    expect(fillSearch!.steps[0]).toMatchObject({
      op: "fill",
      value: "{{query}}",
      replace: false,
      typingDelayMs: 22,
    });
    const locatorKinds = fillSearch!.steps[0].target?.map((t) => t.kind);
    expect(locatorKinds).toEqual(["dataUi", "testId", "placeholder", "label", "css"]);
    expect(fillSearch!.steps).toHaveLength(1);

    // Verify resolveFunctionSteps interpolates {{query}}
    const resolvedSteps = resolveFunctionSteps(fillSearch!, { query: "ROAS by channel" });
    expect(resolvedSteps[0].value).toBe("ROAS by channel");

    // Verify select_ function with extracted enumValues
    const selectRegion = pack.functions.find((f) => f.id === "select_region_filter");
    expect(selectRegion).toBeDefined();
    expect(selectRegion!.steps[0].op).toBe("select");
    expect(selectRegion!.parameters[0]?.enumValues).toEqual(["all", "us", "eu", "apac"]);

    // Verify click_ and highlight_ functions
    const exportBtn = pack.functions.find((f) => f.id === "click_export_pdf_btn");
    expect(exportBtn).toBeDefined();
    expect(exportBtn!.steps[0].op).toBe("click");

    const panelHighlight = pack.functions.find((f) => f.id === "highlight_analytics_panel");
    expect(panelHighlight).toBeDefined();
    expect(panelHighlight!.steps[0].op).toBe("highlight");

    // Verify script parsing & linking to UIFunction IDs + quoted payload
    expect(pack.script.title).toBe("Pulse Live Demo");
    expect(pack.script.beats.length).toBeGreaterThanOrEqual(3);

    const searchBeat = pack.script.beats.find((b) =>
      b.functionCalls.some((c) => c.functionId === "fill_metric_search_input")
    );
    expect(searchBeat).toBeDefined();
    expect(searchBeat!.functionCalls[0].args.query).toBe("CPA by platform, last 14 days");
    expect(searchBeat!.expectedOutcome).toContain("platform CPA breakdown");

    const selectBeat = pack.script.beats.find((b) =>
      b.functionCalls.some((c) => c.functionId === "select_region_filter")
    );
    expect(selectBeat).toBeDefined();
    expect(selectBeat!.functionCalls[0].args.value).toBe("eu");

    const exportBeat = pack.script.beats.find((b) =>
      b.functionCalls.some((c) => c.functionId === "click_export_pdf_btn")
    );
    expect(exportBeat).toBeDefined();

    // Verify knowledge index contains both doc and code chunks with accurate line ranges
    const docChunks = pack.knowledge.chunks.filter((c) => c.sourceType === "doc");
    const codeChunks = pack.knowledge.chunks.filter((c) => c.sourceType === "code");
    expect(docChunks.length).toBeGreaterThan(0);
    expect(codeChunks.length).toBeGreaterThan(0);
    expect(codeChunks.some((c) => c.filePath === "src/lib/rls-isolation.ts")).toBe(true);

    const retriever = new KnowledgeRetriever(pack.knowledge);
    const card = retriever.buildOfflineFlashcard("How does row-level security and tenant isolation work?");
    expect(card).not.toBeNull();
    expect(card!.citations.length).toBeGreaterThan(0);
    for (const cite of card!.citations) {
      expect(cite.lineStart).toBeGreaterThanOrEqual(1);
      expect(cite.lineEnd).toBeGreaterThanOrEqual(cite.lineStart);
    }
    const citedFiles = card!.citations.map((c) => c.filePath);
    expect(citedFiles.some((f) => f === "README.md" || f === "src/lib/rls-isolation.ts")).toBe(true);

    // Verify writeDemoPack & loadDemoPack round-trip (both with pack.json and fallback without pack.json)
    const outDir = join(repo, ".demo-twin");
    const written = writeDemoPack(pack, outDir);
    expect(existsSync(written.functionsPath)).toBe(true);
    expect(existsSync(written.scriptPath)).toBe(true);
    expect(existsSync(written.knowledgePath)).toBe(true);
    expect(existsSync(written.packPath)).toBe(true);

    const reloaded = loadDemoPack(outDir);
    expect(reloaded.packId).toBe(pack.packId);
    expect(reloaded.functions.length).toBe(pack.functions.length);

    // Also test loading from individual files if pack.json is deleted
    unlinkSync(written.packPath);
    const reloadedFromParts = loadDemoPack(outDir);
    expect(reloadedFromParts.functions.length).toBe(pack.functions.length);
    expect(reloadedFromParts.script.beats.length).toBe(pack.script.beats.length);
  });

  it("auto-synthesizes a valid happy-path DemoScript when no Markdown script exists", async () => {
    const repo = createTempRepo("demo-twin-noscript-");

    writeRel(
      repo,
      "index.html",
      `<!doctype html>
<html>
  <body>
    <textarea data-ui="prompt-box" placeholder="Enter your question"></textarea>
    <select data-ui="channel-select" aria-label="Channel">
      <option value="all">All</option>
      <option value="tiktok">TikTok</option>
      <option value="meta">Meta</option>
    </select>
    <button data-ui="generate-btn">Generate Report</button>
  </body>
</html>
`
    );

    const pack = await analyzeRepo({ repoPath: repo, offline: true });
    expect(() => DemoPackSchema.parse(pack)).not.toThrow();

    expect(pack.functions.some((f) => f.id === "fill_prompt_box")).toBe(true);
    expect(pack.functions.some((f) => f.id === "select_channel_select")).toBe(true);
    expect(pack.functions.some((f) => f.id === "click_generate_btn")).toBe(true);

    expect(pack.script.beats.length).toBeGreaterThanOrEqual(3);
    // Verify sequential beat indexes and triggerPhrases matching with matchArmedBeat
    pack.script.beats.forEach((beat, idx) => {
      expect(beat.index).toBe(idx);
      expect(beat.triggerPhrases.length).toBeGreaterThan(0);
    });

    const firstAutoBeat = pack.script.beats.find((b) => b.triggerMode === "auto");
    expect(firstAutoBeat).toBeDefined();
    const matchRes = matchArmedBeat(firstAutoBeat!.triggerPhrases[0], firstAutoBeat!, true);
    expect(matchRes.matched).toBe(true);

    // Offline enricher returns pack untouched without network call
    const enrichRes = await enrichDemoPack(pack, { offline: true });
    expect(enrichRes.enriched).toBe(false);
    expect(enrichRes.reason).toBe("offline");
  });
});

describe("@demo-twin/analyzer synthetic multi-tenant repo", () => {
  it("merges Radix selects, links script payloads, and cites isolation code", async () => {
    const repo = createTempRepo("dt-tenant-");
    writeRel(
      repo,
      "src/Workspace.tsx",
      `export function Workspace() {
        return (
          <main>
            <button data-ui="tenant-switcher">Switch workspace</button>
            <button data-ui="alert-evidence-toggle">Show evidence</button>
            <Select>
              <SelectTrigger data-ui="report-platform"><SelectValue placeholder="Platform" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="web">Web</SelectItem>
                <SelectItem value="mobile">Mobile</SelectItem>
              </SelectContent>
            </Select>
            <textarea data-ui="assistant-composer-input" placeholder="Ask a question" />
          </main>
        );
      }`
    );
    writeRel(
      repo,
      "tools/check-isolation.mjs",
      `// Tenant isolation check: row-level security must scope every query to TENANT_ID.
export function assertTenantIsolation(rows, tenantId) {
  return rows.every((row) => row.tenant_id === tenantId);
}
`
    );
    writeRel(
      repo,
      "demo/SCRIPT.md",
      `# Example Workspace Demo

## Scene 1: Evidence

[Click: Show evidence]

Open the evidence behind this alert.

## Scene 2: Isolation

[Click: Switch workspace]

Switch to the other customer's workspace.

[Type in the assistant composer: "Show me revenue for Example Tenant B"]

Ask about a tenant this user cannot see.
`
    );

    const pack = await analyzeRepo({ repoPath: repo, offline: true });
    expect(() => DemoPackSchema.parse(pack)).not.toThrow();

    const ids = pack.functions.map((f) => f.id);
    expect(ids).toContain("fill_assistant_composer_input");
    expect(ids.filter((id) => id.includes("report_platform"))).toEqual(["select_report_platform"]);

    // demo/SCRIPT.md is discovered without an explicit path
    expect(pack.script.title).toContain("Example Workspace");
    const calls = pack.script.beats.flatMap((b) => b.functionCalls);
    expect(calls.map((c) => c.functionId)).toEqual(
      expect.arrayContaining(["click_alert_evidence_toggle", "click_tenant_switcher"])
    );
    expect(
      calls.some(
        (c) =>
          c.functionId === "fill_assistant_composer_input" &&
          String(c.args.query ?? "").includes("Example Tenant B")
      )
    ).toBe(true);

    const code = pack.knowledge.chunks.filter((c) => c.sourceType === "code");
    expect(code.some((c) => c.filePath.endsWith("check-isolation.mjs"))).toBe(true);

    const card = new KnowledgeRetriever(pack.knowledge).buildOfflineFlashcard(
      "How does tenant isolation work?"
    );
    expect(card?.citations.some((c) => c.filePath.endsWith("check-isolation.mjs"))).toBe(true);
    for (const cite of card!.citations) {
      expect(cite.lineStart).toBeGreaterThanOrEqual(1);
      expect(cite.lineEnd).toBeGreaterThanOrEqual(cite.lineStart);
    }
  });
});

// Optional: point at any local checkout to smoke-test the analyzer on a larger app.
const referenceRepo = process.env.DEMO_TWIN_REFERENCE_REPO?.trim();

describe.skipIf(!referenceRepo)("@demo-twin/analyzer on DEMO_TWIN_REFERENCE_REPO", () => {
  it("produces a schema-valid pack with linked beats and indexed knowledge", async () => {
    const pack = await analyzeRepo({ repoPath: resolve(referenceRepo!), offline: true });
    expect(() => DemoPackSchema.parse(pack)).not.toThrow();
    expect(() => z.array(UIFunctionSchema).parse(pack.functions)).not.toThrow();
    expect(() => DemoScriptSchema.parse(pack.script)).not.toThrow();
    expect(() => KnowledgeIndexSchema.parse(pack.knowledge)).not.toThrow();
    expect(pack.functions.length).toBeGreaterThan(0);
    expect(pack.knowledge.chunks.length).toBeGreaterThan(0);

    const ids = new Set(pack.functions.map((f) => f.id));
    const calls = pack.script.beats.flatMap((b) => b.functionCalls);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((c) => !ids.has(c.functionId))).toEqual([]);
  });
});
