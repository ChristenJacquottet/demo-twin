import {
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import type { Report } from "./protocol.js";

const folder = ".demo-twin/lab";
async function files() {
  await mkdir(folder, { recursive: true });
  return (await readdir(folder))
    .filter((f) => /^run-\d{13}-[a-f0-9-]{36}\.json$/.test(f))
    .sort()
    .reverse();
}
export async function history() {
  const reports: Report[] = [];
  for (const file of (await files()).slice(0, 20)) {
    try {
      const data = JSON.parse(await readFile(join(folder, file), "utf8"));
      if (data.version === 1 && Array.isArray(data.results)) reports.push(data);
    } catch {
      /* Interrupted or removed report. */
    }
  }
  return reports;
}
export async function save(report: Report) {
  const old = await files();
  const path = join(
    folder,
    "run-" + Date.parse(report.date) + "-" + report.runId + ".json",
  );
  await writeFile(path + ".tmp", JSON.stringify(report, null, 2) + "\n");
  await rename(path + ".tmp", path);
  for (const f of old.slice(19)) await unlink(join(folder, f)).catch(() => {});
  return path;
}
