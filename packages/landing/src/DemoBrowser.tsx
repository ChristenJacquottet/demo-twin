import type { ReactNode } from "react";

interface Props {
  name: string;
  icon: ReactNode;
  toolbar: ReactNode;
  children: ReactNode;
}

export function DemoBrowser({ name, icon, toolbar, children }: Props) {
  return (
    <section className="dispatch-window" aria-label={name}>
      <div className="dispatch-tabs" aria-hidden="true">
        <span className="dispatch-dot" />
        <span className="dispatch-dot" />
        <span className="dispatch-dot" />
        <span className="dispatch-tab">
          {icon}
          {name}
        </span>
      </div>
      {toolbar}
      <div className="dispatch-content">{children}</div>
      <i aria-hidden="true" className="dispatch-glint" />
    </section>
  );
}
