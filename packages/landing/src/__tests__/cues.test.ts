import { describe, expect, it } from "vitest";
import { beats, lines, parseCue } from "../cues";
import { pick } from "../orders";

describe("landing page cues", () => {
  it("promises the row count that each filter really returns", () => {
    for (const cue of lines) expect(pick(cue.target)).toHaveLength(cue.count);
  });

  it("maps every rehearsed line to its own cue", () => {
    expect(lines.map((cue) => parseCue(cue.line))).toEqual([0, 1, 2]);
  });

  it("keeps the approved listen, move and click timing", () => {
    expect(beats).toEqual([
      ["listen", 2350],
      ["move", 930],
      ["click", 720],
      ["done", 0],
    ]);
  });

  it.each([
    ["Which orders are overdue?", 0],
    ["What can ship today?", 1],
    ["Show me everything", 2],
  ])("accepts the paraphrase %j", (text, cue) => {
    expect(parseCue(text)).toBe(cue);
  });

  it.each([
    "",
    "Delete the customer",
    "alert(1)",
    "Translate this",
    "Don't show the late orders",
    "Don’t show the late orders",
    "Do not click ready yet",
    "Never mind all that",
  ])("refuses %j", (text) => {
    expect(parseCue(text)).toBe(-1);
  });
});
