import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { analyzeRepo } from "@demo-twin/analyzer";
import { SpendGuard } from "@demo-twin/core";
import { createDemoTwinHub, QAEngine } from "../index.js";

describe("spend policy at product entry points", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it("keeps analysis, question answering and both voice roles offline even with a key present", async () => {
    vi.stubEnv("OPENAI_API_KEY", "dummy-only");
    vi.stubEnv("DEMO_TWIN_API_BUDGET_USD", "0");
    const localFetch = globalThis.fetch;
    const modelRequest = vi.fn<typeof fetch>(async () => {
      throw Error("Unexpected outbound call");
    });
    vi.stubGlobal("fetch", modelRequest);
    const pack = await analyzeRepo({
      repoPath: join(import.meta.dirname, "../../../../fixtures/sample-app"),
    });
    const hub = await createDemoTwinHub({ port: 0, pack });
    try {
      expect(hub.getState().budget?.limit).toBe(0);
      const post = async (path: string, body: unknown) => {
        const result = await localFetch(hub.url + "/api/" + path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        expect(result.ok).toBe(true);
        return result.json();
      };
      for (const role of ["presenter", "meeting"])
        expect(await post("realtime/session", { role })).toMatchObject({ mode: "mock" });
      const question = "How does row-level security work?";
      expect(await post("qa", { question, allowLlm: true })).toMatchObject({
        question,
        citations: expect.arrayContaining([expect.objectContaining({ lineStart: expect.any(Number) })]),
      });
      expect(await post("cards/draft", { question })).toMatchObject({ card: { question } });
      expect(modelRequest).not.toHaveBeenCalled();
    } finally {
      await hub.close();
    }
  });
  it("never sends passive questions and falls back to the index after a budget block", async () => {
    const dir = mkdtempSync(join(tmpdir(), "twin-fake-"));
    const guard = new SpendGuard(dir, "0.03");
    const pack = await analyzeRepo({
      repoPath: join(import.meta.dirname, "../../../../fixtures/sample-app"),
      offline: true,
    });
    const question = "How does row-level security work?";
    const modelRequest = vi.fn<typeof fetch>(async () =>
      Response.json({
        usage: { prompt_tokens: 90000, completion_tokens: 80 },
        choices: [
          {
            message: {
              content: JSON.stringify({
                answerBullets: ["Mock refinement"],
                spokenSummary: "Mock summary",
              }),
            },
          },
        ],
      })
    );
    vi.stubGlobal("fetch", modelRequest);
    try {
      const qa = new QAEngine(pack.knowledge, { apiKey: "dummy-only", model: "gpt-4o-mini", guard });
      for (const source of ["meeting", "mic", "voice_command"] as const) {
        const card = await qa.answer(question, source, { allowLlm: true });
        expect(card?.citations.length).toBeGreaterThan(0);
      }
      expect(modelRequest).not.toHaveBeenCalled();
      expect((await qa.answer(question, "manual"))?.answerBullets[0]).toEqual("Mock refinement");
      expect(guard.snapshot()).toMatchObject({
        status: "blocked",
        requests: 1,
        input: 90000,
        output: 80,
      });
      const fallback = await qa.answer(question, "manual");
      expect(fallback?.answerBullets[0]).not.toEqual("Mock refinement");
      expect(fallback?.citations.length).toBeGreaterThan(0);
      expect(modelRequest).toHaveBeenCalledTimes(1);
      const ledger = readFileSync(join(dir, "api-spend-v1.json"), "utf8");
      expect(ledger).not.toContain(question);
      expect(ledger).not.toContain("dummy-only");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
