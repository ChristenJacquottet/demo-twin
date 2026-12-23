import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DemoScriptSchema, OutcomeSchema, type DemoScript } from "@demo-twin/core";

const ReviewSchema = z
  .object({
    version: z.literal(1),
    beats: z
      .array(
        z
          .object({
            calls: z.array(z.string()),
            cues: z.array(z.string().trim().min(6)).min(1),
            checks: z.array(OutcomeSchema).min(1),
            mode: z.enum(["auto", "manual", "commandOnly"]).default("auto"),
          })
          .strict()
      )
      .min(1),
  })
  .strict();

// The review is versioned beside the app. Never silently reassign a checked
// cue to a different action after a Markdown edit or scanner change.
export function applyReview(root: string, script: DemoScript): DemoScript {
  const path = join(root, "demo-twin.review.json");
  if (!existsSync(path)) return script;
  const review = ReviewSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  if (review.beats.length !== script.beats.length)
    throw Error("Review out of date: check the number of beats in " + path);
  return DemoScriptSchema.parse({
    ...script,
    beats: script.beats.map((beat, index) => {
      const row = review.beats[index];
      const actual = beat.functionCalls.map((c) => c.functionId);
      if (JSON.stringify(row.calls) !== JSON.stringify(actual)) {
        throw Error(
          "Review out of date at beat " +
            (index + 1) +
            ". Found " +
            actual.join(", ") +
            " in the script. Recheck " +
            path
        );
      }
      return { ...beat, triggerPhrases: row.cues, triggerMode: row.mode, checks: row.checks };
    }),
  });
}
