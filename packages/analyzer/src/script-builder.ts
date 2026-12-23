import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DemoScriptSchema,
  normalizeText,
  tokenizeContent,
  type Beat,
  type BeatFunctionCall,
  type DemoScript,
  type UIFunction,
} from "@demo-twin/core";
import { humanizeSlug, slugify, type RepoFile } from "./scanner.js";

const SCRIPT_DISCOVERY_CANDIDATES = [
  "docs/DEMO-SCRIPT.md",
  "demo/SCRIPT.md",
  "DEMO-SCRIPT.md",
  "docs/demo-script.md",
  "docs/SCRIPT.md",
  "SCRIPT.md",
];

const UI_SYNONYMS: Record<string, string[]> = {
  workspace: ["tenant", "client", "brand", "org", "organization", "account"],
  tenant: ["workspace", "client", "brand", "org", "account"],
  switcher: ["selector", "dropdown", "picker", "menu", "toggle"],
  chat: ["assistant", "composer", "message", "ask", "bot", "ai"],
  assistant: ["chat", "composer", "message", "ask", "ai"],
  search: ["query", "find", "lookup", "explore"],
  attention: ["alerts", "alert", "warning", "flags"],
  alerts: ["attention", "alert", "warnings"],
  evidence: ["proof", "charts", "details", "toggle"],
  insights: ["summary", "briefing", "ai", "pro"],
  filter: ["select", "dropdown", "platform", "category"],
  login: ["signin", "sign", "auth", "credentials"],
  signin: ["login", "sign", "auth"],
  export: ["download", "pdf", "report"],
};

function expandUiTokens(tokens: string[]): Set<string> {
  const out = new Set<string>(tokens);
  for (const t of tokens) {
    const syns = UI_SYNONYMS[t];
    if (syns) {
      for (const s of syns) out.add(s);
    }
  }
  return out;
}

/** Auto-discover a Markdown demo script in the repository if `--script` was not supplied. */
export function discoverScriptFile(repoPath: string, files: RepoFile[], explicitScriptPath?: string): string | null {
  if (explicitScriptPath) {
    const abs = resolve(repoPath, explicitScriptPath);
    if (existsSync(abs)) return abs;
    const direct = resolve(explicitScriptPath);
    if (existsSync(direct)) return direct;
    throw new Error(`Script file not found: ${explicitScriptPath}`);
  }

  const byLower = new Map<string, RepoFile>();
  for (const f of files) {
    byLower.set(f.relPath.toLowerCase(), f);
  }

  for (const candidate of SCRIPT_DISCOVERY_CANDIDATES) {
    const hit = byLower.get(candidate.toLowerCase());
    if (hit) return hit.absPath;
  }

  return null;
}

function cleanMarkdownInline(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/^[>\s-]+/, "")
    .replace(/^(?:Bridge|Open|OPEN|BRIDGE)\s*:\s*/i, "")
    .replace(/[“”"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseEstimatedDurationSec(heading: string): number | undefined {
  const minMatch = /\((\d+(?:\.\d+)?)\s*(?:min|mins|minutes?)\)/i.exec(heading);
  if (minMatch) return Math.max(5, Math.round(Number(minMatch[1]) * 60));
  const secMatch = /\((\d+)\s*(?:s|sec|secs|seconds?)\)/i.exec(heading);
  if (secMatch) return Math.max(5, Number(secMatch[1]));
  return undefined;
}

function cleanHeadingTitle(raw: string): string {
  return raw
    .replace(/⏱.*$/, "")
    .replace(/→.*$/, "")
    .replace(/\(\d+\s*(?:min|s|sec)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extract clean, concise spoken trigger phrases suitable for `matchArmedBeat`. */
function extractTriggerPhrases(narrationLines: string[], fallbackTitle: string): string[] {
  const phrases: string[] = [];
  const seen = new Set<string>();

  const addPhrase = (raw: string) => {
    const cleaned = cleanMarkdownInline(raw)
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[,.:;!?-]+|[,.:;!?-]+$/g, "")
      .trim();
    if (cleaned.length < 8) return;

    const words = cleaned.split(/\s+/);
    const trimmed = words.length > 14 ? words.slice(0, 12).join(" ") : cleaned;
    const norm = normalizeText(trimmed);
    if (!norm || norm.split(" ").length < 2) return;
    if (seen.has(norm)) return;
    seen.add(norm);
    phrases.push(trimmed);
  };

  // 1. Prioritize the final cue sentence / action clause immediately preceding the stage direction
  const allSentences: string[] = [];
  for (const line of narrationLines) {
    const cleaned = cleanMarkdownInline(line.replace(/\[[^\]]*\]/g, " "));
    const sentences = cleaned.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length >= 10);
    for (const s of sentences) {
      if (!s.endsWith("?")) allSentences.push(s.trim());
    }
  }

  if (allSentences.length > 0) {
    const lastSentence = allSentences[allSentences.length - 1];
    // If the final cue has a contrasting lead-in ("Instead of ..., let's ..."), extract the positive action clause
    const actionClause = /\b(let'?s\b[^.!?]+|now\s+let'?s\b[^.!?]+|we\s+can\b[^.!?]+|i'?ll\b[^.!?]+)/i.exec(
      lastSentence
    );
    if (actionClause) {
      addPhrase(actionClause[1]);
    }
    addPhrase(lastSentence);
  }

  // 2. Also prioritize bolded emphasis phrases (`**...**`) which presenters say near-verbatim
  for (const line of narrationLines) {
    const boldRe = /\*\*([^*]{8,100})\*\*/g;
    let m: RegExpExecArray | null;
    while ((m = boldRe.exec(line)) !== null) {
      if (/^(?:Bridge|Expected|Pause|If yes|If not yet)/i.test(m[1].trim())) continue;
      addPhrase(m[1]);
      if (phrases.length >= 3) break;
    }
    if (phrases.length >= 3) break;
  }

  // 3. Fill remaining slots with earlier spoken sentences
  for (const sentence of allSentences) {
    if (phrases.length >= 4) break;
    addPhrase(sentence);
  }

  if (phrases.length === 0) {
    const fallback = cleanMarkdownInline(fallbackTitle);
    if (fallback.length >= 2) phrases.push(fallback);
    else phrases.push("Next step");
  }

  return phrases.slice(0, 4);
}

/** Extract quoted string payloads like `"CPA by platform, last 14 days"` or `“...”`. */
function extractQuotedPayloads(text: string): string[] {
  const results: string[] = [];
  const re = /["“]([^"”]{3,200})["”]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const val = m[1].trim();
    if (val) results.push(val);
  }
  return results;
}

function getFunctionSearchProfile(fn: UIFunction): {
  exactNames: string[];
  tokens: Set<string>;
  locatorText: string;
} {
  const exactNames: string[] = [];
  const locatorParts: string[] = [];

  const cleanFnName = fn.name.replace(/^(?:Fill|Click|Select|Highlight|Open)\s+/i, "").trim();
  if (cleanFnName) exactNames.push(normalizeText(cleanFnName));
  const idBody = fn.id.replace(/^(?:fill|click|select|highlight|navigate)_/, "").replace(/_/g, " ");
  if (idBody) exactNames.push(normalizeText(idBody));

  for (const step of fn.steps) {
    if (step.label) {
      exactNames.push(normalizeText(step.label));
      locatorParts.push(step.label);
    }
    if (step.url) {
      locatorParts.push(step.url.replace(/\//g, " "));
    }
    for (const loc of step.target ?? []) {
      if (loc.kind === "dataUi") {
        exactNames.push(normalizeText(loc.value.replace(/[-_]/g, " ")));
        locatorParts.push(loc.value.replace(/[-_]/g, " "));
      } else if (loc.kind === "testId") {
        locatorParts.push(loc.value.replace(/[-_]/g, " "));
      } else if (loc.kind === "text") {
        exactNames.push(normalizeText(loc.text));
        locatorParts.push(loc.text);
      } else if (loc.kind === "label" || loc.kind === "placeholder") {
        exactNames.push(normalizeText(loc.text));
        locatorParts.push(loc.text);
      } else if (loc.kind === "role" && loc.name) {
        exactNames.push(normalizeText(loc.name));
        locatorParts.push(loc.name);
      }
    }
  }

  const allText = `${idBody} ${fn.name} ${fn.description} ${fn.pageHint ?? ""} ${locatorParts.join(" ")}`;
  const tokens = expandUiTokens(tokenizeContent(allText));

  return {
    exactNames: exactNames.filter(Boolean),
    tokens,
    locatorText: locatorParts.join(" "),
  };
}

function scoreFunctionCandidate(
  queryText: string,
  fn: UIFunction,
  preferredCategories: string[],
  contextHint: string,
  activePageHint = ""
): number {
  const profile = getFunctionSearchProfile(fn);
  const normQuery = normalizeText(queryText);
  if (!normQuery) return 0;

  let score = 0;

  // Strong boost for exact phrase match or containment (exact > query-contains-name > name-contains-query)
  let bestPhraseBonus = 0;
  for (const name of profile.exactNames) {
    if (name.length < 3) continue;
    if (name === normQuery) {
      bestPhraseBonus = Math.max(bestPhraseBonus, 1.15);
    } else if (normQuery.includes(name)) {
      bestPhraseBonus = Math.max(bestPhraseBonus, 0.8 + Math.min(0.2, name.split(" ").length * 0.05));
    } else if (normQuery.length >= 5 && name.includes(normQuery)) {
      const extraWords = Math.max(0, name.split(" ").length - normQuery.split(" ").length);
      bestPhraseBonus = Math.max(bestPhraseBonus, Math.max(0.5, 0.7 - extraWords * 0.06));
    }
  }
  score += bestPhraseBonus;

  const queryTokens = tokenizeContent(queryText);
  if (queryTokens.length > 0) {
    let hits = 0;
    const expandedQuery = expandUiTokens(queryTokens);
    for (const qt of queryTokens) {
      if (profile.tokens.has(qt)) {
        hits += 1;
      } else {
        const syns = UI_SYNONYMS[qt] ?? [];
        if (syns.some((s) => profile.tokens.has(s))) {
          hits += 0.75;
        }
      }
    }
    // Check overlap of profile's primary name tokens in query
    const nameTokens = tokenizeContent(
      `${fn.id.replace(/^(?:fill|click|select|highlight|navigate)_/, "").replace(/_/g, " ")} ${fn.name}`
    );
    let nameHits = 0;
    for (const nt of nameTokens) {
      if (expandedQuery.has(nt)) nameHits++;
    }
    const precision = hits / queryTokens.length;
    const nameRecall = nameTokens.length > 0 ? nameHits / Math.min(nameTokens.length, 4) : 0;
    score += precision * 0.5 + nameRecall * 0.45;
  }

  // Context hint tie-breaker (e.g., active scene/route like "/app/chat", "search", "evidence")
  if (contextHint) {
    const ctxTokens = tokenizeContent(contextHint);
    let ctxHits = 0;
    for (const ct of ctxTokens) {
      if (profile.tokens.has(ct)) ctxHits++;
    }
    score += Math.min(0.3, ctxHits * 0.07);
  }

  // Strong boost when the function lives on the currently active page/route
  if (activePageHint && fn.pageHint && fn.pageHint === activePageHint) {
    score += 0.55;
  }

  // Prefer primary instrumented controls (`data-ui`) over unlabeled secondary inputs/buttons
  if (fn.steps[0]?.target?.some((t) => t.kind === "dataUi")) {
    score += 0.15;
  }

  // Category preference
  const catIdx = preferredCategories.indexOf(fn.category ?? "");
  if (catIdx === 0) score += 0.2;
  else if (catIdx > 0) score += 0.1;

  return score;
}

interface ParsedStageAction {
  raw: string;
  calls: BeatFunctionCall[];
  highlightLabel?: string;
}

function isNonActionableDirection(dir: string): boolean {
  const norm = normalizeText(dir);
  if (!norm || norm.length < 3) return true;
  if (
    /^(?:pause|wait|let them answer|leave the deck|back to the deck|switch to \w+s window|close the |scroll a little|point left|point right)$/.test(
      norm
    )
  ) {
    return true;
  }
  if (/^(?:pause|wait until|let them|leave the deck|back to the deck)\b/.test(norm)) {
    return true;
  }
  return false;
}

function parseStageDirection(
  rawDir: string,
  functions: UIFunction[],
  sceneContext: string,
  activeRouteHint: string,
  activePageHint = ""
): ParsedStageAction {
  const calls: BeatFunctionCall[] = [];
  let highlightLabel: string | undefined;

  if (isNonActionableDirection(rawDir)) {
    return { raw: rawDir, calls };
  }

  const quoted = extractQuotedPayloads(rawDir);
  const fullCtx = `${sceneContext} ${activeRouteHint}`;

  // Split chained directives like `Switch to the second window. Click: Ask.` or `Click: A → B`
  const segments = rawDir
    .split(/(?:\.\s+|\s+then\s+)/i)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    if (isNonActionableDirection(seg)) continue;

    // 1. Typing / Filling with a payload
    if (/^(?:type|fill|enter|write|input|search|ask)\b/i.test(seg) || (/\b(?:type|fill|enter|search|ask)\s*:/i.test(seg))) {
      const payload = extractQuotedPayloads(seg)[0] ?? quoted[0];
      const targetDesc = seg
        .replace(/["“][^"”]+["”]/g, " ")
        .replace(/^(?:type|fill|enter|write|input|search|ask)\s*:?\s*/i, "")
        .trim();

      const inputFns = functions.filter((f) => f.category === "input" || f.id.startsWith("fill_"));
      if (inputFns.length > 0 && payload) {
        let bestFn = inputFns[0];
        let bestScore = -1;
        const queryForFn = targetDesc || fullCtx;
        for (const fn of inputFns) {
          const s = scoreFunctionCandidate(queryForFn, fn, ["input"], fullCtx, activePageHint);
          if (s > bestScore) {
            bestScore = s;
            bestFn = fn;
          }
        }
        const paramName = bestFn.parameters[0]?.name ?? "query";
        calls.push({
          functionId: bestFn.id,
          args: { [paramName]: payload },
        });
        continue;
      }
    }

    // 2. Selecting an option from a filter/select
    if (/^(?:select|choose|filter|pick)\b/i.test(seg)) {
      const selectFns = functions.filter((f) => f.category === "filter" || f.id.startsWith("select_"));
      if (selectFns.length > 0) {
        let bestFn: UIFunction | null = null;
        let bestScore = 0;
        for (const fn of selectFns) {
          const s = scoreFunctionCandidate(seg, fn, ["filter"], fullCtx, activePageHint);
          if (s > bestScore) {
            bestScore = s;
            bestFn = fn;
          }
        }
        if (bestFn && bestScore >= 0.45) {
          const param = bestFn.parameters[0];
          const segPayload: string | undefined = extractQuotedPayloads(seg)[0];
          let chosenVal: string | undefined = segPayload;
          if (!chosenVal && param?.enumValues) {
            const normSeg = normalizeText(seg);
            chosenVal = param.enumValues.find((v) => normSeg.includes(normalizeText(v)));
          }
          if (!chosenVal) {
            const trailingMatch = /\b(?:to|as|by|=)\s+([A-Za-z0-9 &._-]{2,40})$/i.exec(seg);
            if (trailingMatch) {
              chosenVal = trailingMatch[1].trim();
            }
          }
          if (!chosenVal && param?.defaultValue !== undefined) {
            chosenVal = String(param.defaultValue);
          }
          calls.push({
            functionId: bestFn.id,
            args: chosenVal ? { [param?.name ?? "value"]: chosenVal } : {},
          });
          continue;
        }
      }
    }

    // 3. Point / Highlight / Spotlight
    const pointMatch = /^(?:point(?:\s+at|\s+to)?|highlight|spotlight|focus(?:\s+on)?)\s*:?\s*(.+)$/i.exec(seg);
    if (pointMatch) {
      const targetPhrase = pointMatch[1].trim();
      highlightLabel = targetPhrase.slice(0, 60);
      const hlCandidates = functions.filter(
        (f) => f.category === "highlight" || f.id.startsWith("highlight_")
      );
      let bestFn: UIFunction | null = null;
      let bestScore = 0;
      for (const fn of hlCandidates) {
        const s = scoreFunctionCandidate(targetPhrase, fn, ["highlight"], fullCtx, activePageHint);
        if (s > bestScore) {
          bestScore = s;
          bestFn = fn;
        }
      }
      if (bestFn && bestScore >= 0.5) {
        calls.push({ functionId: bestFn.id, args: {} });
      }
      continue;
    }

    // 4. Click / Open / Navigate / Press / Toggle
    const clickMatch = /^(?:click|open|press|tap|toggle|submit|navigate(?:\s+to)?|go\s+to|hover)\s*:?\s*(.+)$/i.exec(seg);
    if (clickMatch) {
      // If direction has arrow chain `workspace switcher, top left → Oak & Ember Home`, focus on the first clickable control.
      // If direction has a quoted prompt/label after a colon (e.g. `Click the suggested follow-up: "Which TikTok..."`),
      // match on the control descriptor outside quotes unless nothing precedes it.
      const beforeArrow = clickMatch[1].split("→")[0].trim();
      const withoutQuotes = beforeArrow.replace(/["“][^"”]+["”]/g, " ").replace(/[:\s]+$/g, "").trim();
      const targetPhrase = withoutQuotes.length >= 3 ? withoutQuotes : beforeArrow;
      const clickableCandidates = functions.filter(
        (f) =>
          f.category === "action" ||
          f.category === "navigation" ||
          f.id.startsWith("click_") ||
          f.id.startsWith("navigate_")
      );

      let bestFn: UIFunction | null = null;
      let bestScore = 0;
      for (const fn of clickableCandidates) {
        const s = scoreFunctionCandidate(targetPhrase, fn, ["action", "navigation"], fullCtx);
        if (s > bestScore) {
          bestScore = s;
          bestFn = fn;
        }
      }

      if (bestFn && bestScore >= 0.7) {
        calls.push({ functionId: bestFn.id, args: {} });
      }
      continue;
    }
  }

  return { raw: rawDir, calls, highlightLabel };
}

/** Extract inline stage directions (`[...]`) from a block of Markdown lines, ignoring links/images. */
function extractStageDirectionsFromLine(line: string): string[] {
  const dirs: string[] = [];
  // Match `[...]` not preceded by `!` and not followed by `(` (markdown link)
  const re = /(?<!!)`?\[([^\[\]]{3,260})\]`?(?!\()/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const inner = m[1].trim();
    if (!inner || inner.startsWith("^")) continue;
    dirs.push(inner);
  }
  return dirs;
}

/**
 * Parse a Markdown demo script (e.g. `demo/SCRIPT.md` or `docs/DEMO-SCRIPT.md`)
 * into a structured DemoScript linked to discovered UIFunction IDs.
 */
export function parseMarkdownScript(
  demoId: string,
  markdown: string,
  functions: UIFunction[],
  targetUrl?: string
): DemoScript {
  const lines = markdown.split(/\r?\n/);

  let docTitle = humanizeSlug(demoId);
  const sections: Array<{ heading: string; lines: string[] }> = [];
  let current: { heading: string; lines: string[] } | null = null;
  let inFence = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(?:`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      if (current) current.lines.push(line);
      continue;
    }

    if (!inFence) {
      const h1 = /^#\s+(.+)$/.exec(trimmed);
      if (h1 && sections.length === 0 && !current) {
        docTitle = cleanHeadingTitle(h1[1]);
        continue;
      }

      const h2 = /^#{2,3}\s+(.+)$/.exec(trimmed);
      if (h2) {
        if (current) sections.push(current);
        current = { heading: h2[1].trim(), lines: [] };
        continue;
      }
    }

    if (current) current.lines.push(line);
  }
  if (current) sections.push(current);

  const beats: Beat[] = [];
  let activeRouteHint = "";
  let activePageHint = "";

  for (const sec of sections) {
    const sceneTitle = cleanHeadingTitle(sec.heading);
    const normScene = normalizeText(sceneTitle);

    // Skip reference/cast tables and trailing empty Q&A pointers
    if (
      /^(?:whos playing whom|table of contents|setup|prerequisites|appendix|references)$/.test(normScene)
    ) {
      continue;
    }

    const durationSec = parseEstimatedDurationSec(sec.heading);
    const notes: string[] = [];
    const expectedLines: string[] = [];

    // Group sequential narration lines with each actionable stage direction in this section
    interface SubChunk {
      narration: string[];
      directions: ParsedStageAction[];
      quotedFallbackPayloads: string[];
    }

    const chunks: SubChunk[] = [{ narration: [], directions: [], quotedFallbackPayloads: [] }];

    for (const rawLine of sec.lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed === "---" || trimmed.startsWith("|")) continue;

      if (trimmed.startsWith("🔧")) {
        notes.push(trimmed.replace(/^🔧\s*/, "").trim());
        continue;
      }

      const expMatch = /^\*\*Expected:\*\*\s*(.+)$/i.exec(trimmed);
      if (expMatch) {
        expectedLines.push(cleanMarkdownInline(expMatch[1]));
        continue;
      }

      const dirs = extractStageDirectionsFromLine(trimmed);
      const actionableDirs: ParsedStageAction[] = [];
      for (const d of dirs) {
        const parsed = parseStageDirection(d, functions, sceneTitle, activeRouteHint, activePageHint);
        if (parsed.calls.length > 0 || parsed.highlightLabel) {
          actionableDirs.push(parsed);
          // Update active route/context hint when we navigate or launch a tool
          for (const c of parsed.calls) {
            const fn = functions.find((f) => f.id === c.functionId);
            if (fn?.pageHint) {
              activePageHint = fn.pageHint;
              activeRouteHint = `${fn.pageHint} ${fn.name}`;
            } else if (fn) {
              activeRouteHint = fn.name;
            }
          }
        }
      }

      // Check if the line also carries narration text outside brackets
      const lineWithoutBrackets = trimmed.replace(/`?\[[^\[\]]+\]`?(?!\()/g, "").trim();
      const isQuoteNarration = trimmed.startsWith(">");
      const isMetaInstruction =
        /^\*(?:If |Remember|The |Check with)/.test(trimmed) ||
        /^\*\*(?:Be on this slide|Pause|Let them)/.test(trimmed) ||
        /^While it works/i.test(trimmed) ||
        /^→\s*\*\*/.test(trimmed);

      if (actionableDirs.length > 0) {
        const cur = chunks[chunks.length - 1];
        if (cur.directions.length > 0) {
          chunks.push({ narration: [], directions: actionableDirs, quotedFallbackPayloads: [] });
        } else {
          cur.directions.push(...actionableDirs);
        }
      }

      if (lineWithoutBrackets && !isMetaInstruction) {
        const cleanedLine = lineWithoutBrackets.replace(/^>\s*/, "").trim();
        if (cleanedLine.length >= 6) {
          // Narration appearing AFTER a stage direction leads into the NEXT stage direction
          if (chunks[chunks.length - 1].directions.length > 0) {
            chunks.push({ narration: [], directions: [], quotedFallbackPayloads: [] });
          }
          if (isQuoteNarration || !/^[-*]\s*\*\*If /.test(cleanedLine)) {
            chunks[chunks.length - 1].narration.push(cleanedLine);
          }
          // Capture explicit Ask/Search/Type quoted payloads in prose (e.g. `Ask “CPA by platform, last 14 days”`)
          if (/\b(?:ask|search|type|enter|query)\s+[“"][^”"]+[”"]/i.test(cleanedLine)) {
            chunks[chunks.length - 1].quotedFallbackPayloads.push(
              ...extractQuotedPayloads(cleanedLine)
            );
          }
        }
      }
    }

    // If a sub-chunk had a quoted search/ask payload in prose without an explicit `[Type: ...]` bracket, bind it
    for (const ch of chunks) {
      const hasFill = ch.directions.some((d) =>
        d.calls.some((c) => c.functionId.startsWith("fill_"))
      );
      if (!hasFill && ch.quotedFallbackPayloads.length > 0) {
        const inputFns = functions.filter((f) => f.category === "input" || f.id.startsWith("fill_"));
        if (inputFns.length > 0) {
          let bestFn = inputFns[0];
          let bestScore = -1;
          for (const fn of inputFns) {
            const s = scoreFunctionCandidate(`${sceneTitle} ${ch.narration.join(" ")}`, fn, ["input"], activeRouteHint);
            if (s > bestScore) {
              bestScore = s;
              bestFn = fn;
            }
          }
          const paramName = bestFn.parameters[0]?.name ?? "query";
          ch.directions.push({
            raw: `Type: "${ch.quotedFallbackPayloads[0]}"`,
            calls: [{ functionId: bestFn.id, args: { [paramName]: ch.quotedFallbackPayloads[0] } }],
          });
        }
      }
    }

    const hasAnyActionable = chunks.some((c) => c.directions.length > 0);
    const nonEmptyChunks = chunks.filter((c) =>
      hasAnyActionable ? c.directions.length > 0 : c.narration.length > 0 || c.directions.length > 0
    );
    if (nonEmptyChunks.length === 0) continue;

    for (let ci = 0; ci < nonEmptyChunks.length; ci++) {
      const ch = nonEmptyChunks[ci];
      const functionCalls: BeatFunctionCall[] = [];
      const seenCallKeys = new Set<string>();
      let highlightLabel: string | undefined;

      for (const dir of ch.directions) {
        if (dir.highlightLabel && !highlightLabel) {
          highlightLabel = dir.highlightLabel;
        }
        for (const call of dir.calls) {
          const key = `${call.functionId}:${JSON.stringify(call.args)}`;
          if (!seenCallKeys.has(key)) {
            seenCallKeys.add(key);
            functionCalls.push(call);
          }
        }
      }

      const firstDirTitle = ch.directions[0]?.raw
        ? cleanMarkdownInline(ch.directions[0].raw).slice(0, 64)
        : undefined;
      const beatTitle =
        nonEmptyChunks.length === 1
          ? sceneTitle
          : firstDirTitle || `${sceneTitle} (${ci + 1})`;

      const triggerPhrases = extractTriggerPhrases(ch.narration, beatTitle);
      const beatIndex = beats.length;
      const beatId = `beat_${String(beatIndex + 1).padStart(2, "0")}_${slugify(beatTitle) || "step"}`;

      beats.push({
        id: beatId,
        index: beatIndex,
        scene: sceneTitle,
        title: beatTitle,
        triggerMode: functionCalls.length > 0 ? "auto" : "manual",
        triggerPhrases,
        functionCalls,
        ...(highlightLabel ? { highlightLabel } : {}),
        ...(notes.length > 0 && ci === 0 ? { speakerNotes: notes.join(" ") } : {}),
        ...(expectedLines.length > 0 && ci === nonEmptyChunks.length - 1
          ? { expectedOutcome: expectedLines.join(" ") }
          : {}),
        ...(durationSec
          ? { estimatedDurationSec: Math.max(10, Math.round(durationSec / nonEmptyChunks.length)) }
          : {}),
      });
    }
  }

  return DemoScriptSchema.parse({
    schemaVersion: 1,
    demoId,
    title: docTitle,
    ...(targetUrl ? { targetUrl } : {}),
    beats,
  });
}

/**
 * Synthesize a smart happy-path DemoScript automatically when no Markdown demo script exists.
 */
export function synthesizeHappyPathScript(
  demoId: string,
  title: string,
  functions: UIFunction[],
  targetUrl?: string
): DemoScript {
  const beats: Beat[] = [];

  const inputs = functions.filter((f) => f.category === "input" || f.id.startsWith("fill_"));
  const selects = functions.filter((f) => f.category === "filter" || f.id.startsWith("select_"));
  const actions = functions.filter((f) => f.category === "action" || f.id.startsWith("click_"));
  const highlights = functions.filter((f) => f.category === "highlight" || f.id.startsWith("highlight_"));
  const navigations = functions.filter((f) => f.category === "navigation" || f.id.startsWith("navigate_"));

  const pushBeat = (beat: Omit<Beat, "id" | "index">) => {
    const index = beats.length;
    beats.push({
      ...beat,
      id: `beat_${String(index + 1).padStart(2, "0")}_${slugify(beat.title) || "step"}`,
      index,
    });
  };

  // 1. Opening / Navigation or Highlight beat
  const primaryNav = navigations.find((n) => n.pageHint === "/app" || n.pageHint === "/") ?? navigations[0];
  const primaryHighlight = highlights[0];
  if (primaryNav || primaryHighlight) {
    const calls: BeatFunctionCall[] = [];
    if (primaryNav) calls.push({ functionId: primaryNav.id, args: {} });
    if (primaryHighlight) calls.push({ functionId: primaryHighlight.id, args: {} });
    pushBeat({
      scene: "Overview",
      title: primaryHighlight ? primaryHighlight.name : primaryNav!.name,
      triggerMode: "auto",
      triggerPhrases: [
        "Let me walk you through the main overview",
        "Here is what users see first when they open the app",
      ],
      functionCalls: calls,
      highlightLabel: primaryHighlight?.steps[0]?.label,
      speakerNotes: "Introduce the product layout and key value proposition.",
      estimatedDurationSec: 30,
    });
  }

  // 2. Main input / query beats (up to 3 highest-signal inputs)
  for (const fn of inputs.slice(0, 3)) {
    const param = fn.parameters[0];
    const cleanLabel = fn.name.replace(/^Fill\s+/i, "");
    const defaultVal =
      param?.defaultValue !== undefined ? String(param.defaultValue) : "Sample query";
    const args: Record<string, string> = param ? { [param.name]: defaultVal } : {};

    pushBeat({
      scene: "Interactive Flow",
      title: fn.name,
      triggerMode: "auto",
      triggerPhrases: [
        `Let me enter a query into ${cleanLabel}`,
        `We can type directly into ${cleanLabel}`,
        `Let us try ${cleanLabel} live`,
      ],
      functionCalls: [{ functionId: fn.id, args }],
      speakerNotes: fn.description,
      estimatedDurationSec: 30,
    });
  }

  // 3. Select / filter beats (up to 2 selectors)
  for (const fn of selects.slice(0, 2)) {
    const param = fn.parameters[0];
    const cleanLabel = fn.name.replace(/^Select\s+/i, "");
    const enums = param?.enumValues ?? [];
    const chosen =
      enums.find((v) => !/^all$/i.test(v)) ??
      enums[0] ??
      (param?.defaultValue !== undefined ? String(param.defaultValue) : "default");
    const args: Record<string, string> = param ? { [param.name]: chosen } : {};

    pushBeat({
      scene: "Filtering & Drilldown",
      title: fn.name,
      triggerMode: "auto",
      triggerPhrases: [
        `Now let us filter by ${cleanLabel}`,
        `We can narrow this down using ${cleanLabel}`,
      ],
      functionCalls: [{ functionId: fn.id, args }],
      speakerNotes: fn.description,
      estimatedDurationSec: 25,
    });
  }

  // 4. Primary interactive click actions (up to 3 highest-signal clicks)
  const usedClickIds = new Set<string>();
  for (const fn of actions) {
    if (usedClickIds.size >= 3) break;
    // Skip redundant submit button if an input already submits it
    if (fn.id.includes("submit") && inputs.some((i) => i.steps.length > 1)) continue;
    usedClickIds.add(fn.id);

    const cleanLabel = fn.name.replace(/^Click\s+/i, "");
    pushBeat({
      scene: "Key Actions",
      title: fn.name,
      triggerMode: "auto",
      triggerPhrases: [
        `Let me open ${cleanLabel}`,
        `Next we can click ${cleanLabel}`,
        `Here is ${cleanLabel} in action`,
      ],
      functionCalls: [{ functionId: fn.id, args: {} }],
      speakerNotes: fn.description,
      estimatedDurationSec: 25,
    });
  }

  // Fallback beat if the repo has no interactive controls yet
  if (beats.length === 0) {
    pushBeat({
      scene: "Walkthrough",
      title: "Product Overview",
      triggerMode: "manual",
      triggerPhrases: ["Welcome to the live walkthrough"],
      functionCalls: [],
      speakerNotes: "Walk through the application overview.",
      estimatedDurationSec: 30,
    });
  }

  return DemoScriptSchema.parse({
    schemaVersion: 1,
    demoId,
    title: `${title} Demo`,
    ...(targetUrl ? { targetUrl } : {}),
    beats,
  });
}

export interface BuildScriptOptions {
  demoId: string;
  title: string;
  repoPath: string;
  files: RepoFile[];
  functions: UIFunction[];
  scriptPath?: string;
  targetUrl?: string;
}

export function buildDemoScript(options: BuildScriptOptions): {
  script: DemoScript;
  discoveredScriptPath: string | null;
} {
  const discovered = discoverScriptFile(options.repoPath, options.files, options.scriptPath);
  if (discovered) {
    const raw = readFileSync(discovered, "utf8");
    const parsed = parseMarkdownScript(options.demoId, raw, options.functions, options.targetUrl);
    if (parsed.beats.length > 0) {
      return { script: parsed, discoveredScriptPath: discovered };
    }
  }

  return {
    script: synthesizeHappyPathScript(
      options.demoId,
      options.title,
      options.functions,
      options.targetUrl
    ),
    discoveredScriptPath: discovered,
  };
}
