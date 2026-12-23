import { z } from "zod";
import { guardedChat,DemoPackSchema, loadLocalEnv, type DemoPack } from "@demo-twin/core";

export interface EnrichOptions {
  offline?: boolean;
  repoPath?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  baseUrl?: string;
}

export interface EnrichResult {
  pack: DemoPack;
  enriched: boolean;
  reason?: string;
}

const EnrichmentResponseSchema = z.object({
  functions: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1).max(80).optional(),
        description: z.string().min(1).max(240).optional(),
      })
    )
    .optional()
    .default([]),
  beats: z
    .array(
      z.object({
        id: z.string().min(1),
        title: z.string().min(1).max(100).optional(),
        triggerPhrases: z.array(z.string().min(4).max(140)).min(1).max(5).optional(),
        speakerNotes: z.string().max(300).optional(),
      })
    )
    .optional()
    .default([]),
});

/**
 * Optionally enrich discovered UIFunction descriptions and Beat triggerPhrases
 * using OpenAI Chat Completions (`OPENAI_CHAT_MODEL`, default `gpt-4o-mini`).
 * Strictly validates output with Zod and always falls back safely to the
 * deterministic static pack if offline, missing a key, or on any error.
 */
export async function enrichDemoPack(
  pack: DemoPack,
  options: EnrichOptions = {}
): Promise<EnrichResult> {
  if (options.offline) {
    return { pack, enriched: false, reason: "offline" };
  }

  // Load .env / .env.local from cwd and target repo without overwriting process.env
  loadLocalEnv(process.cwd());
  if (options.repoPath) {
    loadLocalEnv(options.repoPath);
  }

  const apiKey = (options.apiKey ?? process.env.OPENAI_API_KEY ?? "").trim();
  if (!apiKey) {
    return { pack, enriched: false, reason: "missing_api_key" };
  }

  const model = (options.model ?? process.env.OPENAI_CHAT_MODEL ?? "gpt-4o-mini").trim() || "gpt-4o-mini";
  const baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? 20_000;

  const compactSummary = {
    packName: pack.name,
    functions: pack.functions.slice(0, 30).map((f) => ({
      id: f.id,
      name: f.name,
      description: f.description,
      pageHint: f.pageHint,
    })),
    beats: pack.script.beats.slice(0, 20).map((b) => ({
      id: b.id,
      scene: b.scene,
      title: b.title,
      triggerPhrases: b.triggerPhrases,
      functionIds: b.functionCalls.map((c) => c.functionId),
    })),
  };

  const systemPrompt = [
    "You polish Demo Twin metadata for live voice-driven software demos.",
    "Given a JSON summary of discovered UI functions and demo script beats, return JSON with keys `functions` and `beats`.",
    "Rules:",
    "- Only reference existing `id` values from the input. Never invent new IDs.",
    "- Keep function `name` short (2-5 words) and `description` crisp (1 sentence).",
    "- Make beat `triggerPhrases` natural spoken presenter phrases (3-10 words, no quotation marks, no negations, no questions) that uniquely cue the beat.",
    "- Return valid JSON only matching: {\"functions\":[{\"id\",\"name\",\"description\"}],\"beats\":[{\"id\",\"title\",\"triggerPhrases\":[...],\"speakerNotes\"}]}.",
  ].join("\n");

  try {
    const response = await guardedChat(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 2048,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: JSON.stringify(compactSummary) },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return { pack, enriched: false, reason: `http_${response.status}` };
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = payload.choices?.[0]?.message?.content;
    if (!rawContent) {
      return { pack, enriched: false, reason: "empty_response" };
    }

    const parsedJson: unknown = JSON.parse(rawContent);
    const validated = EnrichmentResponseSchema.safeParse(parsedJson);
    if (!validated.success) {
      return { pack, enriched: false, reason: "schema_validation_failed" };
    }

    const fnUpdates = new Map(validated.data.functions.map((u) => [u.id, u]));
    const beatUpdates = new Map(validated.data.beats.map((u) => [u.id, u]));

    const mergedCandidate: DemoPack = {
      ...pack,
      functions: pack.functions.map((fn) => {
        const upd = fnUpdates.get(fn.id);
        if (!upd) return fn;
        return {
          ...fn,
          name: upd.name?.trim() || fn.name,
          description: upd.description?.trim() || fn.description,
        };
      }),
      script: {
        ...pack.script,
        beats: pack.script.beats.map((beat) => {
          const upd = beatUpdates.get(beat.id);
          if (!upd) return beat;
          const sanitizedPhrases = upd.triggerPhrases
            ?.map((p) => p.replace(/[“”"]/g, "").trim())
            .filter((p) => p.length >= 4);
          return {
            ...beat,
            title: upd.title?.trim() || beat.title,
            triggerPhrases:
              sanitizedPhrases && sanitizedPhrases.length > 0
                ? sanitizedPhrases
                : beat.triggerPhrases,
            speakerNotes: upd.speakerNotes?.trim() || beat.speakerNotes,
          };
        }),
      },
    };

    const finalCheck = DemoPackSchema.safeParse(mergedCandidate);
    if (!finalCheck.success) {
      return { pack, enriched: false, reason: "merged_pack_invalid" };
    }

    return { pack: finalCheck.data, enriched: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "enrich_failed";
    return { pack, enriched: false, reason };
  }
}
