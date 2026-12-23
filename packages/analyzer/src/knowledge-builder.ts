import { readFileSync } from "node:fs";
import { basename } from "node:path";
import {
  KnowledgeIndexSchema,
  tokenizeContent,
  type KnowledgeChunk,
  type KnowledgeIndex,
} from "@demo-twin/core";
import { slugify, type RepoFile } from "./scanner.js";

const MARKDOWN_EXTS = new Set([".md", ".mdx"]);
const CODE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".sql",
  ".py",
  ".yml",
  ".yaml",
  ".prisma",
  ".graphql",
]);

const HIGH_SIGNAL_FILENAME_RE =
  /(?:rls|isolation|tenant|auth|authz|security|schema|policy|rbac|abac|session|token|middleware|content-access|permission|branding)/i;

const SECURITY_TEST_FILENAME_RE = /(?:isolation|rls|security|auth)/i;

const HIGH_SIGNAL_CONTENT_RE =
  /\b(?:row[- ]level[- ]security|ENABLE ROW LEVEL SECURITY|CREATE POLICY|TENANT_ID|BRAND_ID|multi-tenant|tenant isolation)\b/i;

const PRIORITY_TECH_TERMS = new Set([
  "rls",
  "abac",
  "rbac",
  "jit",
  "sso",
  "jwt",
  "oauth",
  "auth",
  "authz",
  "authn",
  "tenant",
  "isolation",
  "security",
  "snowflake",
  "postgres",
  "neon",
  "dbt",
  "sql",
  "embed",
  "iframe",
  "sdk",
  "api",
  "token",
  "session",
  "cors",
  "csp",
  "schema",
  "prisma",
  "cpa",
  "roas",
  "ctr",
  "kpi",
  "pdf",
  "cache",
  "webhook",
  "mcp",
  "realtime",
  "webrtc",
  "playwright",
  "chrome",
  "branding",
  "portal",
  "pacing",
  "search",
  "searchdata",
  "policy",
  "permission",
  "encryption",
]);

const CODE_NOISE_TOKENS = new Set([
  "const",
  "let",
  "var",
  "function",
  "return",
  "import",
  "export",
  "default",
  "async",
  "await",
  "true",
  "false",
  "null",
  "undefined",
  "type",
  "interface",
  "string",
  "number",
  "boolean",
  "void",
  "from",
  "class",
  "new",
  "if",
  "else",
  "for",
  "while",
  "try",
  "catch",
  "throw",
  "props",
  "classname",
  "react",
  "div",
  "span",
  "px",
  "py",
  "flex",
  "gap",
  "text",
  "bg",
  "border",
  "rounded",
]);

const MAX_CHUNK_CHARS = 2400;
const MAX_CHUNK_LINES = 80;

export function extractKeywords(heading: string, filePath: string, content: string, maxKeywords = 14): string[] {
  const headingTokens = tokenizeContent(`${heading} ${filePath.replace(/[/.\\_-]+/g, " ")}`);
  const bodyTokens = tokenizeContent(content);

  const weights = new Map<string, number>();

  for (const tok of headingTokens) {
    if (tok.length < 2 || CODE_NOISE_TOKENS.has(tok) || /^\d+$/.test(tok)) continue;
    const bonus = PRIORITY_TECH_TERMS.has(tok) ? 6 : 3;
    weights.set(tok, (weights.get(tok) ?? 0) + bonus);
  }

  for (const tok of bodyTokens) {
    if (tok.length < 2 || CODE_NOISE_TOKENS.has(tok) || /^\d+$/.test(tok)) continue;
    const inc = PRIORITY_TECH_TERMS.has(tok) ? 3 : 1;
    weights.set(tok, (weights.get(tok) ?? 0) + inc);
  }

  return Array.from(weights.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxKeywords)
    .map(([tok]) => tok);
}

interface RawSection {
  heading: string;
  lineStart: number;
  lineEnd: number;
  lines: string[];
}

function splitLongSection(section: RawSection): RawSection[] {
  const fullText = section.lines.join("\n");
  if (fullText.length <= MAX_CHUNK_CHARS && section.lines.length <= MAX_CHUNK_LINES) {
    return [section];
  }

  const parts: RawSection[] = [];
  let curLines: string[] = [];
  let curStart = section.lineStart;
  let curChars = 0;
  let partIdx = 1;

  for (let i = 0; i < section.lines.length; i++) {
    const line = section.lines[i];
    const lineNum = section.lineStart + i;
    const wouldExceed =
      curLines.length > 0 &&
      (curChars + line.length + 1 > MAX_CHUNK_CHARS || curLines.length >= MAX_CHUNK_LINES);

    if (wouldExceed && (line.trim() === "" || curLines.length >= MAX_CHUNK_LINES + 10 || curChars >= MAX_CHUNK_CHARS)) {
      const trimmedEnd = trimTrailingBlankLineNum(curLines, curStart);
      if (trimmedEnd >= curStart) {
        parts.push({
          heading: partIdx === 1 ? section.heading : `${section.heading} (part ${partIdx})`,
          lineStart: curStart,
          lineEnd: trimmedEnd,
          lines: curLines.slice(0, trimmedEnd - curStart + 1),
        });
        partIdx++;
      }
      curLines = [];
      curChars = 0;
      curStart = lineNum;
      if (line.trim() === "") {
        curStart = lineNum + 1;
        continue;
      }
    }

    if (curLines.length === 0 && line.trim() === "") {
      curStart = lineNum + 1;
      continue;
    }
    curLines.push(line);
    curChars += line.length + 1;
  }

  if (curLines.length > 0) {
    const trimmedEnd = trimTrailingBlankLineNum(curLines, curStart);
    if (trimmedEnd >= curStart) {
      parts.push({
        heading: partIdx === 1 ? section.heading : `${section.heading} (part ${partIdx})`,
        lineStart: curStart,
        lineEnd: trimmedEnd,
        lines: curLines.slice(0, trimmedEnd - curStart + 1),
      });
    }
  }

  return parts.length > 0 ? parts : [section];
}

function trimTrailingBlankLineNum(lines: string[], lineStart: number): number {
  let end = lines.length - 1;
  while (end >= 0 && lines[end].trim() === "") end--;
  return lineStart + end;
}

/**
 * Split a Markdown document into heading-delimited chunks with exact 1-indexed lineStart/lineEnd.
 */
export function chunkMarkdownFile(
  relPath: string,
  content: string,
  sourceType: KnowledgeChunk["sourceType"]
): KnowledgeChunk[] {
  const lines = content.split(/\r?\n/);
  const sections: RawSection[] = [];

  let docTitle = basename(relPath).replace(/\.(?:md|mdx)$/i, "");
  let currentHeading = docTitle;
  let currentStart = 1;
  let currentLines: string[] = [];
  let inFence = false;
  let fenceChar = "";

  const flush = () => {
    // Strip leading blank lines while adjusting lineStart
    let startOffset = 0;
    while (startOffset < currentLines.length && currentLines[startOffset].trim() === "") {
      startOffset++;
    }
    const sliced = currentLines.slice(startOffset);
    const adjStart = currentStart + startOffset;
    const adjEnd = trimTrailingBlankLineNum(sliced, adjStart);
    if (adjEnd < adjStart) return;

    const finalLines = sliced.slice(0, adjEnd - adjStart + 1);
    const bodyText = finalLines.join("\n").trim();
    if (bodyText.length < 20) return;

    sections.push({
      heading: currentHeading,
      lineStart: adjStart,
      lineEnd: adjEnd,
      lines: finalLines,
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();

    // Track fenced code blocks so `# comments` inside code blocks aren't treated as headings
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1][0];
      } else if (trimmed.startsWith(fenceChar.repeat(3))) {
        inFence = false;
        fenceChar = "";
      }
      currentLines.push(line);
      continue;
    }

    if (!inFence) {
      const headingMatch = /^(#{1,3})\s+(.+?)\s*#*$/.exec(trimmed);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const headingText = headingMatch[2]
          .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
          .replace(/[*_`]/g, "")
          .trim();

        flush();
        if (level === 1 && docTitle === basename(relPath).replace(/\.(?:md|mdx)$/i, "")) {
          docTitle = headingText;
        }
        currentHeading = headingText;
        currentStart = lineNum;
        currentLines = [line];
        continue;
      }
    }

    currentLines.push(line);
  }

  flush();

  const fileSlug = slugify(relPath) || "doc";
  const chunks: KnowledgeChunk[] = [];
  let idx = 0;

  for (const sec of sections) {
    for (const part of splitLongSection(sec)) {
      const text = part.lines.join("\n").trim();
      if (text.length < 20) continue;
      idx++;
      chunks.push({
        id: `doc_${fileSlug}_${idx}`,
        filePath: relPath,
        lineStart: part.lineStart,
        lineEnd: part.lineEnd,
        heading: part.heading,
        content: text,
        keywords: extractKeywords(part.heading, relPath, text),
        sourceType,
      });
    }
  }

  return chunks;
}

function shouldIndexCodeFile(file: RepoFile, content: string): boolean {
  if (!CODE_EXTS.has(file.ext)) return false;

  // Skip noisy test files unless explicitly testing isolation/security/RLS/auth
  const isTestPath =
    /(?:^|\/)(?:__tests__|tests|test|spec)\//i.test(file.relPath) ||
    /\.(?:test|spec)\.[a-z]+$/i.test(file.relPath);
  if (isTestPath && !SECURITY_TEST_FILENAME_RE.test(file.relPath)) {
    return false;
  }

  if (HIGH_SIGNAL_FILENAME_RE.test(file.relPath)) return true;

  // For other code files (<= 64KB), index if content directly discusses RLS, isolation, or security
  if (file.size <= 64 * 1024 && HIGH_SIGNAL_CONTENT_RE.test(content)) {
    return true;
  }

  return false;
}

/**
 * Split a high-signal source code file into line-accurate chunks aligned on top-level declarations.
 */
export function chunkCodeFile(relPath: string, content: string): KnowledgeChunk[] {
  const lines = content.split(/\r?\n/);
  if (lines.length === 0) return [];

  const fileSlug = slugify(relPath) || "code";
  const base = basename(relPath);

  // Extract a friendly top-of-file comment if available
  const headerComments: string[] = [];
  for (let i = 0; i < Math.min(lines.length, 8); i++) {
    const t = lines[i].trim();
    if (t.startsWith("//") || t.startsWith("#") || t.startsWith("*") || t.startsWith("--")) {
      const cleaned = t.replace(/^(?:\/\/|#|--|\/?\*+)\s*/, "").replace(/\*\/$/, "").trim();
      if (cleaned.length >= 6 && !cleaned.startsWith("node ") && !cleaned.startsWith("eslint")) {
        headerComments.push(cleaned);
      }
    } else if (t.length > 0 && !t.startsWith("/*")) {
      break;
    }
  }

  const chunks: KnowledgeChunk[] = [];
  const TARGET_LINES = 55;
  let start = 0;
  let chunkIdx = 0;

  while (start < lines.length) {
    // Advance past leading blank lines
    while (start < lines.length && lines[start].trim() === "") start++;
    if (start >= lines.length) break;

    let end = Math.min(lines.length, start + TARGET_LINES);

    // If more lines remain, look for a clean boundary (blank line or top-level declaration) near target
    if (end < lines.length) {
      let bestBreak = end;
      for (let probe = Math.min(lines.length - 1, end + 15); probe >= start + 20; probe--) {
        const line = lines[probe];
        if (
          line.trim() === "" ||
          /^(?:export\s+)?(?:async\s+)?(?:function|class|const|interface|type|CREATE|ALTER|SELECT|def)\b/.test(line)
        ) {
          bestBreak = probe;
          break;
        }
      }
      end = bestBreak;
    }

    let lastNonBlank = end - 1;
    while (lastNonBlank > start && lines[lastNonBlank].trim() === "") lastNonBlank--;
    const slice = lines.slice(start, lastNonBlank + 1);
    let body = slice.join("\n").trim();

    if (body.length > MAX_CHUNK_CHARS) {
      body = body.slice(0, MAX_CHUNK_CHARS);
    }

    if (body.length >= 25) {
      chunkIdx++;
      const symbolMatch = /(?:export\s+)?(?:async\s+)?(?:function|class|const|CREATE\s+(?:TABLE|POLICY|VIEW))\s+([A-Za-z0-9_]+)/.exec(
        body
      );
      const heading =
        chunkIdx === 1 && headerComments.length > 0
          ? `${base}: ${headerComments[0].slice(0, 90)}`
          : symbolMatch
            ? `${base} — ${symbolMatch[1]}`
            : `${base} (lines ${start + 1}–${lastNonBlank + 1})`;

      chunks.push({
        id: `code_${fileSlug}_${chunkIdx}`,
        filePath: relPath,
        lineStart: start + 1,
        lineEnd: lastNonBlank + 1,
        heading,
        content: body,
        keywords: extractKeywords(heading, relPath, body),
        sourceType: "code",
      });
    }

    start = Math.max(lastNonBlank + 1, start + 1);
  }

  return chunks;
}

/**
 * Build a validated KnowledgeIndex from repository docs, scripts, and high-signal code files.
 */
export function buildKnowledgeIndex(demoId: string, files: RepoFile[]): KnowledgeIndex {
  const chunks: KnowledgeChunk[] = [];

  for (const file of files) {
    if (MARKDOWN_EXTS.has(file.ext)) {
      let content: string;
      try {
        content = readFileSync(file.absPath, "utf8");
      } catch {
        continue;
      }

      const isScriptDoc =
        /(?:^|\/)(?:DEMO-)?SCRIPT\.md$/i.test(file.relPath);
      const sourceType: KnowledgeChunk["sourceType"] = isScriptDoc ? "script" : "doc";
      chunks.push(...chunkMarkdownFile(file.relPath, content, sourceType));
      continue;
    }

    if (CODE_EXTS.has(file.ext)) {
      let content: string;
      try {
        content = readFileSync(file.absPath, "utf8");
      } catch {
        continue;
      }

      if (shouldIndexCodeFile(file, content)) {
        chunks.push(...chunkCodeFile(file.relPath, content));
      }
    }
  }

  // Ensure unique IDs deterministically
  const seenIds = new Set<string>();
  const dedupedChunks = chunks.map((c, idx) => {
    let id = c.id;
    if (seenIds.has(id)) {
      id = `${id}_${idx}`;
    }
    seenIds.add(id);
    return { ...c, id };
  });

  return KnowledgeIndexSchema.parse({
    schemaVersion: 1,
    demoId,
    generatedAt: new Date().toISOString(),
    chunks: dedupedChunks,
  });
}
