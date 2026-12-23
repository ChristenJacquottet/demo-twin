import { readFileSync } from "node:fs";
import {
  loadDemoPack,
  analyzeRepo,
} from "../../packages/analyzer/dist/index.js";
import { replay } from "./replay.js";
const [file = "evals/transcripts/decision-examples.jsonl", packPath] =
  process.argv.slice(2);
const pack = packPath
  ? loadDemoPack(packPath)
  : await analyzeRepo({ repoPath: "fixtures/sample-app", offline: true });
const lines = readFileSync(file, "utf8")
  .replace(/^\uFEFF/, "")
  .trimEnd()
  .split(/\r?\n/);
const rows = lines.map((line, i) => {
  let input: unknown;
  try {
    input = JSON.parse(line);
  } catch {
    throw Error("Malformed JSON on row " + (i + 1));
  }
  return replay(pack, input, i + 1);
});
const failures = rows.filter((r) => !r.ok);
const action = (kind: string) => kind === "advance" || kind === "action";
const positives = rows.filter((r) => action(r.expected));
const unexpected = rows.filter((r) => !action(r.expected) && action(r.actual));
console.log(
  JSON.stringify(
    {
      examples: rows.length,
      correct: rows.length - failures.length,
      expectedDispatches: positives.length,
      correctDispatches: positives.filter((r) => r.ok).length,
      unexpectedDispatches: unexpected.length,
      missedDispatches: positives.filter((r) => !action(r.actual)).length,
      failures,
    },
    null,
    2,
  ),
);
if (failures.length) process.exitCode = 1;
