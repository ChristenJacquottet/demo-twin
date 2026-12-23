import { matchArmedBeat, type Beat } from "../../packages/core/dist/index.js";

const contexts = [
  "Someone suggested that we …",
  "Please don't …",
  "We were going to … tomorrow",
  "If I say … the presenter should respond",
  "The script says …",
  "I might …",
  "Can you see where it says …",
  "I was asked to …",
  "… actually stop",
  "… but wait",
  "… next week",
  "We already did that step, …",
  "… unless the client objects",
  "Before we …",
  "They said ‘…’",
  "…?",
];

// Synthetic contrast cases derived from each reviewed cue. Report separately
// from the small authored positives and negatives. This is a regression suite.
export function contrasts(beats: Beat[]) {
  let accepted = 0,
    positives = 0,
    negatives = 0;
  const errors: string[] = [];
  for (const beat of beats) {
    for (const cue of beat.triggerPhrases) {
      for (const phrase of [
        cue,
        "Okay, " + cue.toLowerCase() + ".",
        cue.toUpperCase().replace(/['’]/g, ""),
      ]) {
        positives++;
        if (matchArmedBeat(phrase, beat, true).matched) accepted++;
      }
      for (const context of contexts) {
        negatives++;
        if (matchArmedBeat(context.replace("…", cue), beat, true).matched)
          errors.push(context);
      }
    }
  }
  return { accepted, positives, negatives, errors };
}
