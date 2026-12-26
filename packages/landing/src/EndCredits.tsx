import { ArrowUpRight, Cursor } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import "./endCredits.css";

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );
}
export function TwinLogo() {
  return (
    <div className="dt-logo">
      <svg width="34" height="30" viewBox="0 0 35 30" aria-hidden="true">
        <path
          d="M2 3L18 15 2 27M16 3L32 15 16 27"
          fill="none"
          stroke="currentColor"
          strokeWidth="5"
        />
      </svg>
      Demo Twin
    </div>
  );
}
const code = "https://github.com/ChristenJacquottet/demo-twin";

interface FooterProps {
  onReplay: () => void;
  onTry: () => void;
}

export function RehearsalFooter({ onReplay, onTry }: FooterProps) {
  return (
    <footer className="dt-end" aria-label="Demo Twin">
      <div className="dt-imprint">
        <div className="dt-byline">
          <a href="#rehearsal">
            <TwinLogo />
          </a>
          <p>A second pair of hands for your live browser demo.</p>
        </div>
        <div className="dt-directory">
          <span>Rehearsal</span>
          <button onClick={onReplay}>Replay the demo</button>
          <button onClick={onTry}>Write a cue</button>
          <External href={code + "#how-it-works"}>How it works</External>
        </div>
        <div className="dt-directory">
          <span>Resources</span>
          <External href={code + "#quickstart"}>Quickstart</External>
          <External href={code + "#bring-your-own-demo"}>
            Bring your own demo
          </External>
          <External href={code}>GitHub</External>
        </div>
        <a className="dt-return" href="#rehearsal">
          Back to top
          <svg
            viewBox="0 0 112 42"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 8Q66 1 101 6M17 14Q56 9 95 10" />
            <path d="M80 32Q115 44 107 13L100 23M107 13l5 8" />
          </svg>
          <Cursor size={23} weight="fill" aria-hidden="true" />
        </a>
      </div>
      <div className="dt-fine">
        <span>© 2026 Demo Twin</span>
        <span>Simulated voice · Microphone off</span>
      </div>
    </footer>
  );
}
