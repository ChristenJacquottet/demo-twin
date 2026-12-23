import { loadDemoPack } from "../packages/analyzer/dist/index.js";
import { handleVerifyDemoPack } from "../packages/mcp/dist/index.js";

const [packDir, url, exportTimelinePath] = process.argv.slice(2);
if (!packDir || !url) throw Error("Usage: pnpm verify:pack <pack-directory> <test-url> [timeline.json]");
const pack = loadDemoPack(packDir);
const approved = pack.targetUrl ?? pack.script.targetUrl;
if (!approved || new URL(approved).origin !== new URL(url).origin)
  throw Error("Run demo:init with the same test origin before rehearsing.");
if (
  !pack.script.beats.length ||
  pack.script.beats.some((b) => !b.functionCalls.length || !b.checks?.length)
) {
  throw Error("Review all actionable beats and outcomes before running. See docs/rehearsal.md.");
}
console.log("Rehearsing " + pack.script.beats.length + " steps on " + url);
const result = await handleVerifyDemoPack({ packDir, url, exportTimelinePath, headless: true });
for (const beat of result.beats) {
  console.log(beat.evidence.toUpperCase(), beat.title, beat.durationMs + "ms", beat.error ?? "");
}
console.log(
  result.passedBeats + "/" + result.totalBeats + " verified",
  result.exportedTimelinePath ?? ""
);
if (!result.passed) process.exitCode = 1;
