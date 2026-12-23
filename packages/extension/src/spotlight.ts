const STYLE_ID = "demo-twin-spotlight-styles";
const OVERLAY_ID = "demo-twin-spotlight-overlay";
const TYPING_CLASS = "demo-twin-typing-active";

interface ActiveSpotlightState {
  target: HTMLElement | SVGElement;
  overlay: HTMLDivElement;
  ring: HTMLDivElement;
  pill: HTMLDivElement | null;
  timerId: number | null;
  rafId: number | null;
  resizeObserver: ResizeObserver | null;
  onReposition: () => void;
}

let activeSpotlight: ActiveSpotlightState | null = null;

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    @keyframes demoTwinSpotlightIn {
      0% {
        opacity: 0;
        transform: scale(0.97);
      }
      100% {
        opacity: 1;
        transform: scale(1);
      }
    }
    @keyframes demoTwinSpotlightPulse {
      0%, 100% {
        box-shadow:
          0 0 0 2px rgba(56, 189, 248, 0.95),
          0 0 18px 4px rgba(56, 189, 248, 0.45),
          0 0 36px 8px rgba(99, 102, 241, 0.28);
      }
      50% {
        box-shadow:
          0 0 0 3px rgba(125, 211, 252, 1),
          0 0 26px 8px rgba(56, 189, 248, 0.62),
          0 0 48px 14px rgba(99, 102, 241, 0.36);
      }
    }
    @keyframes demoTwinClickRipple {
      0% {
        opacity: 0.9;
        transform: scale(0.96);
      }
      100% {
        opacity: 0;
        transform: scale(1.06);
      }
    }
    .${TYPING_CLASS} {
      outline: 2px solid rgba(56, 189, 248, 0.85) !important;
      outline-offset: 2px !important;
      box-shadow: 0 0 0 4px rgba(56, 189, 248, 0.22) !important;
      transition: box-shadow 120ms ease, outline-color 120ms ease !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

export function clearHighlight(): void {
  if (activeSpotlight) {
    if (activeSpotlight.timerId !== null) {
      window.clearTimeout(activeSpotlight.timerId);
    }
    if (activeSpotlight.rafId !== null) {
      window.cancelAnimationFrame(activeSpotlight.rafId);
    }
    window.removeEventListener("scroll", activeSpotlight.onReposition, true);
    window.removeEventListener("resize", activeSpotlight.onReposition);
    activeSpotlight.resizeObserver?.disconnect();
    activeSpotlight.overlay.remove();
    activeSpotlight = null;
  }

  // Clean up any stray overlay if present
  const stray = document.getElementById(OVERLAY_ID);
  if (stray) stray.remove();
}

export function showSpotlight(
  target: HTMLElement | SVGElement,
  label?: string,
  durationMs = 5000
): void {
  clearHighlight();
  ensureStyles();

  const overlay = document.createElement("div");
  overlay.id = OVERLAY_ID;
  overlay.setAttribute("data-demo-twin-spotlight", "active");
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "2147483646",
    margin: "0",
    padding: "0",
    border: "0",
    background: "transparent",
    overflow: "visible",
  });

  const ring = document.createElement("div");
  Object.assign(ring.style, {
    position: "fixed",
    pointerEvents: "none",
    boxSizing: "border-box",
    borderRadius: "10px",
    border: "2.5px solid #38bdf8",
    background: "rgba(56, 189, 248, 0.06)",
    animation:
      "demoTwinSpotlightIn 180ms cubic-bezier(0.16, 1, 0.3, 1) forwards, demoTwinSpotlightPulse 2s ease-in-out infinite",
    transition: "top 90ms ease-out, left 90ms ease-out, width 90ms ease-out, height 90ms ease-out",
  });
  overlay.appendChild(ring);

  let pill: HTMLDivElement | null = null;
  const trimmedLabel = (label ?? "").trim();
  if (trimmedLabel.length > 0) {
    pill = document.createElement("div");
    pill.setAttribute("data-demo-twin-spotlight-label", "true");
    Object.assign(pill.style, {
      position: "fixed",
      pointerEvents: "none",
      display: "inline-flex",
      alignItems: "center",
      gap: "7px",
      maxWidth: "min(360px, calc(100vw - 24px))",
      padding: "5px 12px",
      borderRadius: "9999px",
      background: "rgba(15, 23, 42, 0.94)",
      color: "#f8fafc",
      border: "1px solid rgba(56, 189, 248, 0.6)",
      boxShadow: "0 8px 24px rgba(2, 6, 23, 0.45), 0 0 12px rgba(56, 189, 248, 0.25)",
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif',
      fontSize: "12px",
      fontWeight: "600",
      lineHeight: "1.35",
      letterSpacing: "0.01em",
      whiteSpace: "nowrap",
      overflow: "hidden",
      textOverflow: "ellipsis",
      animation: "demoTwinSpotlightIn 180ms cubic-bezier(0.16, 1, 0.3, 1) forwards",
    });

    const dot = document.createElement("span");
    Object.assign(dot.style, {
      width: "7px",
      height: "7px",
      borderRadius: "9999px",
      flexShrink: "0",
      background: "#38bdf8",
      boxShadow: "0 0 8px #38bdf8",
    });

    const textSpan = document.createElement("span");
    textSpan.textContent = trimmedLabel;
    Object.assign(textSpan.style, {
      overflow: "hidden",
      textOverflow: "ellipsis",
    });

    pill.appendChild(dot);
    pill.appendChild(textSpan);
    overlay.appendChild(pill);
  }

  (document.body || document.documentElement).appendChild(overlay);

  const updateGeometry = () => {
    if (!activeSpotlight || activeSpotlight.overlay !== overlay) return;
    if (!target.isConnected) {
      clearHighlight();
      return;
    }

    const rect = target.getBoundingClientRect();
    const pad = 6;
    const ringLeft = Math.max(2, rect.left - pad);
    const ringTop = Math.max(2, rect.top - pad);
    const ringWidth = Math.max(12, rect.width + pad * 2);
    const ringHeight = Math.max(12, rect.height + pad * 2);

    ring.style.left = `${ringLeft}px`;
    ring.style.top = `${ringTop}px`;
    ring.style.width = `${ringWidth}px`;
    ring.style.height = `${ringHeight}px`;

    if (pill) {
      const pillRect = pill.getBoundingClientRect();
      const pillWidth = pillRect.width || 160;
      const pillHeight = pillRect.height || 28;
      const margin = 10;

      // Prefer placing pill cleanly above the ring; flip below if too close to top edge
      let pillTop = ringTop - pillHeight - 10;
      if (pillTop < margin) {
        pillTop = ringTop + ringHeight + 10;
      }
      // Clamp within viewport vertically
      const maxTop = Math.max(margin, window.innerHeight - pillHeight - margin);
      pillTop = Math.max(margin, Math.min(pillTop, maxTop));

      // Align with left edge of ring, clamped safely inside horizontal viewport
      const maxLeft = Math.max(margin, window.innerWidth - pillWidth - margin);
      const pillLeft = Math.max(margin, Math.min(ringLeft, maxLeft));

      pill.style.left = `${pillLeft}px`;
      pill.style.top = `${pillTop}px`;
    }
  };

  const onReposition = () => {
    if (!activeSpotlight || activeSpotlight.overlay !== overlay) return;
    if (activeSpotlight.rafId !== null) return;
    activeSpotlight.rafId = window.requestAnimationFrame(() => {
      if (activeSpotlight) {
        activeSpotlight.rafId = null;
      }
      updateGeometry();
    });
  };

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(onReposition);
    resizeObserver.observe(target);
  }

  const effectiveDuration = Math.max(0, durationMs);
  const timerId =
    effectiveDuration > 0
      ? window.setTimeout(() => {
          clearHighlight();
        }, effectiveDuration)
      : null;

  activeSpotlight = {
    target,
    overlay,
    ring,
    pill,
    timerId,
    rafId: null,
    resizeObserver,
    onReposition,
  };

  window.addEventListener("scroll", onReposition, true);
  window.addEventListener("resize", onReposition);

  // Initial layout (and one follow-up frame once pill width is measured)
  updateGeometry();
  window.requestAnimationFrame(updateGeometry);
}

/** Subtle non-intrusive visual pulse when executing a click step (does NOT set spotlight attribute). */
export function flashClickFeedback(target: HTMLElement | SVGElement): void {
  ensureStyles();
  const rect = target.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const pulse = document.createElement("div");
  pulse.setAttribute("data-demo-twin-click-pulse", "true");
  Object.assign(pulse.style, {
    position: "fixed",
    left: `${rect.left - 3}px`,
    top: `${rect.top - 3}px`,
    width: `${rect.width + 6}px`,
    height: `${rect.height + 6}px`,
    borderRadius: "8px",
    border: "2px solid rgba(56, 189, 248, 0.9)",
    boxShadow: "0 0 14px rgba(56, 189, 248, 0.45)",
    pointerEvents: "none",
    zIndex: "2147483645",
    animation: "demoTwinClickRipple 380ms ease-out forwards",
  });

  (document.body || document.documentElement).appendChild(pulse);
  window.setTimeout(() => {
    pulse.remove();
  }, 400);
}

/** Toggle subtle glowing typing border on an input while Demo Twin types into it. */
export function setTypingBorder(target: HTMLElement | SVGElement, active: boolean): void {
  ensureStyles();
  if (active) {
    target.classList.add(TYPING_CLASS);
  } else {
    target.classList.remove(TYPING_CLASS);
  }
}
