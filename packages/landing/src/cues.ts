import type { Filter } from "./orders";

export interface CueLine {
  line: string;
  target: Filter;
  button: string;
  count: number;
}

export const lines: readonly CueLine[] = [
  { line: "Show the late orders.", target: "late", button: "Late", count: 2 },
  { line: "Which ones are ready?", target: "ready", button: "Ready", count: 2 },
  { line: "Back to all orders.", target: "all", button: "All", count: 5 },
];

export type Phase = "idle" | "listen" | "move" | "click" | "done";

/** The listening animation in score.css is timed against this beat. */
export const LISTEN = 2350;

export const beats: readonly (readonly [Phase, number])[] = [
  ["listen", LISTEN],
  ["move", 930],
  ["click", 720],
  ["done", 0],
];

const NEGATED =
  /\b(?:not|never|without|except|skip|cannot|\w+n['’]t|dont|wont)\b/i;

export const isNegated = (text: string) => NEGATED.test(text);

/**
 * Map a typed line to one of the three rehearsed cues, or -1. Text only ever
 * selects a known filter, and a negated line selects nothing.
 */
export function parseCue(text: string): number {
  if (isNegated(text)) return -1;
  if (/\b(late|behind|overdue|delayed|missed)\b/i.test(text)) return 0;
  if (/\b(ready|dispatch|prepared|ship)\b/i.test(text)) return 1;
  if (/\b(all|everything|reset|clear|back|every)\b/i.test(text)) return 2;
  return -1;
}
