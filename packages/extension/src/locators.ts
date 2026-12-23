import type { LocatorStrategy } from "@demo-twin/core";

export type VisibleElement = HTMLElement | SVGElement;

export interface ResolvedTarget {
  element: VisibleElement;
  strategy: LocatorStrategy;
  matchedLocator: string;
}

const SPOTLIGHT_ATTR = "data-demo-twin-spotlight";

export function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function escapeAttrValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

function safeQuerySelectorAll(root: ParentNode, selector: string): Element[] {
  try {
    return Array.from(root.querySelectorAll(selector));
  } catch {
    return [];
  }
}

export function isElementVisible(el: Element | null): el is VisibleElement {
  if (!el || !(el instanceof HTMLElement || el instanceof SVGElement)) return false;
  if (!el.isConnected) return false;
  if (el.closest(`[${SPOTLIGHT_ATTR}]`)) return false;

  const style = window.getComputedStyle(el);
  if (style.display === "none") return false;
  if (style.visibility === "hidden" || style.visibility === "collapse") return false;
  const opacity = Number.parseFloat(style.opacity || "1");
  if (!Number.isNaN(opacity) && opacity <= 0) return false;

  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;

  return true;
}

export function getElementText(el: Element): string {
  if (el instanceof HTMLElement) {
    const inner = el.innerText;
    if (inner && inner.trim().length > 0) {
      return inner.replace(/\s+/g, " ").trim();
    }
  }
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

function getLabelOwnText(label: HTMLLabelElement): string {
  const parts: string[] = [];
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest("select, option, textarea, script, style")) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let current: Node | null = walker.nextNode();
  while (current) {
    const t = (current.textContent ?? "").trim();
    if (t) parts.push(t);
    current = walker.nextNode();
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function getAriaLabelledByText(el: Element): string {
  const ids = el.getAttribute("aria-labelledby");
  if (!ids) return "";
  const parts: string[] = [];
  for (const id of ids.split(/\s+/).filter(Boolean)) {
    const ref = document.getElementById(id);
    if (ref) {
      const text = getElementText(ref);
      if (text) parts.push(text);
    }
  }
  return parts.join(" ").trim();
}

function getAssociatedLabelTexts(el: Element): string[] {
  const results: string[] = [];
  const seen = new Set<HTMLLabelElement>();

  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLButtonElement
  ) {
    if (el.labels) {
      for (const lbl of Array.from(el.labels)) {
        if (!seen.has(lbl)) {
          seen.add(lbl);
          const own = getLabelOwnText(lbl);
          if (own) results.push(own);
          const full = getElementText(lbl);
          if (full && full !== own) results.push(full);
        }
      }
    }
  }

  if (el.id) {
    const explicitLabels = safeQuerySelectorAll(document, `label[for="${escapeAttrValue(el.id)}"]`);
    for (const node of explicitLabels) {
      if (node instanceof HTMLLabelElement && !seen.has(node)) {
        seen.add(node);
        const text = getElementText(node);
        if (text) results.push(text);
      }
    }
  }

  return results;
}

export function getAccessibleNameCandidates(el: Element): string[] {
  const candidates: string[] = [];
  const push = (v: string | null | undefined) => {
    if (!v) return;
    const trimmed = v.replace(/\s+/g, " ").trim();
    if (trimmed && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  push(getAriaLabelledByText(el));
  push(el.getAttribute("aria-label"));
  for (const lbl of getAssociatedLabelTexts(el)) {
    push(lbl);
  }

  if (
    el instanceof HTMLInputElement &&
    (el.type === "button" || el.type === "submit" || el.type === "reset")
  ) {
    push(el.value);
  }

  push(getElementText(el));
  push(el.getAttribute("placeholder"));
  push(el.getAttribute("title"));

  if (el instanceof HTMLImageElement) {
    push(el.alt);
  } else {
    const img = el.querySelector("img[alt]");
    if (img instanceof HTMLImageElement) {
      push(img.alt);
    }
  }

  return candidates;
}

export function getAccessibleName(el: Element): string {
  return getAccessibleNameCandidates(el)[0] ?? "";
}

function textMatches(candidate: string, query: string, exact?: boolean): "exact" | "partial" | null {
  const normCand = normalizeText(candidate);
  const normQuery = normalizeText(query);
  if (!normCand || !normQuery) return null;
  if (normCand === normQuery) return "exact";
  if (exact) return null;
  if (normCand.includes(normQuery)) return "partial";
  return null;
}

const IMPLICIT_ROLE_SELECTORS: Record<string, string> = {
  button: 'button, input[type="button"], input[type="submit"], input[type="reset"], summary',
  textbox:
    'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="range"]):not([type="color"]), textarea, [contenteditable="true"], [contenteditable=""]',
  searchbox: 'input[type="search"]',
  combobox: "select, input[list]",
  listbox: "select[multiple], select[size]",
  option: "option",
  tab: '[role="tab"], button',
  link: "a[href], area[href]",
  checkbox: 'input[type="checkbox"]',
  radio: 'input[type="radio"]',
  heading: "h1, h2, h3, h4, h5, h6",
  dialog: "dialog",
  navigation: "nav",
  main: "main",
  listitem: "li",
};

function resolveDataUi(value: string, within?: string): VisibleElement | null {
  const targetSelector = `[data-ui="${escapeAttrValue(value)}"]`;
  const roots: ParentNode[] = [];

  if (within) {
    const withinByAttr = safeQuerySelectorAll(document, `[data-ui="${escapeAttrValue(within)}"]`);
    if (withinByAttr.length > 0) {
      roots.push(...withinByAttr);
    } else {
      const withinByCss = safeQuerySelectorAll(document, within);
      roots.push(...withinByCss);
    }
    if (roots.length === 0) return null;
  } else {
    roots.push(document);
  }

  const candidates = new Set(
    roots.flatMap((root) => safeQuerySelectorAll(root, targetSelector).filter(isElementVisible))
  );
  if (candidates.size > 1) throw new Error("Ambiguous data-ui target: " + value);
  for (const root of roots) {
    if (root instanceof Element && root.matches(targetSelector) && isElementVisible(root)) {
      return root;
    }
    const matches = safeQuerySelectorAll(root, targetSelector);
    for (const el of matches) {
      if (isElementVisible(el)) return el;
    }
  }
  return null;
}

function resolveTestId(value: string): VisibleElement | null {
  const matches = safeQuerySelectorAll(document, `[data-testid="${escapeAttrValue(value)}"]`);
  const visible = matches.filter(isElementVisible);
  if (visible.length > 1) throw Error("Ambiguous test ID target");
  return visible[0] ?? null;
}

function resolveRole(role: string, name?: string, exact?: boolean): VisibleElement | null {
  const roleNorm = role.trim().toLowerCase();
  const explicitMatches = safeQuerySelectorAll(document, `[role="${escapeAttrValue(role)}"]`);
  const implicitSelector = IMPLICIT_ROLE_SELECTORS[roleNorm];
  const implicitMatches = implicitSelector ? safeQuerySelectorAll(document, implicitSelector) : [];

  // Deduplicate keeping explicit role matches prioritized first
  const seen = new Set<Element>();
  const candidates: Array<{ el: VisibleElement; explicit: boolean }> = [];
  for (const el of explicitMatches) {
    if (!seen.has(el) && isElementVisible(el)) {
      seen.add(el);
      candidates.push({ el, explicit: true });
    }
  }
  for (const el of implicitMatches) {
    if (!seen.has(el) && isElementVisible(el)) {
      seen.add(el);
      candidates.push({ el, explicit: el.getAttribute("role")?.toLowerCase() === roleNorm });
    }
  }

  if (
    candidates.filter(
      (item) =>
        !name ||
        getAccessibleNameCandidates(item.el).some((n) => textMatches(n, name, exact) === "exact")
    ).length > 1
  )
    throw new Error("Ambiguous role target");
  if (!name) {
    return candidates[0]?.el ?? null;
  }

  let bestPartial: { el: VisibleElement; explicit: boolean } | null = null;
  for (const item of candidates) {
    const names = getAccessibleNameCandidates(item.el);
    let bestForEl: "exact" | "partial" | null = null;
    for (const candidateName of names) {
      const m = textMatches(candidateName, name, exact);
      if (m === "exact") {
        bestForEl = "exact";
        break;
      }
      if (m === "partial") {
        bestForEl = "partial";
      }
    }
    if (bestForEl === "exact") {
      return item.el;
    }
    if (bestForEl === "partial" && !bestPartial) {
      bestPartial = item;
    }
  }

  return bestPartial?.el ?? null;
}

function resolveControlForLabel(label: HTMLLabelElement): VisibleElement | null {
  if (label.control && isElementVisible(label.control)) {
    return label.control;
  }
  if (label.htmlFor) {
    const target = document.getElementById(label.htmlFor);
    if (isElementVisible(target)) return target;
  }
  const nested = label.querySelector(
    'input:not([type="hidden"]), textarea, select, [contenteditable="true"], button'
  );
  if (isElementVisible(nested)) return nested;
  return null;
}

function resolveLabel(text: string): VisibleElement | null {
  const labels = Array.from(document.querySelectorAll("label"));
  let partialMatch: VisibleElement | null = null;

  for (const label of labels) {
    if (!isElementVisible(label)) continue;
    const ownText = getLabelOwnText(label);
    const fullText = getElementText(label);
    const matchOwn = textMatches(ownText, text, false);
    const matchFull = matchOwn ?? textMatches(fullText, text, false);
    if (!matchFull) continue;

    const control = resolveControlForLabel(label);
    if (!control) continue;

    if (matchOwn === "exact" || matchFull === "exact") {
      return control;
    }
    if (!partialMatch) {
      partialMatch = control;
    }
  }

  if (partialMatch) return partialMatch;

  // Fallback: [aria-label]
  const ariaElements = safeQuerySelectorAll(document, "[aria-label]");
  let partialAria: VisibleElement | null = null;
  for (const el of ariaElements) {
    if (!isElementVisible(el)) continue;
    const ariaLabel = el.getAttribute("aria-label") ?? "";
    const m = textMatches(ariaLabel, text, false);
    if (m === "exact") return el;
    if (m === "partial" && !partialAria) {
      partialAria = el;
    }
  }
  if (partialAria) return partialAria;

  // Fallback: [aria-labelledby]
  const labelledByElements = safeQuerySelectorAll(document, "[aria-labelledby]");
  for (const el of labelledByElements) {
    if (!isElementVisible(el)) continue;
    const labelledText = getAriaLabelledByText(el);
    if (textMatches(labelledText, text, false)) {
      return el;
    }
  }

  return null;
}

function resolvePlaceholder(text: string): VisibleElement | null {
  const elements = safeQuerySelectorAll(document, "[placeholder]");
  let partialMatch: VisibleElement | null = null;

  for (const el of elements) {
    if (!isElementVisible(el)) continue;
    const placeholder = el.getAttribute("placeholder") ?? "";
    const m = textMatches(placeholder, text, false);
    if (m === "exact") return el;
    if (m === "partial" && !partialMatch) {
      partialMatch = el;
    }
  }

  return partialMatch;
}

const INTERACTIVE_TEXT_SELECTOR =
  'button, a[href], [role="button"], [role="tab"], [role="link"], [role="menuitem"], [role="option"], option, summary, h1, h2, h3, h4, h5, h6, label';

function getInteractivePriority(el: VisibleElement): number {
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute("role")?.toLowerCase() ?? "";
  if (tag === "button" || role === "button" || role === "tab") return 4;
  if (tag === "a" || role === "link" || role === "menuitem" || tag === "option" || role === "option") {
    return 3;
  }
  if (/^h[1-6]$/.test(tag) || role === "heading" || tag === "summary" || tag === "label") {
    return 2;
  }
  return 1;
}

function resolveText(text: string, exact?: boolean): VisibleElement | null {
  const root = document.body;
  if (!root) return null;

  const matched: Array<{ el: VisibleElement; matchKind: "exact" | "partial"; normLen: number }> = [];
  const allElements = root.querySelectorAll("*");

  for (const node of Array.from(allElements)) {
    const tag = node.tagName.toLowerCase();
    if (
      tag === "script" ||
      tag === "style" ||
      tag === "noscript" ||
      tag === "template" ||
      tag === "svg" ||
      tag === "path"
    ) {
      continue;
    }
    if (!isElementVisible(node)) continue;

    const elText = getElementText(node);
    const m = textMatches(elText, text, exact);
    if (!m) continue;

    matched.push({ el: node, matchKind: m, normLen: normalizeText(elText).length });
  }

  if (matched.length === 0) return null;

  // Prefer leaf-most matches (exclude ancestors that contain another matching descendant)
  const matchedSet = new Set(matched.map((m) => m.el));
  const leaves = matched.filter((candidate) => {
    for (const other of matchedSet) {
      if (other !== candidate.el && candidate.el.contains(other)) {
        return false;
      }
    }
    return true;
  });

  // If a leaf match is a non-interactive inline element inside a clickable interactive parent
  // whose text also matches (e.g., <span>Run Query</span> inside <button>), promote to the interactive parent.
  const promoted = leaves.map((item) => {
    if (getInteractivePriority(item.el) === 1) {
      const interactiveParent = item.el.closest(INTERACTIVE_TEXT_SELECTOR);
      if (
        interactiveParent &&
        isElementVisible(interactiveParent) &&
        textMatches(getElementText(interactiveParent), text, exact)
      ) {
        const parentText = getElementText(interactiveParent);
        const parentMatch = textMatches(parentText, text, exact) ?? item.matchKind;
        return {
          el: interactiveParent,
          matchKind: parentMatch,
          normLen: normalizeText(parentText).length,
        };
      }
    }
    return item;
  });

  promoted.sort((a, b) => {
    // 1. Exact before partial
    if (a.matchKind !== b.matchKind) {
      return a.matchKind === "exact" ? -1 : 1;
    }
    // 2. Interactive / semantic elements first
    const prioDiff = getInteractivePriority(b.el) - getInteractivePriority(a.el);
    if (prioDiff !== 0) return prioDiff;
    // 3. Shorter text (tighter match)
    return a.normLen - b.normLen;
  });

  return promoted[0]?.el ?? null;
}

function resolveCss(selector: string): VisibleElement | null {
  const matches = safeQuerySelectorAll(document, selector);
  if (matches.filter(isElementVisible).length > 1) throw new Error("Ambiguous CSS target");
  for (const el of matches) {
    if (isElementVisible(el)) return el;
  }
  return null;
}

export function formatLocator(strategy: LocatorStrategy): string {
  switch (strategy.kind) {
    case "dataUi":
      return strategy.within
        ? `dataUi:${strategy.value} (within ${strategy.within})`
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

export function resolveLocatorStrategy(strategy: LocatorStrategy): VisibleElement | null {
  switch (strategy.kind) {
    case "dataUi":
      return resolveDataUi(strategy.value, strategy.within);
    case "testId":
      return resolveTestId(strategy.value);
    case "role":
      return resolveRole(strategy.role, strategy.name, strategy.exact);
    case "label":
      return resolveLabel(strategy.text);
    case "placeholder":
      return resolvePlaceholder(strategy.text);
    case "text":
      return resolveText(strategy.text, strategy.exact);
    case "css":
      return resolveCss(strategy.selector);
  }
}

export function resolveTarget(strategies?: LocatorStrategy[]): ResolvedTarget | null {
  if (!strategies || strategies.length === 0) return null;
  for (const strategy of strategies) {
    const element = resolveLocatorStrategy(strategy);
    if (element) {
      return {
        element,
        strategy,
        matchedLocator: formatLocator(strategy),
      };
    }
  }
  return null;
}

export async function waitForTarget(
  strategies: LocatorStrategy[] | undefined,
  options: {
    timeoutMs?: number;
    pollMs?: number;
    signal?: AbortSignal;
  } = {}
): Promise<ResolvedTarget | null> {
  if (!strategies || strategies.length === 0) return null;

  const immediate = resolveTarget(strategies);
  if (immediate) return immediate;

  const timeoutMs = options.timeoutMs ?? 2500;
  const pollMs = options.pollMs ?? 80;
  const deadline = performance.now() + timeoutMs;

  while (performance.now() < deadline) {
    if (options.signal?.aborted) return null;
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(() => {
        options.signal?.removeEventListener("abort", onAbort);
        resolve();
      }, pollMs);
      const onAbort = () => {
        window.clearTimeout(timer);
        resolve();
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });
    });
    if (options.signal?.aborted) return null;
    const found = resolveTarget(strategies);
    if (found) return found;
  }

  return resolveTarget(strategies);
}
