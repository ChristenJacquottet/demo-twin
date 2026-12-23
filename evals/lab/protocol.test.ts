import { it, expect, describe } from "vitest";
import { summarize, compare, percentile, type Report } from "./protocol.js";

const report: Report = {
  version: 1,
  suite: "A",
  date: "",
  browser: "",
  engine: "playwright",
  runId: "a",
  settings: { engine: "playwright", repeat: 1, scenario: "all" },
  results: [
    {
      id: "walkthrough",
      trial: 1,
      ok: true,
      duration: 200,
      events: [
        { kind: "check", label: "one", ms: 45 },
        { kind: "receipt", label: "click", ms: 8, duration: 6 },
      ],
    },
    {
      id: "missing",
      trial: 1,
      ok: false,
      duration: 1500,
      events: [{ kind: "receipt", label: "missing", ms: 1000, duration: 900 }],
    },
  ],
};
describe("local report metrics", () => {
  it("keeps walkthrough latency distinct from deliberate timeouts", () => {
    expect(summarize(report.results)).toMatchObject({
      passed: 1,
      failed: 1,
      checks: 1,
      actions: 2,
      p95: 900,
      walkthroughP95: 6,
    });
    expect(percentile([], 0.95)).toBeNull();
  });
  it("compares trial identity rather than position", () => {
    const previous = {
      ...report,
      results: report.results
        .map((row) => ({ ...row, ok: !row.ok, duration: row.duration + 3 }))
        .reverse(),
    };
    expect(compare(report, previous).map((r) => [r.status, r.delta])).toEqual([
      ["fixed", -3],
      ["regression", -3],
    ]);
  });
  it("does not compare different suites or drivers", () => {
    expect(compare(report, { ...report, suite: "B" })).toEqual([]);
    expect(compare(report, { ...report, engine: "extension" })).toEqual([]);
  });
});
