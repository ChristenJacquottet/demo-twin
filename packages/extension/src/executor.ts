import { observeOutcome } from "@demo-twin/core/outcome";
import type { ActionReceipt, ActionStep, PageObservation } from "@demo-twin/core";
import {
  formatLocator,
  getAccessibleName,
  getElementText,
  isElementVisible,
  normalizeText,
  waitForTarget,
} from "./locators.js";
import { flashClickFeedback, setTypingBorder, showSpotlight } from "./spotlight.js";

export interface ExecuteRequest {
  occurrenceId: string;
  generation: number;
  functionId: string;
  beatId?: string;
  steps: ActionStep[];
}

export interface ExecuteOptions {
  targetTimeoutMs?: number;
  onManualYield?: (reason: string) => void;
}

export interface ExecuteResult {
  receipt: ActionReceipt;
}

interface ActiveRunState {
  occurrenceId: string;
  generation: number;
  aborted: boolean;
  abortKind: "cancelled" | "yielded" | null;
  abortReason: string | null;
  abortController: AbortController;
}

let activeRun: ActiveRunState | null = null;

function makeReceiptId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `rcpt_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `rcpt_${Math.random().toString(36).slice(2, 10)}`;
}

export function cancelActiveExecution(reason = "Cancelled by hub"): void {
  if (!activeRun || activeRun.aborted) return;
  activeRun.aborted = true;
  activeRun.abortKind = "cancelled";
  activeRun.abortReason = reason;
  activeRun.abortController.abort();
}

function cancellableWait(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function readElementValue(el: HTMLElement): string {
  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  ) {
    return el.value;
  }
  if (el.isContentEditable) {
    return el.textContent ?? "";
  }
  return getElementText(el);
}

function setNativeValue(el: HTMLElement, value: string): void {
  if (el instanceof HTMLInputElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    return;
  }
  if (el instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    return;
  }
  if (el instanceof HTMLSelectElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    return;
  }
  if (el.isContentEditable) {
    el.textContent = value;
  }
}

function isEditableElement(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement) {
    const nonTextTypes = new Set([
      "password",
      "hidden",
      "button",
      "submit",
      "reset",
      "checkbox",
      "radio",
      "file",
      "image",
    ]);
    return !nonTextTypes.has(el.type.toLowerCase()) && !el.disabled && !el.readOnly;
  }
  if (el instanceof HTMLTextAreaElement) {
    return !el.disabled && !el.readOnly;
  }
  return el.isContentEditable;
}

function getKeyMetadata(key: string): { code: string; keyCode: number } {
  const map: Record<string, { code: string; keyCode: number }> = {
    Enter: { code: "Enter", keyCode: 13 },
    Escape: { code: "Escape", keyCode: 27 },
    Tab: { code: "Tab", keyCode: 9 },
    Backspace: { code: "Backspace", keyCode: 8 },
    Delete: { code: "Delete", keyCode: 46 },
    " ": { code: "Space", keyCode: 32 },
    Space: { code: "Space", keyCode: 32 },
    ArrowUp: { code: "ArrowUp", keyCode: 38 },
    ArrowDown: { code: "ArrowDown", keyCode: 40 },
    ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
    ArrowRight: { code: "ArrowRight", keyCode: 39 },
  };
  if (map[key]) return map[key];
  if (key.length === 1) {
    const upper = key.toUpperCase();
    const charCode = upper.charCodeAt(0);
    if (charCode >= 65 && charCode <= 90) {
      return { code: `Key${upper}`, keyCode: charCode };
    }
    if (charCode >= 48 && charCode <= 57) {
      return { code: `Digit${upper}`, keyCode: charCode };
    }
    return { code: "", keyCode: key.charCodeAt(0) };
  }
  return { code: key, keyCode: 0 };
}

function buildReceipt(
  req: ExecuteRequest,
  startedAt: string,
  startPerf: number,
  fields: {
    checked?: number;
    status: ActionReceipt["status"];
    matchedLocator?: string;
    readbackValue?: string;
    error?: string;
  }
): ActionReceipt {
  const finishedAt = new Date().toISOString();
  const durationMs = Math.max(0, Math.round(performance.now() - startPerf));
  return {
    receiptId: makeReceiptId(),
    occurrenceId: req.occurrenceId,
    functionId: req.functionId,
    ...(req.beatId ? { beatId: req.beatId } : {}),
    status: fields.status,
    checked: fields.checked,
    startedAt,
    finishedAt,
    durationMs,
    ...(fields.matchedLocator ? { matchedLocator: fields.matchedLocator } : {}),
    ...(fields.readbackValue !== undefined ? { readbackValue: fields.readbackValue } : {}),
    ...(fields.error ? { error: fields.error } : {}),
  };
}

export async function executeFunction(
  req: ExecuteRequest,
  options: ExecuteOptions = {}
): Promise<ExecuteResult> {
  // Cancel any stale in-flight run before starting a new one
  if (activeRun && !activeRun.aborted) {
    cancelActiveExecution("Superseded by new action");
  }

  const startedAt = new Date().toISOString();
  const startPerf = performance.now();
  const hasIframes = document.querySelectorAll("iframe").length > 0;
  const targetTimeoutMs = options.targetTimeoutMs ?? (hasIframes ? 1200 : 2500);

  const run: ActiveRunState = {
    occurrenceId: req.occurrenceId,
    generation: req.generation,
    aborted: false,
    abortKind: null,
    abortReason: null,
    abortController: new AbortController(),
  };
  activeRun = run;

  let manualYieldNotified = false;
  const onManualInput = (ev: Event) => {
    if (!ev.isTrusted) return;
    if (run.aborted) return;
    run.aborted = true;
    run.abortKind = "yielded";
    run.abortReason = "Presenter manual input detected";
    run.abortController.abort();
    if (!manualYieldNotified) {
      manualYieldNotified = true;
      options.onManualYield?.(run.abortReason);
    }
  };

  window.addEventListener("keydown", onManualInput, true);
  window.addEventListener("mousedown", onManualInput, true);

  let lastMatchedLocator: string | undefined;
  let lastReadbackValue: string | undefined;
  let checked = 0;

  try {
    for (let stepIdx = 0; stepIdx < req.steps.length; stepIdx++) {
      if (run.aborted) {
        return {
          receipt: buildReceipt(req, startedAt, startPerf, {
            status: run.abortKind ?? "cancelled",
            matchedLocator: lastMatchedLocator,
            readbackValue: lastReadbackValue,
            error: run.abortReason ?? "Action aborted",
          }),
        };
      }

      const step = req.steps[stepIdx];
      const isLastStep = stepIdx === req.steps.length - 1;

      switch (step.op) {
        case "assert": {
          const check = step.check;
          if (!check) throw new Error("Missing outcome");
          const deadline = performance.now() + (check.timeoutMs ?? 5000);
          while (!run.aborted && !observeOutcome(check)) {
            if (performance.now() >= deadline) throw new Error("Outcome not observed: " + check.dataUi);
            await cancellableWait(40, run.abortController.signal);
          }
          if (!run.aborted) checked++;
          break;
        }
        case "wait": {
          const ms = step.durationMs ?? 500;
          await cancellableWait(ms, run.abortController.signal);
          break;
        }

        case "navigate": {
          const rawUrl = step.url ?? step.value;
          if (!rawUrl) {
            return {
              receipt: buildReceipt(req, startedAt, startPerf, {
                status: "failed",
                matchedLocator: lastMatchedLocator,
                error: "Navigate step is missing url",
              }),
            };
          }
          const resolvedUrl = new URL(rawUrl, window.location.origin).toString();
          lastReadbackValue = resolvedUrl;

          const currentParsed = new URL(window.location.href);
          const nextParsed = new URL(resolvedUrl);
          if (currentParsed.origin !== nextParsed.origin)
            throw new Error("Navigation outside bound origin");
          const isHashOnly =
            currentParsed.origin === nextParsed.origin &&
            currentParsed.pathname === nextParsed.pathname &&
            currentParsed.search === nextParsed.search;

          if (resolvedUrl !== window.location.href) {
            if (isHashOnly || !isLastStep) {
              window.location.href = resolvedUrl;
            } else {
              // Allow receipt message to flush back to background service worker before page unloads
              window.setTimeout(() => {
                window.location.href = resolvedUrl;
              }, 20);
            }
          }
          break;
        }

        case "scroll": {
          if (step.target && step.target.length > 0) {
            const resolved = await waitForTarget(step.target, {
              timeoutMs: targetTimeoutMs,
              signal: run.abortController.signal,
            });
            if (run.aborted) break;
            if (!resolved) {
              const tried = step.target.map(formatLocator).join(", ");
              return {
                receipt: buildReceipt(req, startedAt, startPerf, {
                  status: "failed",
                  matchedLocator: lastMatchedLocator,
                  error: `Target not found for scroll (${tried})`,
                }),
              };
            }
            lastMatchedLocator = resolved.matchedLocator;
            resolved.element.scrollIntoView({
              behavior: "smooth",
              block: "center",
              inline: "nearest",
            });
          } else {
            window.scrollBy({
              top: Math.round(window.innerHeight * 0.65),
              behavior: "smooth",
            });
          }
          await cancellableWait(140, run.abortController.signal);
          break;
        }

        case "highlight": {
          const resolved = await waitForTarget(step.target, {
            timeoutMs: targetTimeoutMs,
            signal: run.abortController.signal,
          });
          if (run.aborted) break;
          if (!resolved) {
            const tried = (step.target ?? []).map(formatLocator).join(", ");
            return {
              receipt: buildReceipt(req, startedAt, startPerf, {
                status: "failed",
                matchedLocator: lastMatchedLocator,
                error: `Target not found for highlight (${tried})`,
              }),
            };
          }
          lastMatchedLocator = resolved.matchedLocator;
          resolved.element.scrollIntoView({
            behavior: "smooth",
            block: "center",
            inline: "nearest",
          });
          await cancellableWait(60, run.abortController.signal);
          if (run.aborted) break;
          showSpotlight(resolved.element, step.label ?? step.description, step.durationMs ?? 5000);
          lastReadbackValue = step.label ?? getAccessibleName(resolved.element);
          break;
        }

        case "click": {
          const resolved = await waitForTarget(step.target, {
            timeoutMs: targetTimeoutMs,
            signal: run.abortController.signal,
          });
          if (run.aborted) break;
          if (!resolved) {
            const tried = (step.target ?? []).map(formatLocator).join(", ");
            return {
              receipt: buildReceipt(req, startedAt, startPerf, {
                status: "failed",
                matchedLocator: lastMatchedLocator,
                error: `Target not found for click (${tried})`,
              }),
            };
          }

          const el = resolved.element;
          if (
            ("disabled" in el && (el as HTMLButtonElement).disabled) ||
            el.getAttribute("aria-disabled") === "true"
          ) {
            return {
              receipt: buildReceipt(req, startedAt, startPerf, {
                status: "failed",
                matchedLocator: resolved.matchedLocator,
                error: `Click target is disabled (${resolved.matchedLocator})`,
              }),
            };
          }
          lastMatchedLocator = resolved.matchedLocator;

          el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
          flashClickFeedback(el);
          await cancellableWait(40, run.abortController.signal);
          if (run.aborted) break;

          try {
            el.focus({ preventScroll: true });
          } catch {
            // Non-focusable element
          }

          const rect = el.getBoundingClientRect();
          const clientX = rect.left + rect.width / 2;
          const clientY = rect.top + rect.height / 2;
          const mouseInit: MouseEventInit = {
            bubbles: true,
            cancelable: true,
            view: window,
            button: 0,
            buttons: 1,
            clientX,
            clientY,
          };

          if (typeof PointerEvent !== "undefined") {
            el.dispatchEvent(new PointerEvent("pointerdown", { ...mouseInit, pointerId: 1 }));
          }
          el.dispatchEvent(new MouseEvent("mousedown", mouseInit));
          if (typeof PointerEvent !== "undefined") {
            el.dispatchEvent(new PointerEvent("pointerup", { ...mouseInit, buttons: 0, pointerId: 1 }));
          }
          el.dispatchEvent(new MouseEvent("mouseup", { ...mouseInit, buttons: 0 }));
          if (el instanceof SVGElement) el.dispatchEvent(new MouseEvent("click", mouseInit));
          else el.click();

          lastReadbackValue = getElementText(el).slice(0, 120) || getAccessibleName(el);
          break;
        }

        case "fill": {
          const resolved = await waitForTarget(step.target, {
            timeoutMs: targetTimeoutMs,
            signal: run.abortController.signal,
          });
          if (run.aborted) break;
          if (!resolved) {
            const tried = (step.target ?? []).map(formatLocator).join(", ");
            return {
              receipt: buildReceipt(req, startedAt, startPerf, {
                status: "failed",
                matchedLocator: lastMatchedLocator,
                error: `Target not found for fill (${tried})`,
              }),
            };
          }

          if (!(resolved.element instanceof HTMLElement)) throw Error("Target is not an HTML field");
          let el = resolved.element;
          // If a container wrapper had data-ui, locate an editable child inside it
          if (!isEditableElement(el)) {
            const innerEditable = el.querySelector(
              'input:not([type="hidden"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"]'
            );
            if (innerEditable instanceof HTMLElement && isElementVisible(innerEditable)) {
              el = innerEditable;
            }
          }

          if (!isEditableElement(el)) {
            return {
              receipt: buildReceipt(req, startedAt, startPerf, {
                status: "failed",
                matchedLocator: resolved.matchedLocator,
                error: `Target element is not editable (${resolved.matchedLocator})`,
              }),
            };
          }
          lastMatchedLocator = resolved.matchedLocator;

          const existingValue = readElementValue(el);
          // Safety invariant: preserve non-empty draft unless step.replace === true
          if (existingValue.length > 0 && step.replace !== true) {
            throw new Error("Existing draft preserved");
          }

          const targetValue = step.value ?? "";
          const typingDelayMs = step.typingDelayMs ?? 20;

          el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
          el.focus({ preventScroll: true });
          setTypingBorder(el, true);

          try {
            if (existingValue.length > 0 && step.replace === true) {
              setNativeValue(el, "");
              el.dispatchEvent(
                new InputEvent("input", {
                  bubbles: true,
                  cancelable: true,
                  inputType: "deleteContentBackward",
                  data: null,
                })
              );
            }

            let typed = "";
            const chars = Array.from(targetValue);
            for (const ch of chars) {
              if (run.aborted) break;

              if (document.activeElement !== el || !el.isConnected || readElementValue(el) !== typed) {
                run.aborted = true;
                run.abortKind = "yielded";
                run.abortReason = "Presenter changed focus or draft";
                break;
              }
              const keyMeta = getKeyMetadata(ch);
              el.dispatchEvent(
                new KeyboardEvent("keydown", {
                  key: ch,
                  code: keyMeta.code,
                  keyCode: keyMeta.keyCode,
                  which: keyMeta.keyCode,
                  bubbles: true,
                  cancelable: true,
                })
              );

              typed += ch;
              setNativeValue(el, typed);

              el.dispatchEvent(
                new InputEvent("input", {
                  bubbles: true,
                  cancelable: true,
                  data: ch,
                  inputType: "insertText",
                })
              );

              el.dispatchEvent(
                new KeyboardEvent("keyup", {
                  key: ch,
                  code: keyMeta.code,
                  keyCode: keyMeta.keyCode,
                  which: keyMeta.keyCode,
                  bubbles: true,
                  cancelable: true,
                })
              );

              if (typingDelayMs > 0) {
                await cancellableWait(typingDelayMs, run.abortController.signal);
              }
              if (run.aborted) break;
            }

            if (run.aborted) break;

            el.dispatchEvent(new Event("change", { bubbles: true }));

            // Readback verification
            let readback = readElementValue(el);
            if (readback !== targetValue && targetValue.length > 0) {
              await cancellableWait(16, run.abortController.signal);
              if (run.aborted) break;
              readback = readElementValue(el);
            }

            lastReadbackValue = readback;
            if (
              targetValue.length > 0 &&
              readback !== targetValue &&
              readback.trim() !== targetValue.trim()
            ) {
              return {
                receipt: buildReceipt(req, startedAt, startPerf, {
                  status: "failed",
                  matchedLocator: resolved.matchedLocator,
                  readbackValue: readback,
                  error: `Fill readback mismatch: expected "${targetValue}", got "${readback}"`,
                }),
              };
            }
          } finally {
            setTypingBorder(el, false);
          }
          break;
        }

        case "select": {
          const resolved = await waitForTarget(step.target, {
            timeoutMs: targetTimeoutMs,
            signal: run.abortController.signal,
          });
          if (run.aborted) break;
          if (!resolved) {
            const tried = (step.target ?? []).map(formatLocator).join(", ");
            return {
              receipt: buildReceipt(req, startedAt, startPerf, {
                status: "failed",
                matchedLocator: lastMatchedLocator,
                error: `Target not found for select (${tried})`,
              }),
            };
          }

          let selectEl: HTMLSelectElement | null = null;
          if (resolved.element instanceof HTMLSelectElement) {
            selectEl = resolved.element;
          } else {
            const nested = resolved.element.querySelector("select");
            if (nested instanceof HTMLSelectElement) {
              selectEl = nested;
            }
          }

          if (!selectEl) {
            return {
              receipt: buildReceipt(req, startedAt, startPerf, {
                status: "failed",
                matchedLocator: resolved.matchedLocator,
                error: `Target is not a <select> element (${resolved.matchedLocator})`,
              }),
            };
          }

          const desired = (step.value ?? "").trim();
          const desiredNorm = normalizeText(desired);
          const optionsList = Array.from(selectEl.options);

          const matchedOption =
            optionsList.find((opt) => normalizeText(opt.value) === desiredNorm) ??
            optionsList.find(
              (opt) =>
                normalizeText(opt.text) === desiredNorm || normalizeText(opt.label) === desiredNorm
            ) ??
            optionsList.find(
              (opt) =>
                normalizeText(opt.value).includes(desiredNorm) ||
                normalizeText(opt.text).includes(desiredNorm)
            );

          if (!matchedOption) {
            const available = optionsList
              .map((o) => o.text.trim() || o.value)
              .slice(0, 8)
              .join(", ");
            return {
              receipt: buildReceipt(req, startedAt, startPerf, {
                status: "failed",
                matchedLocator: resolved.matchedLocator,
                error: `Option "${desired}" not found in select (available: ${available})`,
              }),
            };
          }
          lastMatchedLocator = resolved.matchedLocator;

          selectEl.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
          selectEl.focus({ preventScroll: true });
          setNativeValue(selectEl, matchedOption.value);
          selectEl.dispatchEvent(new Event("input", { bubbles: true }));
          selectEl.dispatchEvent(new Event("change", { bubbles: true }));

          lastReadbackValue = selectEl.value;
          break;
        }

        case "pressKey": {
          let targetEl: HTMLElement | null = null;
          if (step.target && step.target.length > 0) {
            const resolved = await waitForTarget(step.target, {
              timeoutMs: targetTimeoutMs,
              signal: run.abortController.signal,
            });
            if (run.aborted) break;
            if (!resolved) {
              const tried = step.target.map(formatLocator).join(", ");
              return {
                receipt: buildReceipt(req, startedAt, startPerf, {
                  status: "failed",
                  matchedLocator: lastMatchedLocator,
                  error: `Target not found for pressKey (${tried})`,
                }),
              };
            }
            lastMatchedLocator = resolved.matchedLocator;
            if (!(resolved.element instanceof HTMLElement)) throw Error("No HTML keyboard target");
            targetEl = resolved.element;
            targetEl.focus({ preventScroll: true });
          } else {
            targetEl =
              document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
          }

          const key = step.key ?? "Enter";
          const meta = getKeyMetadata(key);
          const init: KeyboardEventInit = {
            key,
            code: meta.code,
            keyCode: meta.keyCode,
            which: meta.keyCode,
            bubbles: true,
            cancelable: true,
            composed: true,
          };

          const keydownEv = new KeyboardEvent("keydown", init);
          const notPrevented = targetEl.dispatchEvent(keydownEv);

          if (key === "Enter" || key.length === 1) {
            targetEl.dispatchEvent(new KeyboardEvent("keypress", init));
          }
          targetEl.dispatchEvent(new KeyboardEvent("keyup", init));

          if (key === "Enter" && notPrevented) {
            const form = targetEl.closest("form");
            if (
              form &&
              (targetEl instanceof HTMLInputElement || targetEl instanceof HTMLSelectElement)
            ) {
              if (typeof form.requestSubmit === "function") {
                form.requestSubmit();
              } else {
                form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
              }
            }
          }

          lastReadbackValue = key;
          break;
        }
      }

      if (run.aborted) {
        return {
          receipt: buildReceipt(req, startedAt, startPerf, {
            status: run.abortKind ?? "cancelled",
            matchedLocator: lastMatchedLocator,
            readbackValue: lastReadbackValue,
            error: run.abortReason ?? "Action aborted",
          }),
        };
      }
    }

    return {
      receipt: buildReceipt(req, startedAt, startPerf, {
        status: "verified",
        checked,
        matchedLocator: lastMatchedLocator,
        readbackValue: lastReadbackValue,
      }),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      receipt: buildReceipt(req, startedAt, startPerf, {
        status: "failed",
        matchedLocator: lastMatchedLocator,
        readbackValue: lastReadbackValue,
        error: message,
      }),
    };
  } finally {
    window.removeEventListener("keydown", onManualInput, true);
    window.removeEventListener("mousedown", onManualInput, true);
    if (activeRun === run) {
      activeRun = null;
    }
  }
}

export function observePage(): PageObservation {
  const visibleInputs: PageObservation["visibleInputs"] = [];
  const inputNodes = document.querySelectorAll(
    'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]), textarea, select, [contenteditable="true"]'
  );
  for (const node of Array.from(inputNodes)) {
    if (visibleInputs.length >= 50) break;
    if (!isElementVisible(node)) continue;

    const label =
      getAccessibleName(node) || node.getAttribute("name") || node.id || node.tagName.toLowerCase();
    const isPassword = node instanceof HTMLInputElement && node.type === "password";
    const rawVal = readElementValue(node);
    const value = isPassword ? (rawVal ? "••••••" : "") : rawVal.slice(0, 300);
    const dataUi = node.getAttribute("data-ui") ?? undefined;
    const placeholder = node.getAttribute("placeholder") ?? undefined;

    visibleInputs.push({
      label: label.slice(0, 120),
      value,
      ...(dataUi ? { dataUi } : {}),
      ...(placeholder ? { placeholder } : {}),
    });
  }

  const visibleButtons: PageObservation["visibleButtons"] = [];
  const seenButtons = new Set<Element>();
  const buttonNodes = document.querySelectorAll(
    'button, [role="button"], [role="tab"], input[type="submit"], input[type="button"], a[href][data-ui]'
  );
  for (const node of Array.from(buttonNodes)) {
    if (visibleButtons.length >= 60) break;
    if (seenButtons.has(node) || !isElementVisible(node)) continue;
    seenButtons.add(node);

    const text = (getElementText(node) || getAccessibleName(node)).slice(0, 120);
    const dataUi = node.getAttribute("data-ui") ?? undefined;
    if (!text && !dataUi) continue;

    visibleButtons.push({
      text,
      ...(dataUi ? { dataUi } : {}),
    });
  }

  const headings: string[] = [];
  const headingNodes = document.querySelectorAll('h1, h2, h3, [role="heading"]');
  for (const node of Array.from(headingNodes)) {
    if (headings.length >= 30) break;
    if (!isElementVisible(node)) continue;
    const text = getElementText(node).slice(0, 160);
    if (text && !headings.includes(text)) {
      headings.push(text);
    }
  }

  return {
    url: window.location.href,
    title: document.title,
    visibleInputs,
    visibleButtons,
    headings,
    timestamp: new Date().toISOString(),
  };
}
