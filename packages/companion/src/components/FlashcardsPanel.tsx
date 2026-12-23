import { useState } from "react";
import { PresenterCards } from "./PresenterCards";
import { bankKey } from "../cards";
import type { HubStateSnapshot, Citation, Flashcard, SpokenReplyEvent } from "@demo-twin/core";

interface FlashcardsPanelProps {
  state: HubStateSnapshot | null;
  flashcards: Flashcard[];
  lastSpokenReply: SpokenReplyEvent | null;
  isSpeaking: boolean;
  onAskQa: (question: string) => void;
  onSpeakAloud: (text: string) => void;
  onBargeIn: () => void;
}

function getSourceMeta(source: Flashcard["source"]): { label: string; cls: string } {
  switch (source) {
    case "meeting":
      return { label: "MEETING", cls: "src-badge--meeting" };
    case "mic":
      return { label: "MIC", cls: "src-badge--mic" };
    case "voice_command":
      return { label: "HEY TWIN", cls: "src-badge--twin" };
    case "manual":
      return { label: "MANUAL", cls: "src-badge--manual" };
  }
}

function getReplyReasonLabel(reason: SpokenReplyEvent["reason"]): string {
  switch (reason) {
    case "blanking_assist":
      return "BLANKING ASSIST";
    case "hey_twin_qa":
      return "HEY TWIN Q&A";
    case "hey_twin_command":
      return "COMMAND ACK";
  }
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

interface CitationItemProps {
  citation: Citation;
}

function CitationItem({ citation }: CitationItemProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const refText = `${citation.filePath}:${citation.lineStart}-${citation.lineEnd}`;

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(refText)
        .then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        })
        .catch(() => {});
    }
  };

  return (
    <div className={`citation ${expanded ? "citation--expanded" : ""}`}>
      <button
        type="button"
        className="citation__header"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        title="Click to inspect cited code/doc snippet"
      >
        <code className="citation__ref">{refText}</code>
        {citation.heading && <span className="citation__heading">{citation.heading}</span>}
        <span className="citation__chevron">{expanded ? "▾" : "▸"}</span>
      </button>
      {expanded && (
        <div className="citation__body">
          <p className="citation__snippet">{citation.snippet}</p>
          <div className="citation__footer">
            <button type="button" className="mini-btn mini-btn--ghost" onClick={handleCopy}>
              {copied ? "Copied ✓" : "Copy path:lines"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function FlashcardsPanel({
  state,
  flashcards,
  lastSpokenReply,
  isSpeaking,
  onAskQa,
  onSpeakAloud,
  onBargeIn,
}: FlashcardsPanelProps) {
  const key = bankKey(state?.pack);
  return (
    <PresenterCards key={key} storageKey={key} state={state} askRepo={onAskQa}>
      {(saveCard, ask, showEmpty) => (
        <>
          {lastSpokenReply && (
            <div className="spoken-banner" data-ui="spoken-reply-banner">
              <div className="spoken-banner__top">
                <span className="spoken-banner__tag">{getReplyReasonLabel(lastSpokenReply.reason)}</span>
                <div className="spoken-banner__actions">
                  {isSpeaking ? (
                    <button type="button" className="mini-btn mini-btn--danger" onClick={onBargeIn}>
                      ■ Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="mini-btn mini-btn--ghost"
                      onClick={() => onSpeakAloud(lastSpokenReply.text)}
                    >
                      🔊 Replay
                    </button>
                  )}
                </div>
              </div>
              <p className="spoken-banner__text">{lastSpokenReply.text}</p>
            </div>
          )}

          {flashcards.length === 0 ? (
            showEmpty && (
              <div className="empty-state">
                <div className="empty-state__title">Get ready for questions</div>
                <p className="empty-state__desc">
                  Prepare answers in <strong>Card bank</strong> or ask about this repo. Use the Meeting
                  simulator to try an audience question.
                </p>
                <div className="empty-prompts">
                  <button
                    type="button"
                    className="chip chip--qa"
                    onClick={() => ask("How does row-level security work?")}
                  >
                    Try: How does row-level security work?
                  </button>
                  <button
                    type="button"
                    className="chip chip--qa"
                    onClick={() => ask("What happens when a tenant has no data?")}
                  >
                    Try: What happens when a tenant has no data?
                  </button>
                </div>
              </div>
            )
          ) : (
            <div className="flashcard-stack">
              {flashcards.map((card, idx) => {
                const src = getSourceMeta(card.source);
                const speakText = card.spokenSummary?.trim() || card.answerBullets.slice(0, 2).join(" ");

                return (
                  <article
                    key={card.id}
                    data-ui="flashcard-item"
                    data-source={card.source}
                    className={`flashcard ${idx === 0 ? "flashcard--latest" : ""}`}
                  >
                    <div className="flashcard__top">
                      <div className="flashcard__badges">
                        <span className={`src-badge ${src.cls}`}>{src.label}</span>
                        <span
                          className="conf-pill conf-pill--med"
                          title="Check the cited excerpts before presenting an answer"
                        >
                          {card.citations.length} {card.citations.length === 1 ? "excerpt" : "excerpts"}
                        </span>
                        <span className="flashcard__time">{formatTime(card.createdAt)}</span>
                      </div>

                      <button
                        type="button"
                        className="speak-btn"
                        onClick={() => onSpeakAloud(speakText)}
                        title="Read concise summary aloud via Twin voice"
                      >
                        🔊 Speak Aloud
                      </button>
                    </div>

                    {card.citations.length > 0 && (
                      <button className="mini-btn" onClick={() => saveCard(card)}>
                        Save to bank
                      </button>
                    )}
                    <h3 className="flashcard__question">{card.question}</h3>

                    {card.answerBullets.length > 0 && (
                      <ul className="flashcard__bullets">
                        {card.answerBullets.map((bullet, bIdx) => (
                          <li key={`${card.id}_b_${bIdx}`}>{bullet}</li>
                        ))}
                      </ul>
                    )}

                    {card.citations.length > 0 && (
                      <div className="flashcard__citations">
                        <div className="flashcard__citations-label">
                          Citations ({card.citations.length})
                        </div>
                        <div className="citation-list">
                          {card.citations.map((cit, cIdx) => (
                            <CitationItem
                              key={`${cit.filePath}:${cit.lineStart}:${cIdx}`}
                              citation={cit}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </PresenterCards>
  );
}
