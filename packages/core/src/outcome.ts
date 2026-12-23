import type { Outcome } from "./schemas.js";

// Runs inside the bound document in both drivers. Keep this function
// self-contained so Playwright can serialize it without access to Node.
export function observeOutcome(check: Outcome): boolean {
  const elements = Array.from(
    document.querySelectorAll('[data-ui="' + CSS.escape(check.dataUi) + '"]')
  ).filter((el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return (
      rect.width > 0 && rect.height > 0 && style.visibility === "visible" && Number(style.opacity) > 0
    );
  });
  if (elements.length !== (check.count ?? 1)) return false;
  const last = elements[elements.length - 1];
  if (
    check.value !== undefined &&
    (!(
      last instanceof HTMLInputElement ||
      last instanceof HTMLTextAreaElement ||
      last instanceof HTMLSelectElement
    ) ||
      last.value !== check.value)
  )
    return false;
  return (
    !check.text ||
    (last instanceof HTMLElement ? last.innerText : (last.textContent ?? ""))
      .replace(/\s+/g, " ")
      .includes(check.text)
  );
}
