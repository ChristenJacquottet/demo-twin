import { useState } from "react";
import { TENANT_PROFILES } from "../data/mockData";
import type { AssistantMessage, TenantName } from "../types";

interface AssistantViewProps {
  tenant: TenantName;
  messages: AssistantMessage[];
  isStreaming: boolean;
  streamingText: string;
  onSubmitQuestion: (question: string) => void;
}

const STARTER_PROMPTS: Record<TenantName, string[]> = {
  "All Clients": [
    "Why did Oak & Ember TikTok CPA spike by 21%?",
    "What should we pause first to restore TikTok CPA?",
  ],
  "Oak & Ember Home": [
    "Why did Oak & Ember TikTok CPA spike by 21%?",
    "Why did Oak & Ember Meta ROAS drop from 4.2x to 3.5x?",
  ],
  "Brightline Solar": [
    "Why did Brightline Solar Google Lead CPA rise 15%?",
    "Show Oak & Ember TikTok CPA",
  ],
};

export function AssistantView({
  tenant,
  messages,
  isStreaming,
  streamingText,
  onSubmitQuestion,
}: AssistantViewProps) {
  const [draft, setDraft] = useState("");
  const profile = TENANT_PROFILES[tenant];

  const handleSubmit = (event?: React.FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || isStreaming) return;
    setDraft("");
    onSubmitQuestion(trimmed);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSubmit();
    }
  };

  const lastMessageId =
    messages.length > 0 ? messages[messages.length - 1].id : null;

  return (
    <div className="view-stack">
      <section className="page-banner">
        <div>
          <p className="eyebrow">Acme AI Analyst · Governed Grounding</p>
          <h1 className="page-title">Ask Acme</h1>
          <p className="page-description">
            Conversational root-cause analysis running under{" "}
            <strong>{tenant}</strong> row-level security.
          </p>
        </div>
        <span className="pill pill-rls">Token Scope · {profile.tenantId}</span>
      </section>

      <section className="card assistant-shell">
        <div className="assistant-scope-bar">
          <span>
            Active context: <strong>{tenant}</strong> ({profile.persona})
          </span>
          <code>{profile.rlsRule}</code>
        </div>

        <div className="assistant-thread" aria-live="polite">
          {messages.length === 0 && !isStreaming ? (
            <div className="assistant-empty">
              <h2 className="empty-state-title">
                Ask why a metric moved across your campaigns
              </h2>
              <p className="empty-state-text">
                Ask Acme streams grounded answers directly from governed
                campaign marts and enforces strict tenant isolation.
              </p>
              <div className="chip-row">
                {STARTER_PROMPTS[tenant].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="suggestion-chip"
                    data-ui="assistant-starter-chip"
                    onClick={() => onSubmitQuestion(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {messages.map((message) => {
            if (message.role === "user") {
              return (
                <div
                  key={message.id}
                  className="chat-row chat-row-user"
                  data-ui="assistant-user-message"
                >
                  <div className="chat-bubble chat-bubble-user">
                    <div className="chat-meta">
                      <span>{profile.persona}</span>
                      <span>{message.timestamp}</span>
                    </div>
                    <p>{message.content}</p>
                  </div>
                </div>
              );
            }

            if (message.isNoData) {
              return (
                <div
                  key={message.id}
                  className="chat-row chat-row-assistant"
                  data-ui="assistant-no-data"
                >
                  <div className="chat-bubble chat-bubble-nodata">
                    <div className="chat-meta">
                      <span className="nodata-label">
                        Ask Acme · Scoped Access Guard
                      </span>
                      <span>{message.timestamp}</span>
                    </div>
                    <p>{message.content}</p>
                    {message.citations && message.citations.length > 0 ? (
                      <div className="citation-row">
                        {message.citations.map((cite) => (
                          <span key={cite} className="citation-pill">
                            {cite}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            }

            const showFollowUp =
              !isStreaming &&
              message.id === lastMessageId &&
              Boolean(message.followUpText);

            return (
              <div key={message.id} className="chat-row chat-row-assistant">
                <div
                  className="chat-bubble chat-bubble-assistant"
                  data-ui="assistant-answer"
                >
                  <div className="chat-meta">
                    <span className="assistant-label">Ask Acme</span>
                    <span>{message.timestamp}</span>
                  </div>
                  <p>{message.content}</p>
                  {message.citations && message.citations.length > 0 ? (
                    <div className="citation-row">
                      {message.citations.map((cite) => (
                        <span key={cite} className="citation-pill">
                          {cite}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                {showFollowUp && message.followUpText ? (
                  <div className="follow-up-bar">
                    <span className="follow-up-label">Suggested follow-up:</span>
                    <button
                      type="button"
                      className="follow-up-chip"
                      data-ui="assistant-follow-up"
                      onClick={() => onSubmitQuestion(message.followUpText!)}
                    >
                      {message.followUpText}
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}

          {isStreaming ? (
            <div className="chat-row chat-row-assistant">
              <div
                className="chat-bubble chat-bubble-streaming"
                data-ui="assistant-streaming"
              >
                <div className="chat-meta">
                  <span className="assistant-label">
                    Ask Acme · Analyzing governed marts...
                  </span>
                  <span className="streaming-dot" aria-hidden="true" />
                </div>
                <p>
                  {streamingText || "Querying scoped campaign data..."}
                  <span className="stream-cursor" aria-hidden="true" />
                </p>
              </div>
            </div>
          ) : null}
        </div>

        <form className="assistant-composer" onSubmit={handleSubmit}>
          <label htmlFor="assistant-composer-input" className="field-label">
            Ask Acme assistant
          </label>
          <div className="composer-row">
            <textarea
              id="assistant-composer-input"
              className="composer-textarea"
              data-ui="assistant-composer-input"
              rows={2}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask why metrics changed..."
            />
            <button
              type="submit"
              className="btn btn-primary composer-submit"
              data-ui="assistant-submit"
              disabled={isStreaming}
            >
              Send
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
