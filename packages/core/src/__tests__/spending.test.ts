import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadLocalEnv } from "../env.js";
import { SpendGuard, guardedChat } from "../spending.js";

const url = "https://api.openai.com/v1/chat/completions";
const init = { body: JSON.stringify({ model: "gpt-4o-mini", max_tokens: 300 }) };
describe("API spending reservations", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "twin-budget-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it.each(["", "0", "-1", "20.01", "NaN", "1e3", "0.001"])(
    "never authorizes budget %s",
    async (value) => {
      const send = vi.fn<typeof fetch>();
      await expect(guardedChat(url, init, new SpendGuard(root, value), send)).rejects.toThrow();
      expect(send).not.toHaveBeenCalled();
    }
  );
  it("ignores repository-controlled budget overrides including Windows casing", () => {
    vi.stubEnv("DEMO_TWIN_API_BUDGET_USD", undefined);
    try {
      writeFileSync(
        join(root, ".env.local"),
        "DEMO_TWIN_API_BUDGET_USD=20\ndemo_twin_api_budget_usd=20"
      );
      loadLocalEnv(root);
      expect(new SpendGuard(root).snapshot().status).toBe("off");
      expect(process.env.demo_twin_api_budget_usd).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("persists the ceiling through a restart and accounts for pending requests before the next call", () => {
    writeFileSync(
      join(root, "api-spend-v1.json"),
      JSON.stringify({
        version: 1,
        spent: 19979000,
        pending: 0,
        requests: 999,
        input: 1,
        output: 1,
        unpriced: 0,
      })
    );
    const a = new SpendGuard(root, "20");
    expect(a.snapshot().status).toBe("warning");
    const settle = a.reserveChat("gpt-4o-mini");
    const b = new SpendGuard(root, "20");
    expect(b.snapshot()).toMatchObject({ status: "blocked", pending: 0.020429 });
    expect(() => b.reserveChat("gpt-4o-mini")).toThrow();
    settle(null);
    expect(b.snapshot()).toMatchObject({ spent: 19.999429, pending: 0, status: "blocked" });
  });
  it("strips authorization for a local test endpoint and blocks unknown proxies", async () => {
    const guard = new SpendGuard(root, "0");
    const send = vi.fn<typeof fetch>(async () => Response.json({}));
    const options = { ...init, headers: { Authorization: "Bearer fake" } };
    await guardedChat("http://127.0.0.1:5555/test", options, guard, send);
    expect(new Headers(send.mock.calls[0][1]?.headers).has("Authorization")).toBe(false);
    expect(send.mock.calls[0][1]?.redirect).toBe("error");
    await expect(
      guardedChat("https://unpriced.example/v1/chat/completions", options, guard, send)
    ).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("refuses calls with a preexisting writer lock", async () => {
    const guard = new SpendGuard(root, "20");
    writeFileSync(join(root, "api-spend-v1.json.lock"), "");
    expect(guard.snapshot().status).toBe("error");
    const send = vi.fn<typeof fetch>();
    await expect(guardedChat(url, init, guard, send)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
  it("reserves before the call and prevents a parallel process passing the limit", () => {
    const a = new SpendGuard(root, "0.03"),
      b = new SpendGuard(root, "0.03");
    const settle = a.reserveChat("gpt-4o-mini");
    expect(b.snapshot().pending).toBeGreaterThan(0.02);
    expect(() => b.reserveChat("gpt-4o-mini")).toThrow();
    settle({ prompt_tokens: 2000, completion_tokens: 500 });
    settle({});
    expect(b.snapshot()).toMatchObject({
      spent: 0.0006,
      input: 2000,
      output: 500,
      requests: 1,
      pending: 0,
    });
    expect(new SpendGuard(root, "0.03").snapshot().spent).toBe(0.0006);
  });
  it("charges the full reservation on uncertain usage and stops subsequent calls", async () => {
    const guard = new SpendGuard(root, "0.03");
    const send = vi.fn<typeof fetch>(async () => {
      throw Error("network timeout");
    });
    await expect(guardedChat(url, init, guard, send)).rejects.toThrow();
    await expect(guardedChat(url, init, guard, send)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
    expect(guard.snapshot()).toMatchObject({ unpriced: 1, status: "blocked", pending: 0 });
  });
  it("emits the warning at 80 percent, then blocks when the next request cannot fit", () => {
    const guard = new SpendGuard(root, "0.25");
    for (let i = 0; i < 10; i++) guard.reserveChat("gpt-4o-mini")(null);
    expect(guard.snapshot().status).toBe("warning");
    guard.reserveChat("gpt-4o-mini")(null);
    guard.reserveChat("gpt-4o-mini")(null);
    expect(guard.snapshot().status).toBe("blocked");
    expect(guard.snapshot().spent).toBeLessThan(0.25);
  });
  it("rejects unknown models, oversized calls and corrupt ledgers without a network request", async () => {
    const guard = new SpendGuard(root, "20");
    const send = vi.fn<typeof fetch>();
    for (const body of [
      { model: "expensive", max_tokens: 2 },
      { model: "gpt-4o-mini", max_tokens: 8000 },
      { model: "gpt-4o-mini", max_tokens: 400, web_search_options: {} },
      {
        model: "gpt-4o-mini",
        max_tokens: 400,
        messages: [{ role: "user", content: [{ type: "image" }] }],
      },
    ])
      await expect(guardedChat(url, { body: JSON.stringify(body) }, guard, send)).rejects.toThrow();
    writeFileSync(join(root, "api-spend-v1.json"), "invalid");
    await expect(guardedChat(url, init, guard, send)).rejects.toThrow();
    expect(guard.snapshot().status).toBe("error");
    expect(send).not.toHaveBeenCalled();
  });
  it("settles reported usage and leaves the caller's response readable", async () => {
    const send = vi.fn<typeof fetch>(async () =>
      Response.json({ usage: { prompt_tokens: 1000, completion_tokens: 100 }, ok: true })
    );
    const guard = new SpendGuard(root, "20");
    const response = await guardedChat(url, init, guard, send);
    expect(await response.json()).toMatchObject({ ok: true });
    expect(guard.snapshot()).toMatchObject({ input: 1000, output: 100, spent: 0.00021, limit: 20 });
  });
});
