import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createDemoTwinMcpServer,
  handleAnalyzeRepo,
  handleInspectPack,
  handleQueryRepoQA,
} from "../index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const sampleAppDir = resolve(__dirname, "../../../../fixtures/sample-app");

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("@demo-twin/mcp", () => {
  it("initializes createDemoTwinMcpServer cleanly and exposes all 5 MCP tools", async () => {
    const server = createDemoTwinMcpServer();
    expect(server).toBeDefined();

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({
      name: "demo-twin-mcp-test-client",
      version: "0.1.0",
    });

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const { tools } = await client.listTools();
      const toolNames = tools.map((t) => t.name).sort();

      expect(toolNames).toEqual([
        "analyze_repo",
        "export_video_timeline",
        "inspect_pack",
        "query_repo_qa",
        "verify_demo_pack",
      ]);

      for (const tool of tools) {
        expect(tool.description?.length).toBeGreaterThan(10);
        expect(tool.inputSchema.type).toBe("object");
      }
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it("runs handleAnalyzeRepo -> handleInspectPack -> handleQueryRepoQA against fixtures/sample-app", async () => {
    expect(existsSync(sampleAppDir)).toBe(true);
    const tempOutDir = join(makeTempDir("demo-twin-mcp-pack-"), ".demo-twin");

    // 1. Analyze repo and write Demo Pack to temp dir
    const analyzed = await handleAnalyzeRepo({
      repoPath: sampleAppDir,
      targetUrl: "http://localhost:5173",
      outDir: tempOutDir,
      offline: true,
    });

    expect(analyzed.outDir).toBe(resolve(tempOutDir));
    expect(analyzed.functionCount).toBeGreaterThan(0);
    expect(analyzed.beatCount).toBeGreaterThan(0);
    expect(analyzed.knowledgeChunkCount).toBeGreaterThan(0);
    expect(analyzed.sampleFunctionIds.length).toBeGreaterThan(0);
    expect(analyzed.targetUrl).toBe("http://localhost:5173");

    expect(existsSync(analyzed.files.packPath)).toBe(true);
    expect(existsSync(analyzed.files.functionsPath)).toBe(true);
    expect(existsSync(analyzed.files.scriptPath)).toBe(true);
    expect(existsSync(analyzed.files.knowledgePath)).toBe(true);

    // 2. Inspect generated Demo Pack
    const inspected = handleInspectPack({ packDir: tempOutDir });

    expect(inspected.packId).toBe(analyzed.packId);
    expect(inspected.summary.functionCount).toBe(analyzed.functionCount);
    expect(inspected.summary.beatCount).toBe(analyzed.beatCount);
    expect(inspected.summary.knowledgeChunkCount).toBe(analyzed.knowledgeChunkCount);
    expect(inspected.functions.length).toBe(analyzed.functionCount);
    expect(inspected.script.beats.length).toBe(analyzed.beatCount);
    expect(inspected.knowledge.totalChunks).toBe(analyzed.knowledgeChunkCount);
    expect(
      inspected.knowledge.files.some((f) => f.filePath.includes("ARCHITECTURE.md"))
    ).toBe(true);

    // Confirm known interactive controls from sample-app are present
    const fnIds = new Set(inspected.functions.map((f) => f.id));
    expect(fnIds.has("fill_search_app_input")).toBe(true);
    expect(fnIds.has("select_tenant_switcher")).toBe(true);

    // 3. Query Repo Q&A for Row-Level Security / Tenant Isolation
    const qa = handleQueryRepoQA({
      packDir: tempOutDir,
      question: "How does row-level security and tenant isolation work?",
    });

    expect(qa.found).toBe(true);
    expect(qa.confidence).toBeGreaterThan(0.4);
    expect(qa.answerBullets.length).toBeGreaterThan(0);
    expect(qa.spokenSummary.length).toBeGreaterThan(20);
    expect(qa.citations.length).toBeGreaterThan(0);
    expect(qa.citationRefs.length).toBe(qa.citations.length);

    for (const cite of qa.citations) {
      expect(cite.ref).toBe(`${cite.filePath}:${cite.lineStart}-${cite.lineEnd}`);
      expect(cite.lineStart).toBeGreaterThanOrEqual(1);
      expect(cite.lineEnd).toBeGreaterThanOrEqual(cite.lineStart);
      expect(cite.snippet.length).toBeGreaterThan(0);
    }

    const combinedQa = `${qa.spokenSummary} ${qa.answerBullets.join(" ")} ${qa.citationRefs.join(" ")}`.toLowerCase();
    expect(
      combinedQa.includes("rls") ||
        combinedQa.includes("tenant") ||
        combinedQa.includes("isolation") ||
        combinedQa.includes("brand_id")
    ).toBe(true);
    expect(
      qa.citations.some((c) => c.filePath.toLowerCase().includes("architecture.md"))
    ).toBe(true);

    // 4. Unmatched question degrades gracefully
    const miss = handleQueryRepoQA({
      packDir: tempOutDir,
      question: "zxqjvkpwlmfn",
    });
    expect(miss.found).toBe(false);
    expect(miss.citations).toEqual([]);
    expect(miss.confidence).toBe(0);

    // 5. End-to-end MCP tool call via InMemoryTransport for query_repo_qa
    const server = createDemoTwinMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({
      name: "demo-twin-mcp-e2e-client",
      version: "0.1.0",
    });

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const response = await client.callTool({
        name: "query_repo_qa",
        arguments: {
          packDir: tempOutDir,
          question: "How does row-level security enforce tenant isolation?",
        },
      });

      expect(response.isError).not.toBe(true);
      const firstBlock = Array.isArray(response.content) ? response.content[0] : undefined;
      expect(firstBlock?.type).toBe("text");
      const parsed = JSON.parse(
        firstBlock && firstBlock.type === "text" ? firstBlock.text : "{}"
      ) as { found?: boolean; citationRefs?: string[]; answerBullets?: string[] };

      expect(parsed.found).toBe(true);
      expect(parsed.answerBullets && parsed.answerBullets.length).toBeGreaterThan(0);
      expect(parsed.citationRefs && parsed.citationRefs.length).toBeGreaterThan(0);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
