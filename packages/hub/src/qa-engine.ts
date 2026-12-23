import {
  guardedChat,
  type SpendGuard,
  KnowledgeRetriever,
  type Flashcard,
  type KnowledgeIndex,
  type ScoredChunk,
} from "@demo-twin/core";

export interface QAEngineOptions {
  guard?: SpendGuard;
  offline?: boolean;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  baseUrl?: string;
}

export interface QAAnswerOptions {
  allowLlm?: boolean;
  timeoutMs?: number;
  model?: string;
  apiKey?: string;
}

interface LlmRefinedAnswer {
  answerBullets: string[];
  spokenSummary: string;
}

const DEFAULT_CHAT_MODEL = "gpt-4o-mini";
const DEFAULT_TIMEOUT_MS = 4500;
const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";

/**
 * Repo-grounded Q&A engine wrapping KnowledgeRetriever from @demo-twin/core.
 * Always builds a deterministic offline Flashcard first with exact file:line citations,
 * then optionally refines bullets + spokenSummary via OpenAI Chat Completions with
 * strict grounding and automatic fallback to the offline Flashcard on any error.
 */
export class QAEngine {
  private retriever: KnowledgeRetriever;
  private readonly options: QAEngineOptions;

  constructor(knowledgeIndex?: KnowledgeIndex | null, options: QAEngineOptions = {}) {
    this.retriever = new KnowledgeRetriever(knowledgeIndex);
    this.options = options;
  }

  setKnowledgeIndex(knowledgeIndex?: KnowledgeIndex | null): void {
    this.retriever = new KnowledgeRetriever(knowledgeIndex);
  }

  search(query: string, topK = 4): ScoredChunk[] {
    return this.retriever.search(query, topK);
  }

  async answer(
    question: string,
    source: Flashcard["source"] = "manual",
    options: QAAnswerOptions = {}
  ): Promise<Flashcard | null> {
    const cleanedQuestion = question.trim();
    if (!cleanedQuestion) return null;

    const offlineCard = this.retriever.buildOfflineFlashcard(cleanedQuestion, source);
    if (!offlineCard) {
      return null;
    }

    const allowLlm = source === "manual" && options.allowLlm !== false && !this.options.offline;
    const apiKey = (options.apiKey ?? this.options.apiKey ?? process.env.OPENAI_API_KEY ?? "").trim();

    if (!allowLlm || !apiKey) {
      return offlineCard;
    }

    const matches = this.retriever.search(cleanedQuestion, 3);
    if (matches.length === 0) {
      return offlineCard;
    }

    const model =
      (
        options.model ??
        this.options.model ??
        process.env.OPENAI_CHAT_MODEL ??
        DEFAULT_CHAT_MODEL
      ).trim() || DEFAULT_CHAT_MODEL;
    const timeoutMs = options.timeoutMs ?? this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const baseUrl = (this.options.baseUrl ?? DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, "");

    try {
      const refined = await this.refineWithLlm({
        question: cleanedQuestion,
        matches,
        apiKey,
        model,
        timeoutMs,
        baseUrl,
      });

      if (!refined) {
        return offlineCard;
      }

      return {
        ...offlineCard,
        answerBullets: refined.answerBullets,
        spokenSummary: refined.spokenSummary,
        // Always preserve exact verified citations from KnowledgeRetriever
        citations: offlineCard.citations,
      };
    } catch {
      return offlineCard;
    }
  }

  private async refineWithLlm(params: {
    question: string;
    matches: ScoredChunk[];
    apiKey: string;
    model: string;
    timeoutMs: number;
    baseUrl: string;
  }): Promise<LlmRefinedAnswer | null> {
    const excerpts = params.matches.map(({ chunk }, idx) => ({
      id: idx + 1,
      file: `${chunk.filePath}:${chunk.lineStart}-${chunk.lineEnd}`,
      heading: chunk.heading,
      content: chunk.content.slice(0, 1200),
    }));

    const systemPrompt = [
      "You are Demo Twin, a concise technical co-presenter answering live demo Q&A.",
      "Ground your answer STRICTLY in the provided repository excerpts.",
      "Never invent capabilities, numbers, endpoints, or behavior not stated in the excerpts.",
      'Return valid JSON only: {"answerBullets": string[], "spokenSummary": string}.',
      "Rules:",
      "- answerBullets: 2 to 3 concise, presenter-scannable bullets (each under 180 characters).",
      "- spokenSummary: 1 to 2 crisp natural sentences (under 240 characters) ready to speak aloud.",
    ].join("\n");

    const response = await guardedChat(
      `${params.baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.apiKey}`,
        },
        body: JSON.stringify({
          model: params.model,
          temperature: 0.2,
          max_tokens: 300,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            {
              role: "user",
              content: JSON.stringify({
                question: params.question,
                excerpts,
              }),
            },
          ],
        }),
        signal: AbortSignal.timeout(params.timeoutMs),
      },
      this.options.guard
    );

    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = payload.choices?.[0]?.message?.content;
    if (!rawContent) {
      return null;
    }

    const parsed = JSON.parse(rawContent) as {
      answerBullets?: unknown;
      spokenSummary?: unknown;
    };

    if (!Array.isArray(parsed.answerBullets)) {
      return null;
    }

    const answerBullets = parsed.answerBullets
      .filter((b): b is string => typeof b === "string")
      .map((b) => b.trim())
      .filter((b) => b.length > 0)
      .slice(0, 3);

    const spokenSummary = typeof parsed.spokenSummary === "string" ? parsed.spokenSummary.trim() : "";

    if (answerBullets.length === 0 || !spokenSummary) {
      return null;
    }

    return {
      answerBullets,
      spokenSummary,
    };
  }
}
