import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import type { ActionStep, FunctionParam, LocatorStrategy, UIFunction } from "@demo-twin/core";

export interface RepoFile {
  absPath: string;
  relPath: string; // POSIX forward slashes
  ext: string;
  size: number;
}

export interface DiscoveredRoute {
  path: string;
  label: string;
  description?: string;
  sourceFile: string;
}

export interface TourStepHint {
  target: string;
  title: string;
  body: string;
  path?: string;
}

export interface DiscoveredElement {
  kind: "input" | "select" | "click" | "highlight";
  tagName: string;
  sourceFile: string;
  line: number;
  pageHint?: string;
  componentHint?: string;
  dataUi?: string;
  testId?: string;
  ariaLabel?: string;
  placeholder?: string;
  role?: string;
  inputType?: string;
  nameAttr?: string;
  idAttr?: string;
  href?: string;
  titleAttr?: string;
  text?: string;
  enumValues?: string[];
  isInteractive: boolean;
}

export interface ScanResult {
  repoPath: string;
  files: RepoFile[];
  routes: DiscoveredRoute[];
  tourHints: Map<string, TourStepHint>;
  elements: DiscoveredElement[];
  functions: UIFunction[];
}

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".next",
  "build",
  ".demo-twin",
  ".fixtures",
  "coverage",
  ".turbo",
  ".vercel",
  ".cache",
  "out",
  ".pnpm-store",
]);

const SKIP_FILES = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "Cargo.lock",
  "Gemfile.lock",
  "poetry.lock",
]);

const BINARY_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".ico",
  ".bmp",
  ".tiff",
  ".pdf",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".mp4",
  ".mov",
  ".webm",
  ".mp3",
  ".wav",
  ".ogg",
  ".zip",
  ".tar",
  ".gz",
  ".7z",
  ".rar",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".wasm",
  ".sqlite",
  ".db",
  ".parquet",
  ".pyc",
]);

const UI_SCAN_EXTS = new Set([".tsx", ".jsx", ".html", ".htm"]);
const MAX_FILE_BYTES = 512 * 1024;

export function toPosixPath(p: string): string {
  return p.replace(/\\/g, "/");
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_")
    .slice(0, 48);
}

export function humanizeSlug(slug: string): string {
  const words = slug
    .replace(/[-_]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return slug;
  return words
    .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/**
 * Recursively walk a target repository while skipping build artifacts, lockfiles,
 * binary assets, and huge files. Returns deterministically sorted POSIX paths.
 */
export function walkRepoFiles(repoPath: string, maxBytes = MAX_FILE_BYTES): RepoFile[] {
  const root = resolve(repoPath);
  const results: RepoFile[] = [];

  function walk(dir: string): void {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      if (SKIP_FILES.has(entry.name)) continue;
      if (entry.name.endsWith(".min.js") || entry.name.endsWith(".min.css")) continue;

      const ext = extname(entry.name).toLowerCase();
      if (BINARY_EXTS.has(ext)) continue;

      const absPath = join(dir, entry.name);
      let size = 0;
      try {
        size = statSync(absPath).size;
      } catch {
        continue;
      }
      if (size === 0 || size > maxBytes) continue;

      const relPath = toPosixPath(relative(root, absPath));
      results.push({ absPath, relPath, ext, size });
    }
  }

  walk(root);
  return results;
}

/**
 * Collect simple exported string constants (e.g. `export const assistantName = "Ask Acme"`)
 * so JSX template literals and navigation configs resolve cleanly without executing code.
 */
function collectExportedStringConstants(files: RepoFile[]): Map<string, string> {
  const consts = new Map<string, string>();
  const constRe =
    /\bexport\s+const\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*string\s*)?=\s*(["'`])((?:\\.|(?!\2)[^\r\n]){1,80})\2/g;

  for (const file of files) {
    if (![".ts", ".tsx", ".js", ".jsx", ".mjs"].includes(file.ext)) continue;
    if (file.size > 32 * 1024) continue;
    if (/(?:^|\/)(?:__tests__|tests|test|spec)\//i.test(file.relPath)) continue;

    let content: string;
    try {
      content = readFileSync(file.absPath, "utf8");
    } catch {
      continue;
    }

    let m: RegExpExecArray | null;
    constRe.lastIndex = 0;
    while ((m = constRe.exec(content)) !== null) {
      const name = m[1];
      const val = m[3].trim();
      if (val && !val.includes("${") && !consts.has(name)) {
        consts.set(name, val);
      }
    }
  }
  return consts;
}

/**
 * Extract tour step descriptions & page hints from files like `tour-steps.ts`.
 */
export function parseTourSteps(files: RepoFile[]): Map<string, TourStepHint> {
  const hints = new Map<string, TourStepHint>();

  for (const file of files) {
    if (!/(?:^|\/)[^/]*tour[^/]*\.(?:ts|tsx|js|jsx|mjs)$/i.test(file.relPath)) continue;
    let content: string;
    try {
      content = readFileSync(file.absPath, "utf8");
    } catch {
      continue;
    }

    // Resolve simple constant state paths like `const HOME = { path: "/app", ... }`
    const statePaths = new Map<string, string>();
    const constStateRe =
      /const\s+([A-Z0-9_]+)\b[^=]*=\s*\{[^}]*\bpath\s*:\s*(["'`])((?:\\.|(?!\2).)*)\2/g;
    let m: RegExpExecArray | null;
    while ((m = constStateRe.exec(content)) !== null) {
      statePaths.set(m[1], m[3]);
    }

    // Match objects with `targets: [...]`
    const stepRe = /\{[^{}]*?\btargets\s*:\s*\[([^\]]*)\][\s\S]*?\}/g;
    while ((m = stepRe.exec(content)) !== null) {
      const block = m[0];
      const targetsRaw = m[1];
      const targets = Array.from(targetsRaw.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/g)).map(
        (x) => x[2]
      );
      if (targets.length === 0) continue;

      const titleMatch = /\btitle\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(block);
      const bodyMatch = /\bbody\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(block);
      const explicitPath = /\bpath\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(block);
      const spreadState = /\bstate\s*:\s*(?:\{\s*\.\.\.([A-Z0-9_]+)|([A-Z0-9_]+))/.exec(block);

      const path =
        explicitPath?.[2] ??
        (spreadState ? statePaths.get(spreadState[1] ?? spreadState[2]) : undefined);

      const title = titleMatch?.[2]?.trim() ?? "";
      const body = bodyMatch?.[2]?.trim() ?? "";

      for (const target of targets) {
        if (!hints.has(target)) {
          hints.set(target, { target, title, body, path });
        }
      }
    }
  }

  return hints;
}

/**
 * Discover routes from Next.js App/Pages router files and navigation configs.
 */
export function discoverRoutes(
  files: RepoFile[],
  stringConsts: Map<string, string> = new Map()
): {
  routes: DiscoveredRoute[];
  importToRoute: Map<string, string>;
} {
  const routeMap = new Map<string, DiscoveredRoute>();
  const importToRoute = new Map<string, string>();

  // 1. Next.js App Router pages: **/app/**/page.(tsx|jsx|ts|js)
  for (const file of files) {
    const appMatch = /(?:^|\/)app\/(.*\/)?page\.(?:tsx|jsx|ts|js)$/.exec(file.relPath);
    if (appMatch) {
      const rawSegments = (appMatch[1] ?? "")
        .split("/")
        .filter(Boolean)
        .filter((seg) => !(seg.startsWith("(") && seg.endsWith(")")));
      // Skip dynamic catch-all or single-param detail routes for top-level navigation
      const isDynamic = rawSegments.some((s) => s.startsWith("["));
      const routePath = "/" + rawSegments.join("/");

      if (!isDynamic) {
        const lastSeg = rawSegments[rawSegments.length - 1] ?? "home";
        const label = routePath === "/" ? "Home" : humanizeSlug(lastSeg);
        if (!routeMap.has(routePath)) {
          routeMap.set(routePath, {
            path: routePath,
            label,
            sourceFile: file.relPath,
          });
        }
      }

      // Inspect imports in page.tsx to map components back to their route
      try {
        const src = readFileSync(file.absPath, "utf8");
        const importRe = /from\s+["']([^"']+)["']/g;
        let im: RegExpExecArray | null;
        while ((im = importRe.exec(src)) !== null) {
          const spec = im[1];
          if (spec.startsWith(".") || spec.startsWith("@/")) {
            const base = basename(spec).replace(/\.(?:tsx|jsx|ts|js|mjs)$/, "");
            if (base && !importToRoute.has(base)) {
              importToRoute.set(base, routePath);
            }
          }
        }
      } catch {
        // ignore read error
      }
      continue;
    }

    // 2. Pages router: **/pages/**/*.(tsx|jsx)
    const pagesMatch = /(?:^|\/)pages\/(.+)\.(?:tsx|jsx)$/.exec(file.relPath);
    if (pagesMatch) {
      const segs = pagesMatch[1].split("/");
      const last = segs[segs.length - 1];
      if (last.startsWith("_") || segs[0] === "api") continue;
      if (segs.some((s) => s.startsWith("["))) continue;
      if (last === "index") segs.pop();
      const routePath = "/" + segs.join("/");
      const label = routePath === "/" ? "Home" : humanizeSlug(segs[segs.length - 1] ?? "home");
      if (!routeMap.has(routePath)) {
        routeMap.set(routePath, { path: routePath, label, sourceFile: file.relPath });
      }
    }
  }

  // 3. Navigation config files (e.g. navigation.ts, routes.ts, sidebar.tsx)
  for (const file of files) {
    if (!/(?:nav|route|sidebar|menu)/i.test(file.relPath)) continue;
    if (![".ts", ".tsx", ".js", ".jsx", ".mjs"].includes(file.ext)) continue;

    let content: string;
    try {
      content = readFileSync(file.absPath, "utf8");
    } catch {
      continue;
    }

    const objRe = /\{[^{}]*?\b(?:href|path|to)\s*:\s*(["'`])(\/[^"'`#?]+)\1[^{}]*\}/g;
    let m: RegExpExecArray | null;
    while ((m = objRe.exec(content)) !== null) {
      const block = m[0];
      const routePath = m[2];
      const labelStrMatch = /\blabel\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(block);
      const labelIdentMatch = !labelStrMatch ? /\blabel\s*:\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(block) : null;
      const descMatch = /\bdescription\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(block);

      const rawLabel = labelStrMatch?.[2]?.trim();
      const resolvedIdent = labelIdentMatch ? stringConsts.get(labelIdentMatch[1]) : undefined;
      const desc = descMatch?.[2]?.trim();

      const existing = routeMap.get(routePath);
      const label =
        rawLabel ??
        resolvedIdent ??
        existing?.label ??
        humanizeSlug(routePath.split("/").pop() || "home");

      routeMap.set(routePath, {
        path: routePath,
        label,
        description: desc ?? existing?.description,
        sourceFile: existing?.sourceFile ?? file.relPath,
      });
    }
  }

  return { routes: Array.from(routeMap.values()), importToRoute };
}

interface ParsedTag {
  tagName: string;
  attrs: Record<string, string>;
  boolAttrs: Set<string>;
  startIdx: number;
  openEndIdx: number; // index right after `>` or `/>`
  selfClosing: boolean;
  line: number;
  innerHtml: string;
  innerText: string;
}

/** Compute 1-indexed line number for an offset. */
function buildLineLookup(src: string): (offset: number) => number {
  const lineStarts: number[] = [0];
  for (let i = 0; i < src.length; i++) {
    if (src.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  return (offset: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= offset) lo = mid + 1;
      else hi = mid - 1;
    }
    return hi + 1;
  };
}

/**
 * Strip comments from TSX/JSX/HTML while keeping string length identical
 * (replaces comments with spaces/newlines) so line numbers remain exact.
 */
function maskComments(src: string): string {
  const out = src.split("");
  const n = src.length;
  let i = 0;
  let quote: string | null = null;

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    if (quote) {
      if (ch === "\\" && i + 1 < n) {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }

    // HTML comment <!-- ... -->
    if (ch === "<" && src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      const stop = end === -1 ? n : end + 3;
      for (let k = i; k < stop; k++) {
        if (out[k] !== "\n" && out[k] !== "\r") out[k] = " ";
      }
      i = stop;
      continue;
    }

    // Line comment // ...
    if (ch === "/" && next === "/") {
      // Avoid stripping URLs like https:// inside JSX text
      const prev = i > 0 ? src[i - 1] : "";
      if (prev !== ":") {
        let k = i;
        while (k < n && src[k] !== "\n") {
          out[k] = " ";
          k++;
        }
        i = k;
        continue;
      }
    }

    // Block comment /* ... */
    if (ch === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      for (let k = i; k < stop; k++) {
        if (out[k] !== "\n" && out[k] !== "\r") out[k] = " ";
      }
      i = stop;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    }
    i++;
  }

  return out.join("");
}

/** Parse attributes inside a JSX/HTML opening tag header. */
function parseTagAttributes(
  attrSlice: string,
  stringConsts: Map<string, string> = new Map()
): {
  attrs: Record<string, string>;
  boolAttrs: Set<string>;
} {
  const attrs: Record<string, string> = {};
  const boolAttrs = new Set<string>();
  const n = attrSlice.length;
  let i = 0;

  while (i < n) {
    while (i < n && /\s/.test(attrSlice[i])) i++;
    if (i >= n) break;

    // Skip JSX spread `{...props}`
    if (attrSlice[i] === "{") {
      let depth = 1;
      i++;
      while (i < n && depth > 0) {
        const c = attrSlice[i];
        if (c === '"' || c === "'" || c === "`") {
          const q = c;
          i++;
          while (i < n && attrSlice[i] !== q) {
            if (attrSlice[i] === "\\") i++;
            i++;
          }
        } else if (c === "{") {
          depth++;
        } else if (c === "}") {
          depth--;
        }
        i++;
      }
      continue;
    }

    // Attribute name
    const nameStart = i;
    while (i < n && /[A-Za-z0-9_:-]/.test(attrSlice[i])) i++;
    const name = attrSlice.slice(nameStart, i);
    if (!name) {
      i++;
      continue;
    }

    while (i < n && /\s/.test(attrSlice[i])) i++;
    if (i >= n || attrSlice[i] !== "=") {
      boolAttrs.add(name);
      continue;
    }

    // Consume '='
    i++;
    while (i < n && /\s/.test(attrSlice[i])) i++;
    if (i >= n) break;

    const valChar = attrSlice[i];
    if (valChar === '"' || valChar === "'") {
      const q = valChar;
      i++;
      const valStart = i;
      while (i < n && attrSlice[i] !== q) {
        if (attrSlice[i] === "\\") i++;
        i++;
      }
      attrs[name] = attrSlice.slice(valStart, i).trim();
      if (i < n) i++;
    } else if (valChar === "{") {
      let depth = 1;
      i++;
      const exprStart = i;
      while (i < n && depth > 0) {
        const c = attrSlice[i];
        if (c === '"' || c === "'" || c === "`") {
          const q = c;
          i++;
          while (i < n && attrSlice[i] !== q) {
            if (attrSlice[i] === "\\") i++;
            i++;
          }
        } else if (c === "{") {
          depth++;
        } else if (c === "}") {
          depth--;
        }
        i++;
      }
      const expr = attrSlice.slice(exprStart, Math.max(exprStart, i - 1)).trim();
      boolAttrs.add(name);

      // Extract clean static literal if expression is a quoted string, known constant, or template
      const extracted = extractStaticStringFromJsxExpr(expr, stringConsts);
      if (extracted !== undefined) {
        attrs[name] = extracted;
      }
    } else {
      const valStart = i;
      while (i < n && !/\s/.test(attrSlice[i])) i++;
      attrs[name] = attrSlice.slice(valStart, i).trim();
    }
  }

  return { attrs, boolAttrs };
}

function extractStaticStringFromJsxExpr(
  expr: string,
  stringConsts: Map<string, string> = new Map()
): string | undefined {
  // Exact quoted string literal: "foo" or 'foo'
  const exact = /^["']([^"']+)["']$/.exec(expr);
  if (exact) return exact[1].trim();

  // Direct known exported string constant: {assistantName}
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(expr) && stringConsts.has(expr)) {
    return stringConsts.get(expr);
  }

  // Template literal: resolve known constants inside `${ident}` or keep static prefix
  const tplMatch = /^`([^`]+)`$/.exec(expr);
  if (tplMatch) {
    const inner = tplMatch[1];
    if (!inner.includes("${")) return inner.trim();
    const interpolated = inner.replace(/\$\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g, (full, ident: string) =>
      stringConsts.get(ident) ?? full
    );
    if (!interpolated.includes("${")) return interpolated.trim();
    const prefix = /^([A-Za-z0-9 &/_-]{3,40})[:\s-]*\$\{/.exec(interpolated);
    if (prefix) return prefix[1].trim();
  }

  // Ternary with string literals: cond ? "Hide evidence" : "Show evidence" -> prefer second (default/unexpanded)
  const ternary = /\?\s*["']([^"']{2,60})["']\s*:\s*["']([^"']{2,60})["']/.exec(expr);
  if (ternary) return ternary[2].trim();

  return undefined;
}

/** Extract readable inner text from a tag body (stripping nested tags and dynamic JS expressions). */
function extractCleanInnerText(
  innerHtml: string,
  stringConsts: Map<string, string> = new Map()
): string {
  if (!innerHtml) return "";

  // Replace simple JSX string ternaries like {expanded ? "Hide evidence" : "Show evidence"} with literal
  let cleaned = innerHtml.replace(
    /\{[^{}]*\?\s*["']([^"']{1,60})["']\s*:\s*["']([^"']{1,60})["'][^{}]*\}/g,
    " $2 "
  );
  // Replace plain string expressions {"foo"}
  cleaned = cleaned.replace(/\{\s*["']([^"']{1,80})["']\s*\}/g, " $1 ");
  // Resolve known exported string constants like {assistantName}
  if (stringConsts.size > 0) {
    cleaned = cleaned.replace(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g, (full, ident: string) =>
      stringConsts.has(ident) ? ` ${stringConsts.get(ident)} ` : full
    );
  }
  // Remove remaining JSX expressions `{...}` (up to 2 levels deep)
  for (let pass = 0; pass < 3; pass++) {
    cleaned = cleaned.replace(/\{[^{}]*\}/g, " ");
  }
  // Remove nested JSX/HTML tags
  cleaned = cleaned.replace(/<[^>]+>/g, " ");
  // Decode basic HTML entities
  cleaned = cleaned
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");

  return cleaned.replace(/\s+/g, " ").trim();
}

/**
 * Scan all JSX/HTML opening tags in a source file using a brace/quote-aware state machine.
 */
export function parseJsxTags(
  rawSrc: string,
  stringConsts: Map<string, string> = new Map()
): ParsedTag[] {
  const src = maskComments(rawSrc);
  const lineAt = buildLineLookup(rawSrc);
  const tags: ParsedTag[] = [];
  const n = src.length;
  let i = 0;

  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt === -1) break;

    // Must be followed by a letter (skip `</`, `<>`, `<=`, `< `)
    const nextChar = src[lt + 1];
    if (!nextChar || !/[A-Za-z]/.test(nextChar)) {
      i = lt + 1;
      continue;
    }

    // Heuristic to skip TypeScript generics like `useState<Foo>()`, `Record<string, any>`, `Array<Item>`
    // A JSX tag is NOT directly preceded by an identifier character or `)` or `]` (without whitespace/return)
    const prevNonWsIdx = lt - 1;
    const prevImmediate = prevNonWsIdx >= 0 ? src[prevNonWsIdx] : "";
    if (/[A-Za-z0-9_$)\]]/.test(prevImmediate)) {
      i = lt + 1;
      continue;
    }

    // Read tag name (supports dotted component tags like `ComposerPrimitive.Input`)
    let j = lt + 1;
    while (j < n && /[A-Za-z0-9_.:-]/.test(src[j])) j++;
    const tagName = src.slice(lt + 1, j);

    // Next char after tagName must be whitespace, `/`, or `>`
    const afterName = src[j];
    if (afterName !== undefined && !/[\s/>]/.test(afterName)) {
      i = lt + 1;
      continue;
    }

    // Scan to closing `>` or `/>`, tracking braces and quoted strings
    let k = j;
    let braceDepth = 0;
    let quote: string | null = null;
    let foundClose = false;
    const maxEnd = Math.min(n, lt + 4000);

    while (k < maxEnd) {
      const c = src[k];
      if (quote) {
        if (c === "\\" && k + 1 < maxEnd) {
          k += 2;
          continue;
        }
        if (c === quote) quote = null;
        k++;
        continue;
      }

      if (c === '"' || c === "'" || c === "`") {
        quote = c;
        k++;
        continue;
      }

      if (c === "{") {
        braceDepth++;
        k++;
        continue;
      }
      if (c === "}") {
        if (braceDepth > 0) braceDepth--;
        else break; // invalid tag (we were inside a TS expression)
        k++;
        continue;
      }

      if (braceDepth === 0 && c === ">") {
        // Avoid treating `=>` as tag close
        if (k > lt && src[k - 1] === "=") {
          k++;
          continue;
        }
        foundClose = true;
        break;
      }

      // Semicolon at depth 0 means this wasn't a JSX tag (likely comparison `<`)
      if (braceDepth === 0 && c === ";") {
        break;
      }
      k++;
    }

    if (!foundClose) {
      i = lt + 1;
      continue;
    }

    const selfClosing = src[k - 1] === "/";
    const attrEnd = selfClosing ? k - 1 : k;
    const attrSlice = src.slice(j, attrEnd);
    const { attrs, boolAttrs } = parseTagAttributes(attrSlice, stringConsts);
    const openEndIdx = k + 1;

    // Extract innerHtml for non-self-closing tags when useful (bounded to avoid huge container scans)
    let innerHtml = "";
    let innerText = "";
    if (!selfClosing) {
      const lowerTag = tagName.toLowerCase();
      const shouldCaptureInner =
        lowerTag === "button" ||
        lowerTag === "a" ||
        lowerTag === "select" ||
        lowerTag === "option" ||
        lowerTag === "label" ||
        lowerTag === "summary" ||
        lowerTag === "form" ||
        tagName.endsWith("Button") ||
        tagName.endsWith("Link") ||
        tagName.endsWith("Trigger") ||
        tagName.endsWith("Item") ||
        tagName.endsWith("Suggestion") ||
        tagName === "Select" ||
        tagName === "Tabs" ||
        Boolean(attrs["data-ui"] || attrs["data-testid"]);

      if (shouldCaptureInner) {
        const closeIdx = findMatchingCloseTag(src, tagName, openEndIdx, lowerTag === "form" || lowerTag === "select" || tagName === "Select" ? 8000 : 1800);
        if (closeIdx !== -1) {
          innerHtml = src.slice(openEndIdx, closeIdx);
          if (innerHtml.length <= 1500) {
            innerText = extractCleanInnerText(innerHtml, stringConsts);
          }
        }
      }
    }

    tags.push({
      tagName,
      attrs,
      boolAttrs,
      startIdx: lt,
      openEndIdx,
      selfClosing,
      line: lineAt(lt),
      innerHtml,
      innerText,
    });

    i = openEndIdx;
  }

  return tags;
}

function findMatchingCloseTag(
  src: string,
  tagName: string,
  startFrom: number,
  maxScan: number
): number {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const openRe = new RegExp(`<${escaped}(?=[\\s/>])`, "g");
  const closeRe = new RegExp(`</${escaped}\\s*>`, "g");
  const limit = Math.min(src.length, startFrom + maxScan);
  const windowStr = src.slice(startFrom, limit);

  let depth = 1;
  let pos = 0;

  while (pos < windowStr.length) {
    closeRe.lastIndex = pos;
    const cm = closeRe.exec(windowStr);
    if (!cm) return -1;

    openRe.lastIndex = pos;
    const om = openRe.exec(windowStr);

    if (om && om.index < cm.index) {
      // Check if this nested open tag is self-closing
      const endGt = windowStr.indexOf(">", om.index);
      if (endGt !== -1 && windowStr[endGt - 1] !== "/") {
        depth++;
      }
      pos = om.index + om[0].length;
    } else {
      depth--;
      if (depth === 0) {
        return startFrom + cm.index;
      }
      pos = cm.index + cm[0].length;
    }
  }
  return -1;
}

const INPUT_TAG_PATTERNS =
  /^(?:input|textarea)$|^[A-Za-z0-9_.]*(?:Input|Textarea|TextField)$/;
const SELECT_TAG_PATTERNS = /^(?:select|Select)$/;
const BUTTON_TAG_PATTERNS =
  /^(?:button|a|summary|Link)$|^[A-Za-z0-9_.]*(?:Button|Trigger|Tab|MenuItem|CheckboxItem|Suggestion|Send)$/;

const NOISE_DATA_UI_RE =
  /(?:^|-)(?:loading|skeleton|error|offline|no-data|backdrop|overlay|spinner|placeholder|wrapper|container|body|root|icon|content)$/i;

const LANDMARK_DATA_UI_RE =
  /(?:^|-)(?:alerts|insights|kpi-strip|kpi|burn-up|ledger|bento|briefing|clients|topic-cards|dialog|sheet|chart|evidence|welcome|guidance|catalog|summary|panel|table|metrics|dashboard)$/i;

function isInputTag(tag: ParsedTag): boolean {
  const lower = tag.tagName.toLowerCase();
  if (lower === "input") {
    const t = (tag.attrs.type ?? "text").toLowerCase();
    return !["hidden", "submit", "button", "reset", "checkbox", "radio", "file"].includes(t);
  }
  if (lower === "textarea") return true;
  if (INPUT_TAG_PATTERNS.test(tag.tagName)) return true;
  if (tag.attrs.role === "textbox" || tag.attrs.role === "searchbox") return true;
  return false;
}

function isSelectTag(tag: ParsedTag): boolean {
  if (SELECT_TAG_PATTERNS.test(tag.tagName)) return true;
  if (tag.attrs.role === "listbox") return true;
  return false;
}

function isClickableTag(tag: ParsedTag): boolean {
  const lower = tag.tagName.toLowerCase();
  if (lower === "input") {
    const t = (tag.attrs.type ?? "").toLowerCase();
    return ["submit", "button", "checkbox", "radio"].includes(t);
  }
  if (BUTTON_TAG_PATTERNS.test(tag.tagName)) return true;
  if (["button", "link", "tab", "menuitem", "switch", "checkbox", "radio"].includes(tag.attrs.role ?? "")) {
    return true;
  }
  if (tag.boolAttrs.has("onClick") || tag.attrs.onClick !== undefined) return true;
  return false;
}

function extractSelectOptions(innerHtml: string): string[] {
  const values: string[] = [];
  const seen = new Set<string>();

  // Match <option value="...">Text</option> or <SelectItem value="...">Text</SelectItem>
  const optRe = /<(?:option|SelectItem)\b([^>]*)>([\s\S]*?)<\/(?:option|SelectItem)>/gi;
  let m: RegExpExecArray | null;
  while ((m = optRe.exec(innerHtml)) !== null) {
    const { attrs } = parseTagAttributes(m[1]);
    const labelText = extractCleanInnerText(m[2]);
    const rawVal = attrs.value ?? labelText;
    if (!rawVal) continue;
    // Skip dynamic placeholder values or sentinel ALL tokens if empty
    if (rawVal.startsWith("{") || rawVal.length > 80) continue;
    if (!seen.has(rawVal)) {
      seen.add(rawVal);
      values.push(rawVal);
    }
  }
  return values;
}

function inferPageHint(
  relPath: string,
  routes: DiscoveredRoute[],
  importToRoute: Map<string, string>,
  tourHint?: TourStepHint
): string | undefined {
  if (tourHint?.path) return tourHint.path;

  // Direct app router file
  const appMatch = /(?:^|\/)app\/(.*\/)?[^/]+\.(?:tsx|jsx|ts|js)$/.exec(relPath);
  if (appMatch) {
    const segs = (appMatch[1] ?? "")
      .split("/")
      .filter(Boolean)
      .filter((s) => !(s.startsWith("(") && s.endsWith(")")) && !s.startsWith("["));
    return "/" + segs.join("/");
  }

  // Imported by a route's page.tsx
  const baseName = basename(relPath, extname(relPath));
  const viaImport = importToRoute.get(baseName);
  if (viaImport) return viaImport;

  // Match file/folder keywords against known routes
  const lowerPath = relPath.toLowerCase();
  for (const route of routes) {
    if (route.path === "/" || route.path === "/app") continue;
    const lastSeg = route.path.split("/").filter(Boolean).pop()?.toLowerCase();
    if (lastSeg && lastSeg.length >= 3 && lowerPath.includes(lastSeg)) {
      return route.path;
    }
  }

  if (lowerPath.includes("assistant") || lowerPath.includes("thread") || lowerPath.includes("chat")) {
    return routes.find((r) => r.path.endsWith("/chat"))?.path ?? "/chat";
  }
  if (lowerPath.includes("sign-in") || lowerPath.includes("login")) {
    return routes.find((r) => r.path.endsWith("/login"))?.path ?? "/login";
  }
  if (lowerPath.includes("home") || lowerPath.includes("tenant") || lowerPath.includes("sidebar")) {
    return routes.find((r) => r.path === "/app")?.path ?? "/";
  }

  return routes[0]?.path ?? "/";
}

function escapeCssAttr(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function buildInputLocators(el: DiscoveredElement): LocatorStrategy[] {
  const locators: LocatorStrategy[] = [];
  if (el.dataUi) {
    locators.push({ kind: "dataUi", value: el.dataUi });
  }
  if (el.testId) {
    locators.push({ kind: "testId", value: el.testId });
  }
  if (el.placeholder) {
    locators.push({ kind: "placeholder", text: el.placeholder });
  }
  if (el.ariaLabel) {
    locators.push({ kind: "label", text: el.ariaLabel });
  }

  // Resilient CSS fallback
  if (el.dataUi) {
    locators.push({ kind: "css", selector: `[data-ui="${escapeCssAttr(el.dataUi)}"]` });
  } else if (el.testId) {
    locators.push({ kind: "css", selector: `[data-testid="${escapeCssAttr(el.testId)}"]` });
  } else if (el.idAttr) {
    locators.push({ kind: "css", selector: `#${el.idAttr}` });
  } else if (el.nameAttr) {
    const htmlTag = el.tagName.toLowerCase().includes("textarea") ? "textarea" : "input";
    locators.push({ kind: "css", selector: `${htmlTag}[name="${escapeCssAttr(el.nameAttr)}"]` });
  } else if (el.placeholder) {
    locators.push({ kind: "css", selector: `[placeholder="${escapeCssAttr(el.placeholder)}"]` });
  } else if (el.ariaLabel) {
    locators.push({ kind: "css", selector: `[aria-label="${escapeCssAttr(el.ariaLabel)}"]` });
  } else {
    locators.push({
      kind: "css",
      selector: el.tagName.toLowerCase().includes("textarea") ? "textarea" : "input",
    });
  }

  return locators;
}

function buildSelectLocators(el: DiscoveredElement): LocatorStrategy[] {
  const locators: LocatorStrategy[] = [];
  if (el.dataUi) {
    locators.push({ kind: "dataUi", value: el.dataUi });
  }
  if (el.testId) {
    locators.push({ kind: "testId", value: el.testId });
  }
  if (el.ariaLabel) {
    locators.push({ kind: "label", text: el.ariaLabel });
  }
  if (el.dataUi) {
    locators.push({ kind: "css", selector: `[data-ui="${escapeCssAttr(el.dataUi)}"]` });
  } else if (el.testId) {
    locators.push({ kind: "css", selector: `[data-testid="${escapeCssAttr(el.testId)}"]` });
  } else if (el.idAttr) {
    locators.push({ kind: "css", selector: `#${el.idAttr}` });
  } else if (el.nameAttr) {
    locators.push({ kind: "css", selector: `select[name="${escapeCssAttr(el.nameAttr)}"]` });
  } else if (el.ariaLabel) {
    locators.push({ kind: "css", selector: `[aria-label="${escapeCssAttr(el.ariaLabel)}"]` });
  } else {
    locators.push({ kind: "css", selector: "select" });
  }
  return locators;
}

function buildClickLocators(el: DiscoveredElement): LocatorStrategy[] {
  const locators: LocatorStrategy[] = [];
  if (el.dataUi) {
    locators.push({ kind: "dataUi", value: el.dataUi });
  }
  if (el.testId) {
    locators.push({ kind: "testId", value: el.testId });
  }

  const lowerTag = el.tagName.toLowerCase();
  const inferredRole =
    el.role ??
    (lowerTag === "a" || el.tagName === "Link"
      ? "link"
      : el.tagName.includes("Tab")
        ? "tab"
        : lowerTag === "button" || el.tagName.includes("Button")
          ? "button"
          : undefined);

  const visibleName = el.text || el.ariaLabel || el.titleAttr;
  if (inferredRole && visibleName && visibleName.length >= 2 && visibleName.length <= 60) {
    locators.push({ kind: "role", role: inferredRole, name: visibleName });
  }
  if (el.ariaLabel) {
    locators.push({ kind: "label", text: el.ariaLabel });
  }
  if (el.text && el.text.length >= 2 && el.text.length <= 60) {
    locators.push({ kind: "text", text: el.text });
  }

  if (el.dataUi) {
    locators.push({ kind: "css", selector: `[data-ui="${escapeCssAttr(el.dataUi)}"]` });
  } else if (el.testId) {
    locators.push({ kind: "css", selector: `[data-testid="${escapeCssAttr(el.testId)}"]` });
  } else if (el.href && !el.href.startsWith("http")) {
    locators.push({ kind: "css", selector: `a[href="${escapeCssAttr(el.href)}"]` });
  } else if (el.idAttr) {
    locators.push({ kind: "css", selector: `#${el.idAttr}` });
  } else if (el.ariaLabel) {
    locators.push({ kind: "css", selector: `[aria-label="${escapeCssAttr(el.ariaLabel)}"]` });
  } else if (el.inputType === "submit") {
    locators.push({ kind: "css", selector: `button[type="submit"], input[type="submit"]` });
  } else {
    locators.push({ kind: "css", selector: lowerTag === "a" || el.tagName === "Link" ? "a" : "button" });
  }

  return locators;
}

function chooseElementSlug(el: DiscoveredElement): string {
  const candidates = [
    el.dataUi,
    el.testId,
    el.idAttr,
    el.nameAttr,
    el.ariaLabel,
    el.text,
    el.placeholder,
    el.titleAttr,
    el.href ? el.href.replace(/^\/+/, "") : undefined,
  ];
  for (const c of candidates) {
    if (!c) continue;
    const s = slugify(c);
    if (s.length >= 2) return s;
  }
  return slugify(`${el.componentHint ?? "control"}_${el.tagName}`);
}

function inferInputParamName(el: DiscoveredElement, slug: string): "query" | "text" {
  const haystack = `${slug} ${el.placeholder ?? ""} ${el.ariaLabel ?? ""} ${el.nameAttr ?? ""}`.toLowerCase();
  if (/(?:search|query|ask|prompt|message|composer|chat|question|filter|find)/.test(haystack)) {
    return "query";
  }
  return "text";
}

function inferDefaultInputValue(el: DiscoveredElement, slug: string): string {
  const haystack = `${slug} ${el.placeholder ?? ""} ${el.ariaLabel ?? ""} ${el.inputType ?? ""}`.toLowerCase();
  if (haystack.includes("email")) return "demo@acme.com";
  if (haystack.includes("password")) return "demo-password";
  if (haystack.includes("search") || haystack.includes("query")) return "CPA by platform, last 14 days";
  if (haystack.includes("composer") || haystack.includes("message") || haystack.includes("ask") || haystack.includes("chat")) {
    return "Why did TikTok CPA increase over the last 14 days?";
  }
  if (haystack.includes("name")) return "Acme Demo";
  if (haystack.includes("filter")) return "TikTok";
  return "Sample demo input";
}

function isUsefulElement(el: DiscoveredElement): boolean {
  const hasIdentifier = Boolean(
    el.dataUi || el.testId || el.ariaLabel || el.placeholder || el.idAttr || el.nameAttr || el.titleAttr
  );
  const hasText = Boolean(el.text && el.text.length >= 2 && el.text.length <= 64);

  if (el.kind === "input" || el.kind === "select") {
    return hasIdentifier || hasText;
  }

  if (el.kind === "highlight") {
    if (!el.dataUi) return false;
    if (NOISE_DATA_UI_RE.test(el.dataUi)) return false;
    return LANDMARK_DATA_UI_RE.test(el.dataUi);
  }

  // Clickables: skip noise data-ui, skip external links, skip empty icon buttons without labels
  if (el.dataUi && NOISE_DATA_UI_RE.test(el.dataUi)) return false;
  if (el.href && /^https?:\/\//i.test(el.href) && !el.dataUi) return false;
  if (el.href === "#") return false;
  if (!hasIdentifier && !hasText) return false;

  // Skip overly generic single-character or non-alphanumeric button text without data-ui/testId
  if (!el.dataUi && !el.testId && !el.ariaLabel && !el.titleAttr) {
    if (!el.text || !/[A-Za-z]{2,}/.test(el.text)) return false;
  }

  return true;
}

/** Scan a single TSX/JSX/HTML file for UI elements. */
function scanUiFile(
  file: RepoFile,
  routes: DiscoveredRoute[],
  importToRoute: Map<string, string>,
  tourHints: Map<string, TourStepHint>,
  stringConsts: Map<string, string>
): DiscoveredElement[] {
  let raw: string;
  try {
    raw = readFileSync(file.absPath, "utf8");
  } catch {
    return [];
  }

  const tags = parseJsxTags(raw, stringConsts);
  const elements: DiscoveredElement[] = [];
  const componentHint = basename(file.relPath, file.ext);

  // Track Radix/shadcn `<Select>` ranges so inner `<SelectTrigger>` is merged rather than duplicated
  const consumedTriggerOffsets = new Set<number>();

  for (const tag of tags) {
    if (consumedTriggerOffsets.has(tag.startIdx)) continue;

    // Extract labels associated via `<label htmlFor="id">` if needed
    const rawDataUi = tag.attrs["data-ui"]?.trim() || undefined;
    const dataUi =
      rawDataUi && !rawDataUi.endsWith("-") && !rawDataUi.endsWith("_") ? rawDataUi : undefined;
    const testId = (tag.attrs["data-testid"] ?? tag.attrs["data-test-id"])?.trim() || undefined;
    const ariaLabel = tag.attrs["aria-label"]?.trim() || undefined;
    const placeholder = tag.attrs.placeholder?.trim() || undefined;
    const role = tag.attrs.role?.trim() || undefined;
    const inputType = tag.attrs.type?.trim() || undefined;
    const nameAttr = tag.attrs.name?.trim() || undefined;
    const idAttr = tag.attrs.id?.trim() || undefined;
    const href = tag.attrs.href?.trim() || undefined;
    const titleAttr = (tag.attrs.title ?? tag.attrs.tooltip)?.trim() || undefined;
    const text = tag.innerText?.trim() || undefined;

    const tourHint = dataUi ? tourHints.get(dataUi) : undefined;
    const pageHint = inferPageHint(file.relPath, routes, importToRoute, tourHint);

    // 1. Select elements (native <select> or Radix/shadcn <Select>)
    if (isSelectTag(tag)) {
      let mergedDataUi = dataUi;
      let mergedTestId = testId;
      let mergedAriaLabel = ariaLabel;
      let mergedId = idAttr;
      let enumValues = extractSelectOptions(tag.innerHtml);

      if (tag.tagName === "Select" && tag.innerHtml) {
        const innerTags = parseJsxTags(tag.innerHtml);
        const trigger = innerTags.find((t) => t.tagName.endsWith("SelectTrigger") || t.tagName === "SelectTrigger");
        if (trigger) {
          mergedDataUi = mergedDataUi ?? trigger.attrs["data-ui"];
          mergedTestId = mergedTestId ?? trigger.attrs["data-testid"] ?? trigger.attrs["data-test-id"];
          mergedAriaLabel = mergedAriaLabel ?? trigger.attrs["aria-label"];
          mergedId = mergedId ?? trigger.attrs.id;
          // Mark the outer-stream offset of this SelectTrigger as consumed
          const absTriggerStart = tag.openEndIdx + trigger.startIdx;
          consumedTriggerOffsets.add(absTriggerStart);
        }
        // Filter out sentinel "__all" if there are real options, or keep readable options
        enumValues = enumValues.filter((v) => v !== "__all");
      }

      const el: DiscoveredElement = {
        kind: "select",
        tagName: tag.tagName,
        sourceFile: file.relPath,
        line: tag.line,
        pageHint: inferPageHint(file.relPath, routes, importToRoute, mergedDataUi ? tourHints.get(mergedDataUi) : undefined),
        componentHint,
        dataUi: mergedDataUi,
        testId: mergedTestId,
        ariaLabel: mergedAriaLabel,
        role,
        nameAttr,
        idAttr: mergedId,
        enumValues: enumValues.length > 0 ? enumValues : undefined,
        isInteractive: true,
      };
      if (isUsefulElement(el)) elements.push(el);
      continue;
    }

    // 2. Input / Textarea elements
    if (isInputTag(tag)) {

      const el: DiscoveredElement = {
        kind: "input",
        tagName: tag.tagName,
        sourceFile: file.relPath,
        line: tag.line,
        pageHint,
        componentHint,
        dataUi,
        testId,
        ariaLabel,
        placeholder,
        role,
        inputType,
        nameAttr,
        idAttr,
        isInteractive: true,
      };
      if (isUsefulElement(el)) elements.push(el);
      continue;
    }

    // 3. Clickable controls (buttons, links, tabs, interactive data-ui)
    if (isClickableTag(tag)) {
      // Skip wrapper `<Button asChild><Link ...>` — the inner `<Link>` carries the href/text
      if (tag.boolAttrs.has("asChild") && !dataUi && !testId && /<Link\b|<a\b/.test(tag.innerHtml)) {
        continue;
      }

      const el: DiscoveredElement = {
        kind: "click",
        tagName: tag.tagName,
        sourceFile: file.relPath,
        line: tag.line,
        pageHint,
        componentHint,
        dataUi,
        testId,
        ariaLabel,
        role,
        inputType,
        idAttr,
        href,
        titleAttr,
        text,
        isInteractive: true,
      };
      if (isUsefulElement(el)) elements.push(el);
      continue;
    }

    // 4. Landmark/region containers with `data-ui` (e.g. `alerts`, `acme-insights`, `kpi-strip`, tour targets)
    if (dataUi) {
      const isTourTarget = tourHints.has(dataUi);
      const el: DiscoveredElement = {
        kind: "highlight",
        tagName: tag.tagName,
        sourceFile: file.relPath,
        line: tag.line,
        pageHint,
        componentHint,
        dataUi,
        testId,
        ariaLabel,
        role,
        titleAttr,
        text: text && text.length <= 60 ? text : undefined,
        isInteractive: false,
      };
      if (isTourTarget || isUsefulElement(el)) {
        elements.push(el);
      }
    }
  }

  return elements;
}

function synthesizeFunction(
  el: DiscoveredElement,
  tourHints: Map<string, TourStepHint>
): UIFunction {
  const slug = chooseElementSlug(el);
  const tourHint = el.dataUi ? tourHints.get(el.dataUi) : undefined;
  const displayLabel =
    tourHint?.title ||
    el.ariaLabel ||
    el.text ||
    el.placeholder ||
    el.titleAttr ||
    humanizeSlug(slug);

  if (el.kind === "input") {
    const paramName = inferInputParamName(el, slug);
    const defaultVal = inferDefaultInputValue(el, slug);
    const locators = buildInputLocators(el);

    const steps: ActionStep[] = [
      {
        op: "fill",
        target: locators,
        value: `{{${paramName}}}`,
        replace: false,
        typingDelayMs: 22,
        description: `Type into ${displayLabel}`,
      },
    ];

    // Keep drafting and committing separate, even when a form has one button.
    const params: FunctionParam[] = [
      {
        name: paramName,
        type: "string",
        description: `Text to type into ${displayLabel}`,
        required: true,
        defaultValue: defaultVal,
      },
    ];

    return {
      id: `fill_${slug}`,
      name: `Fill ${displayLabel}`,
      description:
        tourHint?.body ||
        `Fill ${displayLabel.toLowerCase().endsWith("input") ? `the ${displayLabel}` : `the ${displayLabel} input`}${el.pageHint ? ` on ${el.pageHint}` : ""}.`,
      category: "input",
      pageHint: el.pageHint,
      sourceFile: el.sourceFile,
      parameters: params,
      steps,
    };
  }

  if (el.kind === "select") {
    const locators = buildSelectLocators(el);
    const hasEnums = Boolean(el.enumValues && el.enumValues.length > 0);
    const params: FunctionParam[] = [
      {
        name: "value",
        type: hasEnums ? "enum" : "string",
        description: `Option to select for ${displayLabel}`,
        required: true,
        ...(hasEnums
          ? {
              enumValues: el.enumValues,
              defaultValue: el.enumValues![0],
            }
          : {}),
      },
    ];

    return {
      id: `select_${slug}`,
      name: `Select ${displayLabel}`,
      description:
        tourHint?.body ||
        `Choose a value in the ${displayLabel} selector${hasEnums ? ` (${el.enumValues!.slice(0, 5).join(", ")})` : ""}.`,
      category: "filter",
      pageHint: el.pageHint,
      sourceFile: el.sourceFile,
      parameters: params,
      steps: [
        {
          op: "select",
          target: locators,
          value: "{{value}}",
          description: `Select option in ${displayLabel}`,
        },
      ],
    };
  }

  if (el.kind === "highlight") {
    const locators: LocatorStrategy[] = [];
    if (el.dataUi) locators.push({ kind: "dataUi", value: el.dataUi });
    if (el.testId) locators.push({ kind: "testId", value: el.testId });
    if (el.ariaLabel) locators.push({ kind: "label", text: el.ariaLabel });
    if (el.dataUi) {
      locators.push({ kind: "css", selector: `[data-ui="${escapeCssAttr(el.dataUi)}"]` });
    }

    return {
      id: `highlight_${slug}`,
      name: `Highlight ${displayLabel}`,
      description:
        tourHint?.body ||
        `Spotlight the ${displayLabel} region${el.pageHint ? ` on ${el.pageHint}` : ""}.`,
      category: "highlight",
      pageHint: el.pageHint,
      sourceFile: el.sourceFile,
      parameters: [],
      steps: [
        {
          op: "highlight",
          target: locators,
          label: displayLabel,
          durationMs: 3500,
          description: `Spotlight ${displayLabel}`,
        },
      ],
    };
  }

  // Clickable control
  const locators = buildClickLocators(el);
  return {
    id: `click_${slug}`,
    name: `Click ${displayLabel}`,
    description:
      tourHint?.body ||
      `Click the ${displayLabel} control${el.pageHint ? ` on ${el.pageHint}` : ""}.`,
    category: el.href ? "navigation" : "action",
    pageHint: el.pageHint,
    sourceFile: el.sourceFile,
    parameters: [],
    steps: [
      {
        op: "click",
        target: locators,
        description: `Click ${displayLabel}`,
      },
    ],
  };
}

/** Score a UIFunction so deduplication keeps the richest definition. */
function functionRichness(fn: UIFunction): number {
  let score = 0;
  const locs = fn.steps[0]?.target ?? [];
  for (const loc of locs) {
    if (loc.kind === "dataUi") score += 10;
    else if (loc.kind === "testId") score += 8;
    else if (loc.kind === "role") score += 5;
    else if (loc.kind === "placeholder") score += 4;
    else if (loc.kind === "label") score += 4;
    else if (loc.kind === "text") score += 3;
    else score += 1;
  }
  score += fn.steps.length * 2;
  score += fn.parameters.reduce((acc, p) => acc + (p.enumValues?.length ?? 0), 0);
  if (fn.pageHint === "/app" || fn.pageHint === "/") score += 3;
  if (fn.description.length > 40) score += 2;
  return score;
}

/**
 * Discover data-driven UI controls declared in TS/TSX object literal arrays
 * (e.g., `const NAV_ITEMS = [{ id: "search", label: "Natural Search", dataUi: "nav-search" }]`
 * or chart data points `{ platform: "TikTok", dataUi: "chart-point-tiktok" }`).
 */
function discoverDataDrivenDataUiElements(
  files: RepoFile[],
  routes: DiscoveredRoute[],
  importToRoute: Map<string, string>,
  tourHints: Map<string, TourStepHint>
): DiscoveredElement[] {
  const discovered: DiscoveredElement[] = [];
  const objRe = /\{[^{}]*\bdataUi\s*:\s*(["'`])([a-zA-Z0-9_-]{3,})\1[^{}]*\}/g;

  for (const file of files) {
    if (![".ts", ".tsx", ".js", ".jsx"].includes(file.ext)) continue;
    if (/(?:^|\/)(?:__tests__|tests|test|spec|storybook|stories)\//i.test(file.relPath)) continue;
    if (/\.(?:test|spec|stories)\.[tj]sx?$/i.test(file.relPath)) continue;

    let content: string;
    try {
      content = readFileSync(file.absPath, "utf8");
    } catch {
      continue;
    }
    if (!content.includes("dataUi")) continue;

    const lineOf = buildLineLookup(content);
    let m: RegExpExecArray | null;
    objRe.lastIndex = 0;
    while ((m = objRe.exec(content)) !== null) {
      const block = m[0];
      const dataUi = m[2].trim();
      if (!dataUi || dataUi.endsWith("-") || dataUi.endsWith("_") || NOISE_DATA_UI_RE.test(dataUi)) {
        continue;
      }
      const labelMatch =
        /\b(?:label|title|name|platform)\s*:\s*(["'`])((?:\\.|(?!\1)[^\r\n]){2,60})\1/.exec(block);
      const label = labelMatch?.[2]?.trim();
      const isNav = dataUi.startsWith("nav-");
      const isChart = dataUi.startsWith("chart-");
      const displayText = isChart && label ? `${label} chart point` : label;

      discovered.push({
        kind: "click",
        tagName: isNav ? "button" : "div",
        sourceFile: file.relPath,
        line: lineOf(m.index),
        pageHint: inferPageHint(file.relPath, routes, importToRoute, tourHints.get(dataUi)),
        componentHint: basename(file.relPath, file.ext),
        dataUi,
        role: isNav ? "tab" : "button",
        text: displayText,
        isInteractive: true,
      });
    }
  }

  return discovered;
}

/**
 * Scan a repository and synthesize deduplicated, high-signal UIFunction[] definitions.
 */
export function scanRepo(repoPath: string): ScanResult {
  const absRepo = resolve(repoPath);
  const files = walkRepoFiles(absRepo);
  const stringConsts = collectExportedStringConstants(files);
  const tourHints = parseTourSteps(files);
  const { routes, importToRoute } = discoverRoutes(files, stringConsts);

  const elements: DiscoveredElement[] = [];
  for (const file of files) {
    if (!UI_SCAN_EXTS.has(file.ext)) continue;
    // Skip unit/e2e test fixtures inside scanned repo
    if (/(?:^|\/)(?:__tests__|tests|test|spec|storybook|stories)\//i.test(file.relPath)) continue;
    if (/\.(?:test|spec|stories)\.[tj]sx?$/i.test(file.relPath)) continue;

    const found = scanUiFile(file, routes, importToRoute, tourHints, stringConsts);
    elements.push(...found);
  }
  elements.push(...discoverDataDrivenDataUiElements(files, routes, importToRoute, tourHints));

  const fnById = new Map<string, UIFunction>();

  // Synthesize functions from discovered elements, deduplicating by ID
  for (const el of elements) {
    const fn = synthesizeFunction(el, tourHints);
    const existing = fnById.get(fn.id);
    if (!existing || functionRichness(fn) > functionRichness(existing)) {
      fnById.set(fn.id, fn);
    }
  }

  // Also add `highlight_<slug>` helpers for interactive tour-step targets (e.g., `tenant-switcher`)
  for (const [target, hint] of tourHints.entries()) {
    const slug = slugify(target);
    const hlId = `highlight_${slug}`;
    if (!fnById.has(hlId)) {
      fnById.set(hlId, {
        id: hlId,
        name: `Highlight ${hint.title || humanizeSlug(slug)}`,
        description: hint.body || `Spotlight ${humanizeSlug(slug)}.`,
        category: "highlight",
        pageHint: hint.path ?? "/",
        parameters: [],
        steps: [
          {
            op: "highlight",
            target: [
              { kind: "dataUi", value: target },
              { kind: "css", selector: `[data-ui="${escapeCssAttr(target)}"]` },
            ],
            label: hint.title || humanizeSlug(slug),
            durationMs: 3500,
            description: `Spotlight ${hint.title || humanizeSlug(slug)}`,
          },
        ],
      });
    }
  }

  // Add navigation functions for discovered app routes (excluding API and trivial duplicates)
  for (const route of routes) {
    if (route.path.startsWith("/api")) continue;
    const routeSlug = route.path === "/" ? "home" : slugify(route.path);
    const navId = `navigate_${routeSlug}`;
    if (!fnById.has(navId)) {
      fnById.set(navId, {
        id: navId,
        name: `Open ${route.label}`,
        description: route.description || `Navigate to ${route.label} (${route.path}).`,
        category: "navigation",
        pageHint: route.path,
        sourceFile: route.sourceFile,
        parameters: [],
        steps: [
          {
            op: "navigate",
            url: route.path,
            description: `Navigate to ${route.label}`,
          },
        ],
      });
    }
  }

  // Order functions cleanly: inputs -> selects -> actions -> highlights -> navigation
  const categoryOrder: Record<string, number> = {
    input: 0,
    filter: 1,
    action: 2,
    highlight: 3,
    navigation: 4,
  };

  const functions = Array.from(fnById.values()).sort((a, b) => {
    const ca = categoryOrder[a.category ?? "action"] ?? 5;
    const cb = categoryOrder[b.category ?? "action"] ?? 5;
    if (ca !== cb) return ca - cb;
    // Prefer elements with data-ui locators first within each category
    const aDataUi = a.steps[0]?.target?.some((t) => t.kind === "dataUi") ? 0 : 1;
    const bDataUi = b.steps[0]?.target?.some((t) => t.kind === "dataUi") ? 0 : 1;
    if (aDataUi !== bDataUi) return aDataUi - bDataUi;
    return a.id.localeCompare(b.id);
  });

  return {
    repoPath: absRepo,
    files,
    routes,
    tourHints,
    elements,
    functions,
  };
}
