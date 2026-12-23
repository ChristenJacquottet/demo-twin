import { run, parseSettings } from "./run.js";
import { summarize } from "./protocol.js";
const [engine = "playwright", scenario = "all", count = "1"] =
  process.argv.slice(2);
const stop = new AbortController();
process.once("SIGINT", () => stop.abort());
const { report, path } = await run(
  parseSettings({ engine, scenario, repeat: Number(count) }),
  (update) => {
    if (update.type !== "result") return;
    const { id, ok, trial, duration, events } = update.result;
    console.log(ok ? "PASS" : "FAIL", id, "#" + trial, duration + "ms");
    if (!ok)
      for (const e of events)
        console.log("    " + e.ms + "ms", e.kind, e.label);
  },
  stop.signal,
);
const stats = summarize(report.results);
console.log(engine, report.browser, stats, path);
if (stats.failed) process.exitCode = 1;
