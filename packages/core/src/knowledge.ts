import { randomUUID } from "node:crypto";
import type { Citation, Flashcard, KnowledgeChunk, KnowledgeIndex } from "./schemas.js";
import { normalizeText, tokenizeContent } from "./matcher.js";

export interface ScoredChunk {
  chunk: KnowledgeChunk;
  score: number;
}

/**
 * Fast, deterministic BM25-inspired retriever over KnowledgeIndex.
 * Works completely offline with zero API keys and produces exact file:line citations.
 */
export class KnowledgeRetriever {
  private readonly chunks: KnowledgeChunk[];
  private readonly docFreq: Map<string, number> = new Map();
  private readonly chunkTokenMaps: Map<string, Map<string, number>> = new Map();
  private readonly avgDocLen: number;

  constructor(index: KnowledgeIndex | null | undefined) {
    this.chunks = index?.chunks ?? [];
    let totalLen = 0;

    for (const chunk of this.chunks) {
      const tokens = tokenizeContent(
        `${chunk.heading} ${chunk.heading} ${chunk.filePath} ${chunk.keywords.join(" ")} ${chunk.content}`
      );
      totalLen += tokens.length;

      const tf = new Map<string, number>();
      for (const tok of tokens) {
        tf.set(tok, (tf.get(tok) ?? 0) + 1);
      }
      this.chunkTokenMaps.set(chunk.id, tf);

      for (const tok of tf.keys()) {
        this.docFreq.set(tok, (this.docFreq.get(tok) ?? 0) + 1);
      }
    }

    this.avgDocLen = this.chunks.length > 0 ? totalLen / this.chunks.length : 1;
  }

  search(query: string, topK = 4): ScoredChunk[] {
    if (this.chunks.length === 0) return [];
    const queryTokens = expandTechnicalAcronyms(tokenizeContent(query));
    if (queryTokens.length === 0) return [];

    const normQuery = normalizeText(query);
    const N = this.chunks.length;
    const k1 = 1.5;
    const b = 0.75;

    const scored: ScoredChunk[] = [];

    for (const chunk of this.chunks) {
      const tfMap = this.chunkTokenMaps.get(chunk.id);
      if (!tfMap) continue;

      let docLen = 0;
      for (const v of tfMap.values()) docLen += v;

      let score = 0;
      for (const qTok of queryTokens) {
        const df = this.docFreq.get(qTok) ?? 0;
        let tf = tfMap.get(qTok) ?? 0;

        // Prefix stem matching fallback
        if (tf === 0 && qTok.length >= 4) {
          for (const [docTok, count] of tfMap.entries()) {
            if (docTok.startsWith(qTok.slice(0, 4)) || qTok.startsWith(docTok.slice(0, 4))) {
              tf += count * 0.6;
            }
          }
        }
        if (tf === 0) continue;

        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * docLen) / this.avgDocLen)));
      }

      // Boost exact heading or phrase matches
      const normHeading = normalizeText(chunk.heading);
      if (normHeading && normQuery.includes(normHeading)) {
        score += 3.0;
      }
      if (chunk.sourceType === "doc") {
        score *= 1.15;
      }

      if (score > 0.2) {
        scored.push({ chunk, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  /**
   * Build a deterministic, repo-grounded Flashcard offline (can be enriched by an LLM in Hub).
   */
  buildOfflineFlashcard(question: string, source: Flashcard["source"] = "manual"): Flashcard | null {
    const matches = this.search(question, 3);
    if (matches.length === 0) return null;

    // Retrieval rank alone is not evidence. Expanded terms help find candidates,
    // but only coverage of the original question can justify showing a card.
    const subject = question.replace(
      /\b(?:i['’]?m blanking|help me out|remind me|explain|tell us|walk us through)\b/gi,
      " "
    );
    const terms = [...new Set(tokenizeContent(subject))].filter((t) => !questionWords.has(t));
    if (!terms.length) return null;
    const evidence = new Set(
      matches.flatMap(({ chunk }) => tokenizeContent(chunk.heading + " " + chunk.content))
    );
    const supported = terms.filter(
      (t) =>
        evidence.has(t) || (ACRONYM_EXPANSIONS[t]?.filter((word) => evidence.has(word)).length ?? 0) >= 2
    );
    if (supported.length / terms.length < 0.65) return null;
    const queryTokens = new Set(expandTechnicalAcronyms(terms));
    const excerpts: { bullet: string; citation: Citation; score: number }[] = [];
    for (const { chunk } of matches) {
      // A chunk may have ranked well only because of a heading or path.
      // Never show an unrelated first sentence just to fill three slots.
      const sentences = chunk.content
        .split(/(?<=[.!?])\s+|\n+/)
        .filter((s) => !/^\s*(?:#|<|[|]|```)/.test(s))
        .map((s) => s.replace(/^[-*>\s]+/, "").trim())
        .filter((s) => s.length >= 16 && s.length <= 480);
      let bestSentence = "";
      let bestHits = 0;
      for (const sentence of sentences) {
        const tokens = new Set(tokenizeContent(sentence));
        const hits = [...tokens].reduce(
          (score, t) => score + (terms.includes(t) ? 3 : queryTokens.has(t) ? 1 : 0),
          0
        );
        if (hits > bestHits) {
          bestHits = hits;
          bestSentence = sentence;
        }
      }
      if (!bestSentence) continue;
      const bullet = bestSentence.replace(/\*\*|`/g, "");
      if (excerpts.some((e) => e.bullet === bullet)) continue;
      excerpts.push({
        bullet,
        score: bestHits,
        citation: {
          filePath: chunk.filePath,
          lineStart: chunk.lineStart,
          lineEnd: chunk.lineEnd,
          heading: chunk.heading,
          snippet: bestSentence.slice(0, 160),
        },
      });
    }
    if (!excerpts.length) return null;
    excerpts.sort((a, b) => b.score - a.score || a.bullet.length - b.bullet.length);
    const bullets = excerpts.map((e) => e.bullet);
    const citations = excerpts.map((e) => e.citation);

    // Fraction of substantive terms supported, never a probability of correctness.
    const confidence = supported.length / terms.length;
    const spokenSummary = bullets.slice(0, 2).join(" ");

    return {
      id: `fc_${randomUUID().slice(0, 8)}`,
      question,
      answerBullets: bullets.slice(0, 3),
      spokenSummary,
      citations,
      source,
      confidence,
      createdAt: new Date().toISOString(),
    };
  }
}

const questionWords = new Set(
  "what how why when where which who does do did as could would should have has will work works project handle happens about".split(
    " "
  )
);

const ACRONYM_EXPANSIONS: Record<string, string[]> = {
  rls: ["rls", "row", "level", "security", "isolation", "tenant"],
  auth: ["auth", "authentication", "login", "session", "token", "identity"],
  sso: ["sso", "single", "sign", "auth", "token"],
  cpa: ["cpa", "cost", "acquisition", "spend"],
  api: ["api", "endpoint", "route", "rest", "data"],
  pdf: ["pdf", "export", "download", "report"],
  mcp: ["mcp", "model", "context", "protocol", "tool"],
  stt: ["stt", "speech", "transcription", "whisper", "realtime"],
};

function expandTechnicalAcronyms(tokens: string[]): string[] {
  const expanded = new Set<string>(tokens);
  for (const tok of tokens) {
    const extras = ACRONYM_EXPANSIONS[tok];
    if (extras) {
      for (const e of extras) expanded.add(e);
    }
  }
  return Array.from(expanded);
}
