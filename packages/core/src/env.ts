import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Lightweight zero-dependency .env / .env.local loader.
 * Does not overwrite variables already set in process.env.
 */
export function loadLocalEnv(startDir: string = process.cwd()): void {
  const candidates = [
    resolve(startDir, ".env.local"),
    resolve(startDir, ".env"),
    resolve(startDir, "..", ".env.local"),
    resolve(startDir, "..", "..", ".env.local"),
  ];

  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue;
    const raw = readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      // A repository being scanned cannot opt the user into spending.
      if (key.toUpperCase() === "DEMO_TWIN_API_BUDGET_USD") continue;
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}
