import { observeOutcome } from "@demo-twin/core/outcome";
import { randomUUID } from "node:crypto";
import {
  chromium,
  type Browser,
  type Frame,
  type LaunchOptions,
  type Locator,
  type Page,
} from "playwright";
import type { ActionReceipt, ActionStep, LocatorStrategy, PageObservation } from "@demo-twin/core";

/**
 * Launches Chromium via Playwright, falling back to installed system Chrome/Edge
 * channels if Playwright's bundled browser revision has not been downloaded yet.
 */
export async function launchChromium(options: LaunchOptions = {}): Promise<Browser> {
  try {
    return await chromium.launch(options);
  } catch (primaryError) {
    const msg = primaryError instanceof Error ? primaryError.message : String(primaryError);
    const missingExecutable =
      !options.channel && !options.executablePath && msg.includes("Executable doesn't exist");
    if (!missingExecutable) {
      throw primaryError;
    }

    for (const channel of ["chrome", "msedge"] as const) {
      try {
        return await chromium.launch({ ...options, channel });
      } catch {
        // Try next installed Chromium channel
      }
    }
    throw primaryError;
  }
}

export interface ExecuteStepsOptions {
  occurrenceId?: string;
  functionId?: string;
  beatId?: string;
  /** Maximum time to wait for each target locator / step action (default: 5000ms). */
  stepTimeoutMs?: number;
  /** Optional AbortSignal to cancel execution promptly. */
  signal?: AbortSignal;
  /** Optional synchronous predicate checked before/during steps for generation cancellation. */
  isCancelled?: () => boolean;
}

export interface ResolvedTarget {
  locator: Locator;
  frame: Frame;
  strategy: LocatorStrategy;
  described: string;
}

class ManualInputError extends Error {}

class ExecutionCancelledError extends Error {
  constructor(message = "Execution cancelled") {
    super(message);
    this.name = "ExecutionCancelledError";
  }
}

function escapeCssAttr(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function describeLocatorStrategy(strategy: LocatorStrategy): string {
  switch (strategy.kind) {
    case "dataUi":
      return strategy.within
        ? `dataUi:${strategy.within} > ${strategy.value}`
        : `dataUi:${strategy.value}`;
    case "testId":
      return `testId:${strategy.value}`;
    case "role":
      return strategy.name ? `role:${strategy.role}[name="${strategy.name}"]` : `role:${strategy.role}`;
    case "label":
      return `label:${strategy.text}`;
    case "placeholder":
      return `placeholder:${strategy.text}`;
    case "text":
      return `text:${strategy.text}`;
    case "css":
      return `css:${strategy.selector}`;
  }
}

function buildFrameLocator(frame: Frame, strategy: LocatorStrategy): Locator {
  switch (strategy.kind) {
    case "dataUi": {
      const selector = strategy.within
        ? `[data-ui="${escapeCssAttr(strategy.within)}"] [data-ui="${escapeCssAttr(strategy.value)}"]`
        : `[data-ui="${escapeCssAttr(strategy.value)}"]`;
      return frame.locator(selector);
    }
    case "testId":
      return frame.locator(`[data-testid="${escapeCssAttr(strategy.value)}"]`);
    case "role": {
      const opts: { name?: string; exact?: boolean } = {};
      if (strategy.name !== undefined) opts.name = strategy.name;
      if (strategy.exact !== undefined) opts.exact = strategy.exact;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return frame.getByRole(strategy.role as any, opts);
    }
    case "label":
      return frame.getByLabel(strategy.text);
    case "placeholder":
      return frame.getByPlaceholder(strategy.text);
    case "text":
      return strategy.exact !== undefined
        ? frame.getByText(strategy.text, { exact: strategy.exact })
        : frame.getByText(strategy.text);
    case "css":
      return frame.locator(strategy.selector);
  }
}

function getOrderedFrames(page: Page): Frame[] {
  const main = page.mainFrame();
  const others = page.frames().filter((f) => f !== main && !f.isDetached());
  return main.isDetached() ? others : [main, ...others];
}

function checkCancelled(options: ExecuteStepsOptions): void {
  if (options.signal?.aborted) {
    const reason = options.signal.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === "string"
          ? reason
          : "Execution cancelled";
    throw new ExecutionCancelledError(msg);
  }
  if (options.isCancelled?.()) {
    throw new ExecutionCancelledError("Execution cancelled by newer generation");
  }
}

async function sleepCancelable(ms: number, options: ExecuteStepsOptions): Promise<void> {
  if (ms <= 0) {
    checkCancelled(options);
    return;
  }
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    checkCancelled(options);
    const slice = Math.min(50, deadline - Date.now());
    if (slice > 0) {
      await new Promise((resolve) => setTimeout(resolve, slice));
    }
  }
  checkCancelled(options);
}

/**
 * Resolve one visible element in the top document, or fail on ambiguity.
 */
export async function resolveTargetLocator(
  page: Page,
  strategies: LocatorStrategy[],
  timeoutMs = 5000,
  options: ExecuteStepsOptions = {}
): Promise<ResolvedTarget> {
  if (!strategies || strategies.length === 0) {
    throw new Error("Step requires at least one target locator strategy");
  }

  const deadline = Date.now() + Math.max(250, timeoutMs);

  while (true) {
    checkCancelled(options);
    // Executions are scoped to the bound document. Never fan an action
    // into child frames. A missing/ambiguous target requires a rebind.
    const frame = page.mainFrame();
    for (const strategy of strategies) {
      const base = buildFrameLocator(frame, strategy);
      const count = await base.count();
      if (!count) continue;
      const visible = base.filter({ visible: true });
      const matches = await visible.count();
      if (matches > 1) throw new Error("Ambiguous target: " + describeLocatorStrategy(strategy));
      if (matches === 1)
        return { locator: visible, frame, strategy, described: describeLocatorStrategy(strategy) };
    }

    if (Date.now() >= deadline) {
      const attempted = strategies.map(describeLocatorStrategy).join(", ");
      throw new Error(`Could not locate visible target within ${timeoutMs}ms. Tried: [${attempted}]`);
    }

    await sleepCancelable(100, options);
  }
}

async function isEditableFormControl(locator: Locator): Promise<boolean> {
  return await locator
    .evaluate(
      (el) =>
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
    )
    .catch(() => false);
}

async function readElementValue(locator: Locator): Promise<string> {
  const isControl = await isEditableFormControl(locator);
  if (isControl) {
    return await locator.inputValue();
  }
  return await locator.evaluate((el) => (el.textContent ?? "").trim());
}

function resolveNavigateUrl(rawUrl: string, currentUrl: string): string {
  const trimmed = rawUrl.trim();
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) {
    return trimmed;
  }
  if (currentUrl && currentUrl !== "about:blank") {
    try {
      return new URL(trimmed, currentUrl).toString();
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

/**
 * Injects a clean Demo Twin spotlight overlay ring + optional label badge on the page
 * positioned around the target bounding box, auto-clearing after durationMs.
 */
async function injectSpotlightOverlay(
  page: Page,
  box: { x: number; y: number; width: number; height: number },
  label: string | undefined,
  durationMs: number
): Promise<void> {
  await page.evaluate(
    ({ rect, badgeLabel, autoClearMs }) => {
      const win = window as unknown as {
        __demoTwinSpotlightTimer?: number;
      };

      if (win.__demoTwinSpotlightTimer !== undefined) {
        window.clearTimeout(win.__demoTwinSpotlightTimer);
        win.__demoTwinSpotlightTimer = undefined;
      }

      document.querySelectorAll("[data-demo-twin-spotlight]").forEach((node) => node.remove());

      const pad = 6;
      const left = Math.max(0, rect.x - pad);
      const top = Math.max(0, rect.y - pad);
      const width = rect.width + pad * 2;
      const height = rect.height + pad * 2;

      const overlay = document.createElement("div");
      overlay.setAttribute("data-demo-twin-spotlight", "active");
      overlay.id = "demo-twin-spotlight-overlay";
      Object.assign(overlay.style, {
        position: "fixed",
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
        border: "3px solid #6366f1",
        borderRadius: "10px",
        boxShadow: "0 0 0 4px rgba(99, 102, 241, 0.25), 0 0 24px rgba(99, 102, 241, 0.45)",
        pointerEvents: "none",
        zIndex: "2147483646",
        boxSizing: "border-box",
        transition: "all 180ms ease-out",
      });

      if (badgeLabel && badgeLabel.trim().length > 0) {
        const badge = document.createElement("div");
        badge.setAttribute("data-demo-twin-spotlight-label", "true");
        badge.textContent = badgeLabel.trim();
        const placeBelow = top < 40;
        Object.assign(badge.style, {
          position: "absolute",
          left: "0px",
          top: placeBelow ? `${height + 8}px` : "-32px",
          background: "#1e1b4b",
          color: "#ffffff",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
          fontSize: "12px",
          fontWeight: "600",
          lineHeight: "1.2",
          padding: "4px 10px",
          borderRadius: "9999px",
          whiteSpace: "nowrap",
          boxShadow: "0 4px 14px rgba(15, 23, 42, 0.35)",
          pointerEvents: "none",
        });
        overlay.appendChild(badge);
      }

      document.body.appendChild(overlay);

      if (autoClearMs > 0) {
        win.__demoTwinSpotlightTimer = window.setTimeout(() => {
          overlay.remove();
          win.__demoTwinSpotlightTimer = undefined;
        }, autoClearMs);
      }
    },
    { rect: box, badgeLabel: label, autoClearMs: durationMs }
  );
}

/** Clears any active Demo Twin spotlight overlay from the page (and child frames). */
export async function clearSpotlightOnPage(page: Page): Promise<void> {
  if (page.isClosed()) return;
  for (const frame of getOrderedFrames(page)) {
    if (frame.isDetached()) continue;
    await frame
      .evaluate(() => {
        const win = window as unknown as {
          __demoTwinSpotlightTimer?: number;
        };
        if (win.__demoTwinSpotlightTimer !== undefined) {
          window.clearTimeout(win.__demoTwinSpotlightTimer);
          win.__demoTwinSpotlightTimer = undefined;
        }
        document.querySelectorAll("[data-demo-twin-spotlight]").forEach((node) => node.remove());
      })
      .catch(() => {
        // Ignore frame evaluation errors during unload/detachment.
      });
  }
}

/** Alias for clearSpotlightOnPage. */
export const clearSpotlight = clearSpotlightOnPage;

/** Observes visible inputs, buttons, headings, URL, and title across the page and child frames. */
export async function observePlaywrightPage(page: Page): Promise<PageObservation> {
  const url = page.url();
  const title = await page.title().catch(() => "");
  const visibleInputs: PageObservation["visibleInputs"] = [];
  const visibleButtons: PageObservation["visibleButtons"] = [];
  const headingSet = new Set<string>();

  for (const frame of getOrderedFrames(page)) {
    if (frame.isDetached()) continue;
    const frameData = await frame
      .evaluate(() => {
        const isVisible = (el: Element): boolean => {
          if (!el.isConnected) return false;
          const style = window.getComputedStyle(el);
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            parseFloat(style.opacity || "1") === 0
          ) {
            return false;
          }
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const clean = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();

        const getInputLabel = (el: Element): string => {
          const ariaLabel = clean(el.getAttribute("aria-label"));
          if (ariaLabel) return ariaLabel;

          const ariaLabelledBy = el.getAttribute("aria-labelledby");
          if (ariaLabelledBy) {
            const labelledText = ariaLabelledBy
              .split(/\s+/)
              .map((id) => clean(document.getElementById(id)?.textContent))
              .filter(Boolean)
              .join(" ");
            if (labelledText) return labelledText;
          }

          if (el.id) {
            const forLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
            const labelText = clean(forLabel?.textContent);
            if (labelText) return labelText;
          }

          const parentLabel = el.closest("label");
          if (parentLabel) {
            const labelText = clean(parentLabel.textContent);
            if (labelText) return labelText;
          }

          return (
            clean(el.getAttribute("placeholder")) ||
            clean(el.getAttribute("name")) ||
            clean(el.getAttribute("data-ui")) ||
            el.tagName.toLowerCase()
          );
        };

        const inputs: Array<{
          label: string;
          value: string;
          dataUi?: string;
          placeholder?: string;
        }> = [];
        const inputNodes = document.querySelectorAll(
          'input:not([type="hidden"]), textarea, select, [contenteditable="true"]'
        );
        for (const el of Array.from(inputNodes)) {
          if (inputs.length >= 50) break;
          if (!isVisible(el)) continue;

          let value = "";
          if (el instanceof HTMLInputElement) {
            if (el.type === "checkbox" || el.type === "radio") {
              value = String(el.checked);
            } else if (el.type === "password") {
              value = el.value ? "••••••••" : "";
            } else {
              value = el.value;
            }
          } else if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
            value = el.value;
          } else {
            value = clean(el.textContent);
          }

          const dataUi = el.getAttribute("data-ui") ?? undefined;
          const placeholder = el.getAttribute("placeholder") ?? undefined;
          inputs.push({
            label: getInputLabel(el).slice(0, 120),
            value: value.slice(0, 200),
            ...(dataUi ? { dataUi } : {}),
            ...(placeholder ? { placeholder } : {}),
          });
        }

        const buttons: Array<{ text: string; dataUi?: string }> = [];
        const buttonNodes = document.querySelectorAll(
          'button, [role="button"], input[type="submit"], input[type="button"], a[data-ui]'
        );
        for (const el of Array.from(buttonNodes)) {
          if (buttons.length >= 60) break;
          if (!isVisible(el)) continue;

          const text =
            clean(el.textContent) ||
            (el instanceof HTMLInputElement ? clean(el.value) : "") ||
            clean(el.getAttribute("aria-label"));
          const dataUi = el.getAttribute("data-ui") ?? undefined;
          if (!text && !dataUi) continue;

          buttons.push({
            text: text.slice(0, 120),
            ...(dataUi ? { dataUi } : {}),
          });
        }

        const headings: string[] = [];
        const headingNodes = document.querySelectorAll('h1, h2, h3, [role="heading"]');
        for (const el of Array.from(headingNodes)) {
          if (headings.length >= 30) break;
          if (!isVisible(el)) continue;
          const text = clean(el.textContent);
          if (text) headings.push(text.slice(0, 160));
        }

        return { inputs, buttons, headings };
      })
      .catch(() => null);

    if (!frameData) continue;
    for (const inp of frameData.inputs) {
      if (visibleInputs.length < 50) visibleInputs.push(inp);
    }
    for (const btn of frameData.buttons) {
      if (visibleButtons.length < 60) visibleButtons.push(btn);
    }
    for (const h of frameData.headings) {
      if (headingSet.size < 30) headingSet.add(h);
    }
  }

  return {
    url,
    title,
    visibleInputs,
    visibleButtons,
    headings: Array.from(headingSet),
    timestamp: new Date().toISOString(),
  };
}

interface StepExecutionResult {
  matchedLocator?: string;
  readbackValue?: string;
}

async function executeSingleStep(
  page: Page,
  step: ActionStep,
  timeoutMs: number,
  options: ExecuteStepsOptions
): Promise<StepExecutionResult> {
  checkCancelled(options);

  switch (step.op) {
    case "assert": {
      const check = step.check;
      if (!check) throw new Error("Missing outcome");
      const deadline = Date.now() + (check.timeoutMs ?? timeoutMs);
      do {
        checkCancelled(options);
        if (await page.evaluate(observeOutcome, check)) return {};
        await sleepCancelable(40, options);
      } while (Date.now() < deadline);
      throw new Error("Outcome not observed: " + check.dataUi);
    }
    case "fill": {
      const { locator, described } = await resolveTargetLocator(
        page,
        step.target ?? [],
        timeoutMs,
        options
      );
      const target = await locator.elementHandle({ timeout: timeoutMs });
      if (!target || !(await locator.isEditable())) throw new Error("Field is not editable");
      const before = await readElementValue(locator);
      if (before.length && !step.replace) throw new Error("Existing draft preserved");
      if (
        await target.evaluate(
          (el) => el instanceof HTMLInputElement && ["password", "file", "hidden"].includes(el.type)
        )
      ) {
        throw new Error("Protected input");
      }
      checkCancelled(options);
      await target.focus();
      const desired = step.value ?? "";
      // Pin a single DOM node. Compare focus and draft in the same browser
      // task as the write. Never repair a mismatch by overwriting a user edit.
      let prior = before;
      let typed = "";
      for (const ch of desired ? Array.from(desired) : [""]) {
        checkCancelled(options);
        typed += ch;
        const applied = await target.evaluate(
          (el, { prior, typed, ch }) => {
            if (!el.isConnected || document.activeElement !== el || !(el instanceof HTMLElement))
              return false;
            if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
              if (el.value !== prior || el.disabled || el.readOnly) return false;
              const proto =
                el instanceof HTMLInputElement
                  ? HTMLInputElement.prototype
                  : HTMLTextAreaElement.prototype;
              Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, typed);
            } else if (el.isContentEditable && el.textContent === prior) el.textContent = typed;
            else return false;
            el.dispatchEvent(
              new InputEvent("input", { bubbles: true, inputType: "insertText", data: ch })
            );
            return true;
          },
          { prior, typed, ch }
        );
        if (!applied) throw new ManualInputError("Presenter changed focus or draft");
        prior = typed;
        await sleepCancelable(step.typingDelayMs ?? 18, options);
      }
      if ((await readElementValue(locator)) !== desired)
        throw new ManualInputError("Draft changed during fill");
      return { matchedLocator: described, readbackValue: desired };
    }

    case "click": {
      const target = await resolveTargetLocator(page, step.target ?? [], timeoutMs, options);
      const { locator, described } = target;
      await locator.scrollIntoViewIfNeeded({ timeout: timeoutMs }).catch(() => {});
      const labelText = await locator
        .evaluate((el) =>
          (
            el.textContent ||
            el.getAttribute("aria-label") ||
            (el instanceof HTMLInputElement ? el.value : "") ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim()
        )
        .catch(() => "");

      checkCancelled(options);
      await locator.click({ timeout: timeoutMs });
      return {
        matchedLocator: described,
        ...(labelText ? { readbackValue: labelText } : {}),
      };
    }

    case "select": {
      const target = await resolveTargetLocator(page, step.target ?? [], timeoutMs, options);
      const { locator, described } = target;
      const optionQuery = step.value ?? step.label ?? "";
      if (!optionQuery) {
        throw new Error(`Select step on ${described} requires value or label`);
      }

      await locator.scrollIntoViewIfNeeded({ timeout: timeoutMs }).catch(() => {});
      checkCancelled(options);

      const selectMatch = await locator
        .evaluate((el, query) => {
          if (!(el instanceof HTMLSelectElement)) {
            return { isNativeSelect: false as const };
          }
          const optionsList = Array.from(el.options);
          const qLower = query.trim().toLowerCase();

          const byValue = optionsList.find((o) => o.value === query);
          if (byValue) {
            return {
              isNativeSelect: true as const,
              index: byValue.index,
              value: byValue.value,
              label: byValue.label,
            };
          }
          const byLabel = optionsList.find(
            (o) => o.label.trim() === query.trim() || (o.textContent ?? "").trim() === query.trim()
          );
          if (byLabel) {
            return {
              isNativeSelect: true as const,
              index: byLabel.index,
              value: byLabel.value,
              label: byLabel.label,
            };
          }
          const byInsensitive = optionsList.find(
            (o) =>
              o.value.trim().toLowerCase() === qLower ||
              o.label.trim().toLowerCase() === qLower ||
              (o.textContent ?? "").trim().toLowerCase() === qLower
          );
          if (byInsensitive) {
            return {
              isNativeSelect: true as const,
              index: byInsensitive.index,
              value: byInsensitive.value,
              label: byInsensitive.label,
            };
          }
          return {
            isNativeSelect: true as const,
            available: optionsList.map((o) => `${o.value} (${o.label})`),
          };
        }, optionQuery)
        .catch(() => ({ isNativeSelect: false as const }));

      if (selectMatch.isNativeSelect) {
        if ("index" in selectMatch && selectMatch.index !== undefined) {
          await locator.selectOption({ index: selectMatch.index }, { timeout: timeoutMs });
          const selectedValue = await locator.inputValue();
          return {
            matchedLocator: described,
            readbackValue: selectedValue,
          };
        }
        throw new Error(
          `Option "${optionQuery}" not found in <select> (${described}). Available: ${
            "available" in selectMatch && selectMatch.available
              ? selectMatch.available.join(", ")
              : "none"
          }`
        );
      }

      // Custom ARIA combobox/dropdown fallback
      await locator.click({ timeout: timeoutMs });
      const optTarget = await resolveTargetLocator(
        page,
        [
          { kind: "role", role: "option", name: optionQuery },
          { kind: "text", text: optionQuery, exact: true },
          { kind: "text", text: optionQuery },
        ],
        Math.min(timeoutMs, 3000),
        options
      );
      await optTarget.locator.click({ timeout: timeoutMs });
      return {
        matchedLocator: described,
        readbackValue: optionQuery,
      };
    }

    case "pressKey": {
      const key = step.key ?? step.value;
      if (!key) {
        throw new Error("pressKey step requires a key");
      }
      if (step.target && step.target.length > 0) {
        const target = await resolveTargetLocator(page, step.target, timeoutMs, options);
        await target.locator.scrollIntoViewIfNeeded({ timeout: timeoutMs }).catch(() => {});
        await target.locator.focus({ timeout: timeoutMs });
        checkCancelled(options);
        await target.locator.press(key, { timeout: timeoutMs });
        return { matchedLocator: target.described, readbackValue: key };
      }
      checkCancelled(options);
      await page.keyboard.press(key);
      return { readbackValue: key };
    }

    case "scroll": {
      if (step.target && step.target.length > 0) {
        const target = await resolveTargetLocator(page, step.target, timeoutMs, options);
        await target.locator.scrollIntoViewIfNeeded({ timeout: timeoutMs }).catch(() => {});
        await target.locator
          .evaluate((el) =>
            el.scrollIntoView({
              behavior: "smooth",
              block: "center",
              inline: "nearest",
            })
          )
          .catch(() => {});
        return { matchedLocator: target.described };
      }

      const raw = step.value?.trim().toLowerCase();
      await page.evaluate((mode) => {
        if (mode === "top") {
          window.scrollTo({ top: 0, behavior: "smooth" });
        } else if (mode === "bottom") {
          window.scrollTo({
            top: document.body.scrollHeight,
            behavior: "smooth",
          });
        } else {
          const parsed = mode ? Number(mode) : Number.NaN;
          const delta = Number.isFinite(parsed) ? parsed : 420;
          window.scrollBy({ top: delta, behavior: "smooth" });
        }
      }, raw);
      return {};
    }

    case "navigate": {
      const rawUrl = step.url ?? step.value;
      if (!rawUrl) {
        throw new Error("navigate step requires url");
      }
      const resolvedUrl = resolveNavigateUrl(rawUrl, page.url());
      if (new URL(resolvedUrl).origin !== new URL(page.url()).origin)
        throw new Error("Navigation outside bound origin");
      checkCancelled(options);
      await page.goto(resolvedUrl, {
        waitUntil: "domcontentloaded",
        timeout: Math.max(timeoutMs, 15000),
      });
      return { readbackValue: page.url() };
    }

    case "highlight": {
      const target = await resolveTargetLocator(page, step.target ?? [], timeoutMs, options);
      const { locator, described } = target;
      await locator.scrollIntoViewIfNeeded({ timeout: timeoutMs }).catch(() => {});
      let box = await locator.boundingBox();
      if (!box) {
        await sleepCancelable(60, options);
        box = await locator.boundingBox();
      }
      if (!box) {
        throw new Error(`Could not compute bounding box for highlight target ${described}`);
      }

      const label = step.label ?? step.description;
      const durationMs = step.durationMs ?? 4000;
      checkCancelled(options);
      await injectSpotlightOverlay(page, box, label, durationMs);
      return {
        matchedLocator: described,
        ...(label ? { readbackValue: label } : {}),
      };
    }

    case "wait": {
      const ms = step.durationMs ?? 500;
      await sleepCancelable(ms, options);
      return {};
    }
  }
}

/**
 * Executes an ordered sequence of ActionSteps against a Playwright Page
 * and returns a structured ActionReceipt conforming to @demo-twin/core.
 */
export async function executeStepsOnPage(
  page: Page,
  steps: ActionStep[],
  options: ExecuteStepsOptions = {}
): Promise<ActionReceipt> {
  const receiptId = `rcpt_${randomUUID().slice(0, 8)}`;
  const occurrenceId = options.occurrenceId ?? `occ_${randomUUID().slice(0, 8)}`;
  const functionId = options.functionId ?? "direct_steps";
  const stepTimeoutMs = options.stepTimeoutMs ?? 5000;

  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();

  let checked = 0;
  const origin = new URL(page.url()).origin;
  let lastMatchedLocator: string | undefined;
  let lastReadbackValue: string | undefined;

  try {
    for (const step of steps) {
      checkCancelled(options);
      if (new URL(page.url()).origin !== origin) throw new Error("Page changed origin");
      const res = await executeSingleStep(page, step, stepTimeoutMs, options);
      if (step.op === "assert") checked++;
      if (res.matchedLocator !== undefined) {
        lastMatchedLocator = res.matchedLocator;
      }
      if (res.readbackValue !== undefined) {
        const isPrimaryReadback = step.op === "fill" || step.op === "select" || step.op === "navigate";
        if (isPrimaryReadback || lastReadbackValue === undefined) {
          lastReadbackValue = res.readbackValue;
        }
      }
    }

    const finishedAtMs = Date.now();
    return {
      receiptId,
      occurrenceId,
      functionId,
      ...(options.beatId ? { beatId: options.beatId } : {}),
      status: "verified",
      checked,
      startedAt,
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(0, finishedAtMs - startedAtMs),
      ...(lastMatchedLocator ? { matchedLocator: lastMatchedLocator } : {}),
      ...(lastReadbackValue !== undefined ? { readbackValue: lastReadbackValue } : {}),
    };
  } catch (err) {
    const finishedAtMs = Date.now();
    const isCancel = err instanceof ExecutionCancelledError;
    const message = err instanceof Error ? err.message : String(err);

    return {
      receiptId,
      occurrenceId,
      functionId,
      ...(options.beatId ? { beatId: options.beatId } : {}),
      status: isCancel ? "cancelled" : err instanceof ManualInputError ? "yielded" : "failed",
      startedAt,
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(0, finishedAtMs - startedAtMs),
      ...(lastMatchedLocator ? { matchedLocator: lastMatchedLocator } : {}),
      ...(lastReadbackValue !== undefined ? { readbackValue: lastReadbackValue } : {}),
      error: message,
    };
  }
}
