import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type BrowserContext } from "playwright";
import { launchChromium } from "../../packages/runner/dist/index.js";
import type { Engine } from "./protocol.js";

export function extensionChrome(): string | undefined {
  if (existsSync(chromium.executablePath())) return chromium.executablePath();
  const cache =
    process.env.PLAYWRIGHT_BROWSERS_PATH ??
    (process.platform === "win32"
      ? join(process.env.LOCALAPPDATA ?? homedir(), "ms-playwright")
      : join(
          homedir(),
          process.platform === "darwin" ? "Library/Caches" : ".cache",
          "ms-playwright",
        ));
  if (!existsSync(cache)) return;
  const binaries = [
    "chrome-win64/chrome.exe",
    "chrome-win/chrome.exe",
    "chrome-linux64/chrome",
    "chrome-linux/chrome",
    ...["arm64", "x64"].flatMap((arch) =>
      ["Chromium", "Google Chrome for Testing"].map(
        (name) =>
          "chrome-mac-" + arch + "/" + name + ".app/Contents/MacOS/" + name,
      ),
    ),
  ];
  return readdirSync(cache)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .flatMap((d) => binaries.map((path) => join(cache, d, path)))
    .find((path) => existsSync(path));
}

export async function launchLab(engine: Engine) {
  const viewport = { width: 1232, height: 790 };
  if (engine === "playwright") {
    const browser = await launchChromium({ headless: true });
    try {
      const context = await browser.newContext({
        viewport,
        deviceScaleFactor: 0.7,
      });
      return {
        context,
        close: () => browser.close(),
        version: browser.version(),
      };
    } catch (err) {
      await browser.close();
      throw err;
    }
  }
  const ext = resolve("packages/extension/dist");
  const executablePath = extensionChrome();
  if (!executablePath)
    throw Error(
      "Install a full Chromium build with pnpm exec playwright install chromium",
    );
  const context = await chromium.launchPersistentContext("", {
    executablePath,
    headless: true,
    viewport,
    deviceScaleFactor: 0.7,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext],
  });
  return {
    context,
    close: () => context.close(),
    version: context.browser()?.version() ?? "Chromium",
  };
}

// Use the same binding as the popup, scoped to this temporary browser session.
export async function attachFixture(
  context: BrowserContext,
  wsUrl: string,
  origin: string,
) {
  const sw =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker", { timeout: 8000 }));
  await sw.evaluate(
    async ({ url, origin }) => {
      const [tab] = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      if (!tab?.id || !tab.url || new URL(tab.url).origin !== origin)
        throw Error("Fixture tab is not active");
      await chrome.storage.local.set({ hubUrl: url });
      await chrome.storage.session.set({
        attachedTabId: tab.id,
        attachedOrigin: origin,
      });
    },
    { url: wsUrl + "?role=driver&kind=extension", origin },
  );
}
