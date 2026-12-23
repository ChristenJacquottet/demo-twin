import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DemoScriptSchema } from "@demo-twin/core";
import { applyReview } from "../review.js";

describe("authored cue reviews", () => {
  const script = DemoScriptSchema.parse({
    schemaVersion: 1,
    demoId: "sample",
    title: "sample",
    beats: [
      {
        id: "draft",
        index: 0,
        scene: "Editor",
        title: "Write",
        functionCalls: [{ functionId: "fill" }],
      },
    ],
  });
  const entry = {
    calls: ["fill"],
    cues: ["Write the proposal"],
    checks: [{ dataUi: "field", value: "proposal" }],
  };
  function review(beats: unknown[]) {
    const path = mkdtempSync(join(tmpdir(), "dt-review-"));
    try {
      writeFileSync(join(path, "demo-twin.review.json"), JSON.stringify({ version: 1, beats }));
      return applyReview(path, script);
    } finally {
      rmSync(path, { recursive: true, force: true });
    }
  }
  it("applies approved cues without mutating the draft", () => {
    expect(review([entry]).beats[0].checks).toEqual(entry.checks);
    expect(script.beats[0].checks).toBeUndefined();
  });
  it("rejects changes to the number and sequence of calls", () => {
    expect(() => review([entry, entry])).toThrow("out of date");
    expect(() => review([{ ...entry, calls: ["fill", "send"] }])).toThrow("out of date");
  });
  it("accepts only declarative outcomes", () => {
    expect(() => review([{ ...entry, checks: [{ dataUi: "field", expression: "true" }] }])).toThrow();
    expect(() => review([{ ...entry, checks: [] }])).toThrow();
  });
});
