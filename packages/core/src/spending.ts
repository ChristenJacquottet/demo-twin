import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";

// All money values inside the ledger are integer millionths of a US dollar.
// https://developers.openai.com/api/docs/models/gpt-4o-mini
const USD = 1_000_000;
export const MAX_BUDGET = 20 * USD;
export const MAX_OUTPUT = 2048;
export const price = (input: number, output: number) => Math.ceil((input * 15 + output * 60) / 100);
const reserve = price(128000, MAX_OUTPUT);
const whole = z.number().int().nonnegative().safe();
const ledgerSchema = z
  .object({
    version: z.literal(1),
    spent: whole.max(MAX_BUDGET),
    pending: whole.max(MAX_BUDGET),
    requests: whole,
    input: whole,
    output: whole,
    unpriced: whole,
  })
  .strict()
  .refine((l) => l.spent + l.pending <= MAX_BUDGET);
type Ledger = z.infer<typeof ledgerSchema>;
const empty: Ledger = {
  version: 1,
  spent: 0,
  pending: 0,
  requests: 0,
  input: 0,
  output: 0,
  unpriced: 0,
};
const usageSchema = z.object({
  prompt_tokens: whole.max(128000),
  completion_tokens: whole.max(MAX_OUTPUT),
});
export type SpendSnapshot = {
  limit: number;
  ceiling: number;
  spent: number;
  pending: number;
  requests: number;
  input: number;
  output: number;
  unpriced: number;
  status: "off" | "ready" | "warning" | "blocked" | "error";
};

function limitMicros(raw: string | undefined) {
  if (!raw || !/^\d{1,2}(?:\.\d{1,2})?$/.test(raw.trim())) return 0;
  const n = Math.round(Number(raw) * USD);
  return n > MAX_BUDGET ? 0 : n;
}

// One durable ledger per OS user. No automatic reset on restart, midnight,
// session change or pack change. Never record keys, prompts, or answers.
export class SpendGuard {
  private readonly file: string;
  private readonly limit: number;
  constructor(
    private readonly dir = join(homedir(), ".demo-twin"),
    raw = process.env.DEMO_TWIN_API_BUDGET_USD
  ) {
    this.file = join(dir, "api-spend-v1.json");
    this.limit = limitMicros(raw);
  }
  private read(): Ledger {
    return existsSync(this.file)
      ? ledgerSchema.parse(JSON.parse(readFileSync(this.file, "utf8")))
      : { ...empty };
  }
  private change(fn: (data: Ledger) => void) {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const lock = this.file + ".lock";
    // Exclusive writer across the CLI, Hub and MCP processes. Fail closed on
    // contention, stale lock, corrupt data or a failed atomic replacement.
    const fd = openSync(lock, "wx", 0o600);
    try {
      const data = this.read();
      fn(data);
      const tmp = this.file + "." + randomUUID() + ".tmp";
      writeFileSync(tmp, JSON.stringify(ledgerSchema.parse(data)) + "\n", { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.file);
    } finally {
      closeSync(fd);
      unlinkSync(lock);
    }
  }
  snapshot(): SpendSnapshot {
    const base = { ceiling: MAX_BUDGET / USD, limit: this.limit / USD };
    try {
      const data = this.read(),
        used = data.spent + data.pending;
      return {
        ...base,
        spent: data.spent / USD,
        pending: data.pending / USD,
        requests: data.requests,
        input: data.input,
        output: data.output,
        unpriced: data.unpriced,
        status: !this.limit
          ? "off"
          : existsSync(this.file + ".lock")
            ? "error"
            : used + reserve > this.limit
              ? "blocked"
              : used * 5 >= 4 * this.limit
                ? "warning"
                : "ready",
      };
    } catch {
      return {
        ...base,
        spent: 0,
        pending: 0,
        requests: 0,
        input: 0,
        output: 0,
        unpriced: 0,
        status: "error",
      };
    }
  }
  reserveChat(model: string) {
    if (model !== "gpt-4o-mini" || !this.limit)
      throw Error("Paid requests disabled or unsupported model");
    this.change((data) => {
      if (data.spent + data.pending + reserve > this.limit) throw Error("Insufficient API budget");
      data.requests++;
      data.pending += reserve;
    });
    let closed = false;
    return (usage: unknown) => {
      if (closed) return;
      closed = true;
      const parsed = usageSchema.safeParse(usage);
      this.change((data) => {
        if (data.pending < reserve) throw Error("Reservation missing");
        data.pending -= reserve;
        if (!parsed.success || (!parsed.data.prompt_tokens && !parsed.data.completion_tokens)) {
          data.spent += reserve;
          data.unpriced++;
          return;
        }
        data.spent += price(parsed.data.prompt_tokens, parsed.data.completion_tokens);
        data.input += parsed.data.prompt_tokens;
        data.output += parsed.data.completion_tokens;
      });
    };
  }
}

export function loopback(url: string) {
  const parsed = new URL(url);
  return (
    ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) &&
    ["http:", "https:"].includes(parsed.protocol)
  );
}

export async function guardedChat(
  url: string,
  init: RequestInit,
  guard = new SpendGuard(),
  request: typeof fetch = fetch
) {
  // Never forward a user credential to a test server or proxy.
  if (loopback(url))
    return request(url, { ...init, headers: { "Content-Type": "application/json" }, redirect: "error" });
  if (url !== "https://api.openai.com/v1/chat/completions") throw Error("Unpriced API endpoint");
  const body = JSON.parse(String(init.body));
  if (
    !Number.isInteger(body.max_tokens) ||
    body.max_tokens < 1 ||
    body.max_tokens > MAX_OUTPUT ||
    Object.keys(body).some(
      (key) => !["model", "max_tokens", "messages", "response_format", "temperature"].includes(key)
    ) ||
    (body.messages !== undefined &&
      (!Array.isArray(body.messages) ||
        body.messages.some(
          (m: unknown) =>
            !m || typeof m !== "object" || !("content" in m) || typeof m.content !== "string"
        )))
  )
    throw Error("Unsupported billing parameters");
  const settle = guard.reserveChat(body.model);
  try {
    const response = await request(url, {
      ...init,
      body: JSON.stringify({ ...body, service_tier: "default" }),
      redirect: "error",
    });
    const payload = (await response
      .clone()
      .json()
      .catch(() => null)) as { usage?: unknown } | null;
    settle(response.ok ? payload?.usage : undefined);
    return response;
  } finally {
    // Unknown or interrupted responses keep the full estimate charged.
    settle(undefined);
  }
}
