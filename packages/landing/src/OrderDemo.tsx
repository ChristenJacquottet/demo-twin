import { useLayoutEffect, useRef, useState } from "react";
import type { Phase } from "./cues";
import { FILTERS, ORDERS, pick, type Filter } from "./orders";
import "./orders.css";

const CHIP = { late: "Late", ready: "Ready", packing: "Packing" };
const money = (n: number) => `$${n.toFixed(2)}`;

interface Props {
  target: Filter;
  phase: Phase;
  hold: boolean;
  filter: Filter;
  onFilter: (filter: Filter) => void;
  reducedMotion: boolean;
}

export default function OrderDemo({
  target,
  phase,
  hold,
  filter,
  onFilter,
  reducedMotion,
}: Props) {
  const app = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const buttons = useRef<Partial<Record<Filter, HTMLButtonElement | null>>>({});
  const [pos, setPos] = useState<{ x: number; y: number; snap: boolean }>();
  const engaged = phase === "move" || phase === "click" || phase === "done";
  const clicking = phase === "click";

  useLayoutEffect(() => {
    const el = app.current;
    if (!el) return;
    const measure = (snap: boolean) => {
      const b = buttons.current[target];
      const small = el.offsetWidth <= 520;
      const next =
        engaged && b
          ? {
              x: b.offsetLeft + b.offsetWidth - 14,
              y: b.offsetTop + b.offsetHeight - 8,
            }
          : {
              x: Math.round(el.offsetWidth * 0.72),
              y: small ? 98 : el.offsetHeight - 41,
            };
      setPos((p) =>
        p && p.x === next.x && p.y === next.y ? p : { ...next, snap },
      );
    };
    measure(false);
    // A layout change moves the control itself, so stay on it without gliding.
    const ro = new ResizeObserver(() => measure(true));
    ro.observe(el);
    Object.values(buttons.current).forEach((b) => b && ro.observe(b));
    return () => ro.disconnect();
  }, [target, engaged]);

  // Hold freezes the cursor where it is. Resume finishes the same movement.
  useLayoutEffect(() => {
    if (!hold) return;
    const motion = cursor.current?.getAnimations({ subtree: true }) ?? [];
    motion.forEach((m) => m.pause());
    return () =>
      motion.forEach((m) => {
        if (m.playState === "paused") m.play();
      });
  }, [hold, pos]);

  // Run the rehearsal through the same DOM and click handlers as manual input.
  useLayoutEffect(() => {
    if (clicking) buttons.current[target]?.click();
  }, [clicking, target]);
  const shown = pick(filter);
  const sum = shown.reduce((t, o) => t + o.total, 0);

  return (
    <div className="od-root">
      <div ref={app} className={`od-app${reducedMotion ? " od-still" : ""}`}>
        <div className="od-top">
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2 3h10a9 9 0 0 1 0 18H2l6.5-9z" fill="#11100f" />
          </svg>
          <span className="od-brand">Dispatch</span>
          <span className="od-site">Harbor St warehouse</span>
        </div>

        <div className="od-bar">
          <h3 className="od-title">Orders</h3>
          <div className="od-filters" role="group" aria-label="Filter orders">
            {FILTERS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                ref={(el) => {
                  buttons.current[key] = el;
                }}
                className={`od-btn${clicking && target === key ? " od-press" : ""}`}
                aria-pressed={filter === key}
                onClick={() => onFilter(key)}
              >
                {label}
                <span className="od-n">{pick(key).length}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="od-main">
          <table className={`od-table${filter === "all" ? "" : " od-some"}`}>
            <thead>
              <tr>
                <th scope="col" className="od-w1">
                  Order
                </th>
                <th scope="col">Customer</th>
                <th scope="col" className="od-w3 od-ship">
                  Ship by
                </th>
                <th scope="col" className="od-w4 od-r">
                  Total
                </th>
                <th scope="col" className="od-w5 od-r">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {ORDERS.map((o) => {
                const out = !shown.includes(o);
                return (
                  <tr
                    key={o.id}
                    className={out ? "od-out" : undefined}
                    aria-hidden={out || undefined}
                  >
                    <td>
                      <div className="od-c od-id">#{o.id}</div>
                    </td>
                    <td>
                      <div className="od-c od-who">
                        <span className="od-name">{o.name}</span>
                        <span
                          className="od-note"
                          aria-hidden={filter === "all" || undefined}
                        >
                          {o.note}
                        </span>
                      </div>
                    </td>
                    <td className="od-ship">
                      <div className="od-c">{o.ship}</div>
                    </td>
                    <td className="od-r">
                      <div className="od-c">{money(o.total)}</div>
                    </td>
                    <td className="od-r">
                      <div className="od-c">
                        <span className={`od-chip od-${o.status}`}>
                          {CHIP[o.status]}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="od-foot" aria-live="polite">
          <strong>
            {shown.length} {filter === "all" ? "" : `${filter} `}orders
          </strong>
          <span>{money(sum)} total</span>
        </div>

        {pos && (
          <div
            ref={cursor}
            className={`od-cursor${clicking ? " od-down" : ""}`}
            style={{
              transform: `translate3d(${pos.x}px,${pos.y}px,0)`,
              transition: pos.snap ? "none" : undefined,
            }}
            aria-hidden="true"
          >
            {clicking && <span className="od-ring" />}
            {clicking && <span className="od-ring" />}
            <svg className="od-arrow" viewBox="0 0 28 38">
              <path
                d="M3 2v28l7-6.4 4.8 11 5.4-2.4-4.7-10.7 9.8-.6z"
                fill="var(--accent)"
                stroke="#fff"
                strokeWidth="2.6"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        )}
      </div>
    </div>
  );
}
