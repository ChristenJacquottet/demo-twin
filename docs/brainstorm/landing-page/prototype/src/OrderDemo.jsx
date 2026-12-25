import { useEffect, useLayoutEffect, useRef, useState } from "react";

const ORDERS = [
  {
    id: "4182",
    name: "Mara Ellison",
    ship: "Monday",
    total: 184,
    status: "late",
    note: "Label not printed",
  },
  {
    id: "4185",
    name: "Theo Okafor",
    ship: "Today",
    total: 62.5,
    status: "ready",
    note: "Awaiting pickup",
  },
  {
    id: "4186",
    name: "Ines Caldera",
    ship: "Today",
    total: 248,
    status: "packing",
    note: "2 of 3 packed",
  },
  {
    id: "4179",
    name: "Jonah Whitlock",
    ship: "Yesterday",
    total: 96.4,
    status: "late",
    note: "Address check",
  },
  {
    id: "4188",
    name: "Priya Raman",
    ship: "Tomorrow",
    total: 131.75,
    status: "ready",
    note: "Boxed, labelled",
  },
];
const FILTERS = [
  ["all", "All"],
  ["late", "Late"],
  ["ready", "Ready"],
];
const CHIP = { late: "Late", ready: "Ready", packing: "Packing" };
const money = (n) => `$${n.toFixed(2)}`;
const pick = (f) => ORDERS.filter((o) => f === "all" || o.status === f);
const useIsoLayout =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

const css = `
.od-root{container-type:inline-size;width:100%}
.od-app{--row:38px;--pad:24px;position:relative;display:flex;flex-direction:column;box-sizing:border-box;height:370px;overflow:hidden;background:#fff;color:#1a1917;font-family:inherit;font-size:14px;line-height:1.25;text-align:left}
.od-app *{box-sizing:border-box}
.od-top{display:flex;align-items:center;gap:9px;flex:none;height:50px;padding:0 var(--pad);border-bottom:1px solid #ebe8e4}
.od-brand{font-size:16px;font-weight:650;letter-spacing:-.02em}
.od-site{margin-left:auto;font-size:12.5px;color:#6d6862}
.od-bar{display:flex;align-items:center;justify-content:space-between;flex:none;height:58px;padding:0 var(--pad)}
.od-title{margin:0;font-size:21px;font-weight:650;letter-spacing:-.025em;color:inherit}
.od-filters{display:flex;gap:6px}
.od-btn{display:inline-flex;align-items:center;gap:7px;height:34px;margin:0;padding:0 13px;border:1px solid #dedad5;border-radius:8px;background:#fff;color:#3b3834;font:inherit;font-size:13px;font-weight:600;cursor:pointer;transition:background .2s,color .2s,border-color .2s,transform .14s}
.od-btn:hover{background:#f7f5f3}
.od-btn:active,.od-btn.od-press{transform:scale(.94)}
.od-btn[aria-pressed=true]{background:var(--tint);border-color:var(--accent);color:var(--pressed)}
.od-btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.od-n{font-weight:500;font-variant-numeric:tabular-nums;opacity:.8}
.od-main{flex:1;min-height:0;padding:0 var(--pad)}
.od-table{width:100%;margin:0;border-collapse:collapse;border-spacing:0;table-layout:fixed}
.od-table th{height:28px;padding:0;border:0;border-bottom:1px solid #dedad5;background:none;color:#6d6862;font-size:12px;font-weight:500;text-align:left;vertical-align:middle}
.od-table td{padding:0;border:0;background:none}
.od-table .od-r{text-align:right}
.od-w1{width:84px}.od-w3{width:104px}.od-w4{width:92px}.od-w5{width:108px}
.od-c{display:flex;align-items:center;height:var(--row);overflow:hidden;border-bottom:1px solid #efece9;white-space:nowrap;font-variant-numeric:tabular-nums;transition:height .38s cubic-bezier(.3,.7,.2,1),opacity .24s,visibility .38s}
.od-r .od-c{justify-content:flex-end}
.od-who{flex-direction:column;align-items:flex-start;justify-content:center}
.od-name,.od-note{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.od-name{font-weight:600}
.od-note{height:0;font-size:12px;color:#6d6862;opacity:0;transition:height .38s,opacity .3s}
.od-some .od-c{height:54px}
.od-some .od-note{height:17px;opacity:1}
.od-app .od-out .od-c{height:0;border-width:0;opacity:0;visibility:hidden}
.od-id,.od-ship{color:#6d6862}
.od-chip{padding:3px 9px;border-radius:6px;font-size:12px;font-weight:600}
.od-late{background:#fdebe7;color:#a02f1c}
.od-ready{background:#e4f3e9;color:#1b6539}
.od-packing{background:#f1eeea;color:#57524c}
.od-foot{display:flex;align-items:center;gap:14px;flex:none;height:44px;padding:0 var(--pad);font-size:13px;color:#6d6862;font-variant-numeric:tabular-nums}
.od-foot strong{font-weight:600;color:#1a1917}
.od-cursor{position:absolute;z-index:5;left:0;top:0;width:0;height:0;pointer-events:none;transition:transform .8s cubic-bezier(.45,.05,.2,1)}
.od-arrow{position:absolute;left:-3px;top:-2px;display:block;width:30px;height:40px;max-width:none;overflow:visible;filter:drop-shadow(0 3px 5px rgba(20,24,50,.38));transform-origin:3px 2px;transition:transform .14s}
.od-down .od-arrow{transform:scale(.84)}
.od-ring{position:absolute;left:-42px;top:-42px;width:84px;height:84px;border:3px solid var(--accent);border-radius:50%;background:color-mix(in srgb, var(--accent) 16%, transparent);opacity:0;animation:od-ripple .65s ease-out both}
.od-ring+.od-ring{animation-delay:.13s;background:none}
@keyframes od-ripple{0%{transform:scale(.12);opacity:1}60%{opacity:.7}100%{transform:scale(1);opacity:0}}
.od-still *{transition:none!important}
.od-still .od-ring{animation:none;opacity:.7;transform:scale(.55)}
.od-still .od-ring+.od-ring{display:none}
@container (max-width:520px){
.od-app{--row:36px;--pad:12px;height:318px;font-size:12.5px}
.od-top{height:40px}
.od-brand{font-size:15px}
.od-site{font-size:12px}
.od-bar{height:44px}
.od-title{font-size:18px}
.od-filters{gap:5px}
.od-btn{height:32px;padding:0 9px;gap:5px;font-size:12.5px}
.od-table th{height:24px;font-size:11.5px}
.od-table .od-ship{display:none}
.od-w1{width:53px}.od-w4{width:58px}.od-w5{width:68px}
.od-chip{padding:3px 7px;font-size:11.5px}
.od-note{font-size:11.5px}
.od-foot{height:30px;gap:12px;font-size:12px}
.od-arrow{width:25px;height:33px}
}
`;

export default function OrderDemo({
  target = "all",
  phase = "idle",
  filter = "all",
  onFilter,
  reducedMotion = false,
}) {
  const app = useRef(null);
  const buttons = useRef({});
  const [pos, setPos] = useState(null);
  const engaged = phase === "move" || phase === "click" || phase === "done";
  const clicking = phase === "click";

  useIsoLayout(() => {
    const el = app.current;
    if (!el) return undefined;
    const measure = () => {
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
      setPos((p) => (p && p.x === next.x && p.y === next.y ? p : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    Object.values(buttons.current).forEach((b) => b && ro.observe(b));
    return () => ro.disconnect();
  }, [target, engaged]);

  // Run the rehearsal through the same DOM and click handlers as manual input.
  useLayoutEffect(() => {
    if (clicking) buttons.current[target]?.click();
  }, [clicking, target]);
  const shown = pick(filter);
  const sum = shown.reduce((t, o) => t + o.total, 0);

  return (
    <div className="od-root">
      <style>{css}</style>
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
                onClick={() => onFilter?.(key)}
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
            className={`od-cursor${clicking ? " od-down" : ""}`}
            style={{ transform: `translate3d(${pos.x}px,${pos.y}px,0)` }}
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
