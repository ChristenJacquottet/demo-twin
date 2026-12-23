#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  AnalyzeRepoInputShape,
  ExportVideoTimelineInputShape,
  InspectPackInputShape,
  QueryRepoQAInputShape,
  VerifyDemoPackInputShape,
  handleAnalyzeRepo,
  handleExportVideoTimeline,
  handleInspectPack,
  handleQueryRepoQA,
  handleVerifyDemoPack,
} from "./tools.js";

function toToolResult(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function toToolError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: message }, null, 2),
      },
    ],
  };
}

/**
 * Create a configured Demo Twin MCP server registering all 5 Demo Pack & verification tools:
 * - `analyze_repo`
 * - `inspect_pack`
 * - `query_repo_qa`
 * - `verify_demo_pack`
 * - `export_video_timeline`
 */
export function createDemoTwinMcpServer(): McpServer {
  const server = new McpServer({
    name: "demo-twin",
    version: "0.1.0",
  });

  server.registerTool(
    "analyze_repo",
    {
      title: "Analyze Repository for Demo Pack",
      description:
        "Statically scan a local web app repository to discover interactive UI functions, parse or synthesize a beat-by-beat demo script, build a file:line-cited knowledge index, and write a validated .demo-twin Demo Pack to disk.",
      inputSchema: AnalyzeRepoInputShape,
    },
    async (args) => {
      try {
        const result = await handleAnalyzeRepo(args);
        return toToolResult(result);
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  server.registerTool(
    "inspect_pack",
    {
      title: "Inspect Demo Pack",
      description:
        "Load a generated .demo-twin Demo Pack directory (or pack.json) and return a full structured overview of UI functions, demo script beats, and knowledge source statistics.",
      inputSchema: InspectPackInputShape,
    },
    async (args) => {
      try {
        const result = handleInspectPack(args);
        return toToolResult(result);
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  server.registerTool(
    "query_repo_qa",
    {
      title: "Query Repository Q&A with Citations",
      description:
        "Answer architectural, security, or codebase questions using a Demo Pack's offline BM25 KnowledgeRetriever, returning structured answer bullets, a concise spoken summary, confidence score, and exact filePath:lineStart-lineEnd citations.",
      inputSchema: QueryRepoQAInputShape,
    },
    async (args) => {
      try {
        const result = handleQueryRepoQA(args);
        return toToolResult(result);
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  server.registerTool(
    "verify_demo_pack",
    {
      title: "Verify Demo Pack Against Live URL",
      description:
        "Execute every beat and UI selector in a Demo Pack against a live localhost or deployed URL via Playwright, returning receipts, checked outcomes, a timeline summary, and optionally a full production timeline via exportTimelinePath. This executes real actions.",
      inputSchema: VerifyDemoPackInputShape,
    },
    async (args) => {
      try {
        const result = await handleVerifyDemoPack(args);
        return toToolResult(result);
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  server.registerTool(
    "export_video_timeline",
    {
      title: "Export Video Production Timeline",
      description:
        "Start a new rehearsal that executes real actions. To reuse verification, set exportTimelinePath on verify_demo_pack instead. This tool will write a timed Screen Studio, Remotion, and ElevenLabs narration production timeline JSON to outPath.",
      inputSchema: ExportVideoTimelineInputShape,
    },
    async (args) => {
      try {
        const result = await handleExportVideoTimeline(args);
        return toToolResult(result);
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  return server;
}

/**
 * Start the Demo Twin MCP server over stdio transport.
 */
export async function startDemoTwinMcpServer(): Promise<McpServer> {
  const server = createDemoTwinMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const selfPath = realpathSync(fileURLToPath(import.meta.url));
    const argPath = realpathSync(resolve(entry));
    return process.platform === "win32"
      ? selfPath.toLowerCase() === argPath.toLowerCase()
      : selfPath === argPath;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  startDemoTwinMcpServer().catch((err: unknown) => {
    console.error(
      "[demo-twin-mcp] Fatal error:",
      err instanceof Error ? err.stack ?? err.message : String(err)
    );
    process.exit(1);
  });
}
