// Browser regression check for the built landing page. Run `pnpm build:landing` first.
// Pass part of a scenario name to run only the matching ones.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import type { BrowserContextOptions, Page } from "playwright";
import { preview } from "vite";
import { launchChromium } from "../runner/dist/index.js";

const root = fileURLToPath(new URL(".", import.meta.url));
const shots = fileURLToPath(
  new URL("../../.demo-twin/landing/", import.meta.url),
);
const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };

interface Hit {
  label: string;
  at: number;
  scripted: boolean;
  onTarget: boolean;
}
interface Probe {
  hits: Hit[];
  runs: number[];
  forbidden: string[];
}

// Observes filter clicks as they happen and records any use of a voice or network API.
const probe = () => {
  const state: Probe = { hits: [], runs: [], forbidden: [] };
  Object.assign(window, { probe: state });
  document.addEventListener(
    "click",
    (e) => {
      const el = e.target as Element;
      const button = el.closest(".od-btn");
      if (el.closest(".score-line, .score-main"))
        state.runs.push(performance.now());
      const tip = document.querySelector(".od-cursor")?.getBoundingClientRect();
      if (!button || !tip) return;
      const box = button.getBoundingClientRect();
      state.hits.push({
        label: button.firstChild?.textContent ?? "",
        at: performance.now(),
        scripted: !e.isTrusted,
        onTarget:
          tip.x >= box.left &&
          tip.x <= box.right &&
          tip.y >= box.top &&
          tip.y <= box.bottom,
      });
    },
    true,
  );
  const blocked: [object | undefined, string][] = [
    [navigator.mediaDevices, "getUserMedia"],
    [navigator, "sendBeacon"],
    [window, "WebSocket"],
    [window, "EventSource"],
    [window, "RTCPeerConnection"],
    [window, "AudioContext"],
    [window, "SpeechRecognition"],
    [window, "webkitSpeechRecognition"],
    [window, "fetch"],
    [window, "XMLHttpRequest"],
  ];
  for (const [owner, name] of blocked)
    if (owner)
      Object.defineProperty(owner, name, {
        configurable: true,
        value: function () {
          state.forbidden.push(name);
          throw Error(name + " is not allowed on the landing page");
        },
      });
};

const read = (page: Page) =>
  page.evaluate(() => (window as unknown as { probe: Probe }).probe);
const tip = (page: Page) =>
  page.locator(".od-cursor").evaluate((el) => {
    const { x, y } = el.getBoundingClientRect();
    return { x, y };
  });
const info = (page: Page) => page.locator(".dt-info");
const script = (page: Page) => page.locator(".score");
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name });

async function waitPhase(page: Page, phase: string) {
  await page.locator(`.score[data-phase="${phase}"]`).waitFor();
}
async function rows(page: Page, count: number, status?: string) {
  const visible = page.locator(".od-table tbody tr:not([aria-hidden])");
  assert.equal(await visible.count(), count, "visible rows");
  if (status)
    assert.deepEqual(
      new Set(await visible.locator(".od-chip").allTextContents()),
      new Set([status]),
    );
}
async function verified(page: Page, label: string, count: number) {
  await info(page)
    .getByText(`Clicked “${label}” and verified ${count}`)
    .waitFor({ timeout: 8000 });
  await rows(page, count, label === "All" ? undefined : label);
  const hit = (await read(page)).hits.at(-1);
  assert.equal(hit?.label, label);
  assert.ok(hit?.scripted, "the cue clicks the control itself");
  assert.ok(hit?.onTarget, `cursor is on ${label} when it clicks`);
}
async function fits(page: Page) {
  const extra = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  assert.ok(extra <= 0, `page overflows sideways by ${extra}px`);
}
const shot = (page: Page, name: string, fullPage = false) =>
  page.screenshot({ path: `${shots}${name}.png`, fullPage });

type Scenario = [
  name: string,
  options: BrowserContextOptions,
  run: (page: Page) => Promise<void>,
];

const scenarios: Scenario[] = [
  [
    "plays the three cues in order",
    { viewport: desktop },
    async (page) => {
      await waitPhase(page, "listen");
      await rows(page, 5);
      await shot(page, "desktop-listening");
      await verified(page, "Late", 2);
      await shot(page, "desktop-late");
      for (const [cue, label, count] of [
        [/^Cue 2/, "Ready", 2],
        [/^Cue 3/, "All", 5],
      ] as const) {
        await button(page, cue).click();
        await verified(page, label, count);
        const { hits, runs } = await read(page);
        const took = hits.at(-1)!.at - runs.at(-1)!;
        assert.ok(took >= 3250 && took < 4300, `clicked after ${took}ms`);
      }
      await fits(page);
    },
  ],
  [
    "Hold freezes the cursor and resume finishes the cue",
    { viewport: desktop },
    async (page) => {
      await waitPhase(page, "move");
      await page.waitForTimeout(200);
      await button(page, "Hold").click();
      const held = await tip(page);
      await page.waitForTimeout(1500);
      assert.deepEqual(await tip(page), held, "cursor moved while on hold");
      await rows(page, 5);
      assert.equal((await read(page)).hits.length, 0);
      await shot(page, "desktop-hold");
      await button(page, "Resume").click();
      await verified(page, "Late", 2);
      assert.notDeepEqual(await tip(page), held);

      // Escape is a second way to hold, and a held cue does not keep listening.
      await button(page, "Replay cue").click();
      await page.keyboard.press("Escape");
      await info(page).getByText("On hold").waitFor();
      await page.waitForTimeout(2600);
      await waitPhase(page, "listen");
      await button(page, "Resume").click();
      await verified(page, "Late", 2);
    },
  ],
  [
    "manual control wins over a running cue",
    { viewport: desktop },
    async (page) => {
      await waitPhase(page, "move");
      await button(page, /^Ready/).click();
      await info(page).getByText("You have control").waitFor();
      await rows(page, 2, "Ready");
      await page.waitForTimeout(3000);
      await rows(page, 2, "Ready");
      const { hits } = await read(page);
      assert.deepEqual(
        hits.map((h) => [h.label, h.scripted]),
        [["Ready", false]],
      );
      await button(page, /^All/).focus();
      await page.keyboard.press("Enter");
      await rows(page, 5);
      await button(page, "Start over").click();
      await verified(page, "Late", 2);
    },
  ],
  [
    "a typed cue runs and unsupported text does not",
    { viewport: desktop },
    async (page) => {
      await waitPhase(page, "listen");
      await button(page, "Try your own cue").click();
      const dialog = page.getByRole("dialog");
      const input = page.getByLabel("Your cue");
      const go = dialog.getByRole("button", { name: "Run this cue" });
      assert.match((await info(page).textContent())!, /On hold/);
      for (const [text, hint] of [
        ["Delete the customer", "Include “late”"],
        ["Don’t show the late orders", "Twin ignores lines"],
      ]) {
        await input.fill(text);
        await dialog.getByText(hint).waitFor();
        assert.ok(await go.isDisabled());
        await input.press("Enter");
        assert.ok(await dialog.isVisible());
      }
      await shot(page, "desktop-unsupported-cue");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(
        await page.evaluate(() => document.activeElement?.textContent?.trim()),
        "Try your own cue",
      );
      await rows(page, 5);
      await button(page, "Try your own cue").click();
      await input.fill("Which orders are overdue?");
      await input.press("Enter");
      await dialog.waitFor({ state: "hidden" });
      await script(page).getByText("in your own words").waitFor();
      await verified(page, "Late", 2);
      assert.equal((await read(page)).hits.length, 1);
    },
  ],
  [
    "the cursor still hits its control after a resize",
    { viewport: desktop },
    async (page) => {
      await waitPhase(page, "move");
      await page.setViewportSize(phone);
      await verified(page, "Late", 2);
      await fits(page);
    },
  ],
  [
    "phone layout runs a cue by touch",
    { viewport: phone, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    async (page) => {
      await waitPhase(page, "listen");
      await fits(page);
      await shot(page, "phone-listening");
      await button(page, /^Cue 2/).tap();
      await verified(page, "Ready", 2);
      await shot(page, "phone-ready", true);
      await fits(page);
    },
  ],
  [
    "320px layout fits, including the cue editor",
    { viewport: { width: 320, height: 640 } },
    async (page) => {
      await verified(page, "Late", 2);
      await fits(page);
      await shot(page, "narrow", true);
      await button(page, "Try your own cue").click();
      const box = await page.getByRole("dialog").boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= 320);
    },
  ],
  [
    "reduced motion waits to be asked and never animates",
    { viewport: desktop, reducedMotion: "reduce" },
    async (page) => {
      await info(page).getByText("You have control").waitFor();
      await page.waitForTimeout(2600);
      await waitPhase(page, "idle");
      const moving = () =>
        page.evaluate(
          () =>
            document.getAnimations().filter((a) => a.playState === "running")
              .length,
        );
      await button(page, "Run this cue").click();
      for (const phase of ["listen", "move", "click"]) {
        await waitPhase(page, phase);
        assert.equal(await moving(), 0, `animation during ${phase}`);
      }
      await verified(page, "Late", 2);
      await shot(page, "reduced-motion");
    },
  ],
  [
    "footer actions and links work",
    { viewport: desktop },
    async (page) => {
      const footer = page.getByRole("contentinfo");
      await footer.scrollIntoViewIfNeeded();
      await shot(page, "desktop-footer");
      await footer.getByRole("button", { name: "Write a cue" }).click();
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await footer.getByRole("button", { name: "Replay the demo" }).click();
      await verified(page, "Late", 2);
      assert.ok(
        await page.locator(".od-app").evaluate((el) => {
          const box = el.getBoundingClientRect();
          return box.top >= 0 && box.top < innerHeight;
        }),
        "replay brings the rehearsal into view",
      );
      await footer.getByRole("link", { name: "Back to top" }).click();
      await page.waitForFunction(() => scrollY === 0);

      const readme = await readFile(root + "../../README.md", "utf8");
      const anchors = [...readme.matchAll(/^#+ (.+)$/gm)].map((m) =>
        m[1]
          .trim()
          .toLowerCase()
          .replace(/[^\w\s-]/g, "")
          .replace(/\s/g, "-"),
      );
      const links = await footer
        .locator('a[target="_blank"]')
        .evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href));
      assert.equal(links.length, 4);
      for (const link of links) {
        const url = new URL(link);
        assert.equal(
          url.origin + url.pathname,
          "https://github.com/ChristenJacquottet/demo-twin",
        );
        if (url.hash) assert.ok(anchors.includes(url.hash.slice(1)), link);
      }
    },
  ],
];

await mkdir(shots, { recursive: true });
// Serve from a subpath to prove that the build does not depend on a domain root.
const server = await preview({
  root,
  configFile: false,
  base: "/demo-twin/",
  logLevel: "error",
  preview: { host: "127.0.0.1", port: 4781 },
});
const url = server.resolvedUrls!.local[0];
const browser = await launchChromium({ headless: true });

async function run([name, options, body]: Scenario) {
  const context = await browser.newContext(options);
  const problems: string[] = [];
  try {
    // tsx wraps functions in a helper that does not exist inside the page.
    await context.addInitScript("globalThis.__name = (fn) => fn");
    await context.addInitScript(probe);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type())) problems.push(m.text());
    });
    page.on("request", (r) => {
      if (!r.url().startsWith(url) && !r.url().startsWith("data:"))
        problems.push("external request " + r.url());
    });
    page.on("response", (r) => {
      if (r.status() >= 400) problems.push(r.status() + " " + r.url());
    });
    await page.goto(url);
    await body(page);
    problems.push(...(await read(page)).forbidden);
    assert.deepEqual(problems, []);
    console.log("PASS  " + name);
    return true;
  } catch (error) {
    console.error("FAIL  " + name, error, problems);
    return false;
  } finally {
    await context.close();
  }
}

try {
  // Each scenario has its own context, so they can share one browser.
  // Leave half the cores idle so that the timing checks stay honest.
  const only = process.argv[2] ?? "";
  const chosen = scenarios.filter(([name]) => name.includes(only));
  assert.ok(chosen.length, `no scenario matches "${only}"`);
  const workers = Math.max(1, Math.min(6, availableParallelism() >> 1));
  const queue = [...chosen];
  const results: boolean[] = [];
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (let next = queue.shift(); next; next = queue.shift())
        results.push(await run(next));
    }),
  );
  const passed = results.filter(Boolean).length;
  console.log(`Landing page ${passed}/${chosen.length}`);
  if (passed < chosen.length) process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
