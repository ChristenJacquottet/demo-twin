import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Flashcard, HubStateSnapshot } from "@demo-twin/core";
import {
  blank,
  fromRepo,
  indexNotes,
  latestQuestion,
  matchNote,
  readBank,
  serialize,
  webSource,
  type SavedNote,
} from "../cards";
import { CardEditor, ImportNotes } from "./CardEditor";
import "./cards.css";

function load(key: string) {
  try {
    const raw = key ? localStorage.getItem(key) : null;
    return { raw, cards: raw === null ? [] : readBank(raw), error: "" };
  } catch {
    return {
      cards: [] as SavedNote[],
      raw: null,
      error: "Cannot read this bank. Check browser storage before editing.",
    };
  }
}

function NoteBody({ note }: { note: SavedNote }) {
  const url = webSource(note.source);
  return (
    <>
      <h3>{note.title}</h3>
      <p>{note.answer}</p>
      {note.source && (
        <small>
          {url ? (
            <a href={url} target="_blank" rel="noopener noreferrer">
              {note.source} ↗
            </a>
          ) : (
            note.source
          )}
        </small>
      )}
    </>
  );
}

type Screen = "live" | "bank" | "editor" | "import";
interface Props {
  storageKey: string;
  state: HubStateSnapshot | null;
  askRepo: (question: string) => void;
  children: (save: (card: Flashcard) => void, ask: (q: string) => void, showEmpty: boolean) => ReactNode;
}

export function PresenterCards({ storageKey, state, askRepo, children }: Props) {
  const [bank, setBank] = useState(() => load(storageKey));
  const [screen, setScreen] = useState<Screen>("live");
  const [draft, setDraft] = useState<SavedNote>({ ...blank, id: "" });
  const [filter, setFilter] = useState("");
  const [question, setQuestion] = useState("");
  const [manual, setManual] = useState<{ text: string; after: string } | null>(null);
  const [web, setWeb] = useState<string | null>(null);
  const [error, setError] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const { cards } = bank;
  const beats = state?.pack?.script.beats ?? [];
  const event = latestQuestion(state?.recentTranscripts ?? []);
  const signature = JSON.stringify([state?.runId, event?.id]);
  const typed = manual?.after === signature ? manual.text : "";
  const [dismissed, setDismissed] = useState("");
  const query = dismissed === signature ? "" : typed || event?.text || "";
  const index = useMemo(() => indexNotes(cards), [cards]);
  const match = useMemo(() => matchNote(index, query), [index, query]);
  const current = state?.armedBeat;
  const linked = cards.filter((card) => card.beatId === current?.id && match?.id !== card.id);
  const writable = !!storageKey && !bank.error;
  const editable = screen === "bank" || screen === "live";
  const visible = cards.filter((card) =>
    [card.title, card.answer, card.source, card.aliases]
      .join(" ")
      .toLowerCase()
      .includes(filter.trim().toLowerCase())
  );

  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (event.key === storageKey || !event.key) {
        if (editable) setBank(load(storageKey));
      }
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [editable, storageKey]);
  useEffect(() => {
    if (screen === "live") scroller.current?.scrollTo(0, 0);
    setWeb(null);
  }, [screen, signature, manual, current?.id]);

  function show(next: Screen) {
    setError("");
    setScreen(next);
    setFilter("");
    setWeb(null);
  }
  function write(next: SavedNote[]) {
    try {
      if (!writable) return;
      if (localStorage.getItem(storageKey) !== bank.raw)
        throw Error("Another tab changed this bank. Cancel and review the updated cards.");
      const raw = serialize(next);
      localStorage.setItem(storageKey, raw);
      setBank({ cards: next, raw, error: "" });
      show("bank");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Check browser storage.");
    }
  }
  function cancel() {
    setBank(load(storageKey));
    show("bank");
  }
  function edit(card: SavedNote) {
    setDraft(card);
    show("editor");
  }
  function backup() {
    const url = URL.createObjectURL(new Blob([serialize(cards)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "demo-twin-cards.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function ask(text: string) {
    const q = text.trim();
    if (!q) return;
    setDismissed("");
    setManual({ text: q, after: signature });
    setQuestion("");
    setWeb(null);
    if (!matchNote(index, q)) askRepo(q);
  }
  return (
    <section className="panel panel--flashcards" aria-label="Presenter cards and live questions">
      <div className="panel__header">
        <div className="note-tabs">
          <button aria-pressed={screen === "live"} disabled={!editable} onClick={() => show("live")}>
            Live Q&amp;A{match && screen !== "live" ? " •" : ""}
          </button>
          <button
            aria-pressed={screen !== "live"}
            disabled={!editable}
            data-ui="bank-tab"
            onClick={() => show("bank")}
          >
            Card bank <span>{cards.length}</span>
          </button>
        </div>
        {editable && (
          <button
            className="mini-btn mini-btn--run"
            disabled={!writable}
            onClick={() => edit({ ...blank, id: "" })}
          >
            + New card
          </button>
        )}
      </div>
      {(error || bank.error) && (
        <div role="alert" className="note-error">
          {error || bank.error}
        </div>
      )}
      {screen === "live" && (
        <form
          className="qa-form"
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
        >
          <input
            className="qa-form__input"
            aria-label="Ask a question"
            data-ui="qa-input"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Search cards and repo…"
            maxLength={400}
          />
          <button className="qa-form__btn" type="submit" data-ui="qa-submit">
            Ask
          </button>
        </form>
      )}
      <div ref={scroller} key={screen} className="panel__scroll note-scroll">
        {screen === "editor" && (
          <CardEditor
            initial={draft}
            beats={beats}
            cancel={cancel}
            save={(card) =>
              write([
                { ...card, id: card.id || crypto.randomUUID() },
                ...cards.filter((c) => c.id !== card.id),
              ])
            }
          />
        )}
        {screen === "import" && (
          <ImportNotes
            cancel={cancel}
            save={(notes) => {
              const seen = new Set(cards.map((c) => JSON.stringify([c.title, c.answer])));
              const added = notes
                .filter((note) => {
                  const key = JSON.stringify([note.title, note.answer]);
                  if (seen.has(key)) return false;
                  seen.add(key);
                  return true;
                })
                .map((note) => ({ ...note, id: crypto.randomUUID() }));
              if (!added.length) {
                setError("All selected cards are already saved.");
                return;
              }
              write([...added, ...cards]);
            }}
          />
        )}
        {screen === "bank" && (
          <>
            <div className="note-actions">
              <button className="mini-btn" disabled={!writable} onClick={() => show("import")}>
                Import notes
              </button>
              <button className="mini-btn" disabled={!cards.length} onClick={backup}>
                Export JSON
              </button>
            </div>
            <div className="note-help">
              Saved in this browser for this demo. Export a backup before clearing site data.
            </div>
            {cards.length > 0 && (
              <input
                className="qa-form__input"
                aria-label="Find a saved card"
                placeholder="Filter by topic or source…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            )}
            {!visible.length && (
              <div className="note-help">
                {cards.length
                  ? "No saved cards match."
                  : "Add a question and draft from your repo, or import a page of notes. Link a card to a beat to see it as you present."}
              </div>
            )}
            {visible.map((note) => {
              const i = beats.findIndex((b) => b.id === note.beatId);
              return (
                <article className="saved-note" data-ui="bank-card" key={note.id}>
                  <NoteBody note={note} />
                  {note.aliases && <small>Triggers · {note.aliases}</small>}
                  {note.beatId && (
                    <small>
                      {i < 0
                        ? "Missing beat · edit to relink"
                        : "Beat " + (i + 1) + " · " + beats[i].title}
                    </small>
                  )}
                  <div className="note-actions">
                    <button className="mini-btn" onClick={() => edit(note)}>
                      Edit
                    </button>
                    <button
                      className="mini-btn mini-btn--ghost"
                      onClick={() => {
                        if (window.confirm("Delete “" + note.title + "” from this bank?"))
                          write(cards.filter((c) => c.id !== note.id));
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </article>
              );
            })}
          </>
        )}
        {screen === "live" && (
          <>
            {query && (
              <div className="question-strip" aria-live="polite" data-ui="latest-question">
                <div>
                  {typed ? "Manual" : event?.source === "meeting" ? "Meeting" : "Presenter"} ·{" "}
                  {match ? "Saved match" : "No saved match"}
                </div>
                {query}
                <div className="note-actions">
                  {match && typed && (
                    <button className="mini-btn" onClick={() => askRepo(query)}>
                      Check repo
                    </button>
                  )}
                  <button className="mini-btn mini-btn--ghost" onClick={() => setWeb(query)}>
                    Review web search
                  </button>
                  <button
                    className="mini-btn mini-btn--ghost"
                    onClick={() => {
                      setDismissed(signature);
                      setWeb(null);
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            {web !== null && (
              <div className="note-form">
                <label>
                  Review what you’ll send to Google
                  <textarea rows={2} value={web} onChange={(e) => setWeb(e.target.value)} />
                </label>
                <div className="note-actions">
                  {web.trim() && (
                    <a
                      className="mini-btn"
                      target="_blank"
                      rel="noopener noreferrer"
                      href={"https://www.google.com/search?q=" + encodeURIComponent(web.trim())}
                    >
                      Search web ↗
                    </a>
                  )}
                  <button className="mini-btn" onClick={() => setWeb(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {match && (
              <article
                className="saved-note saved-note--match"
                data-ui="matched-card"
                aria-live="polite"
              >
                <div className="note-label">Card bank · Question match</div>
                <NoteBody note={match} />
              </article>
            )}
            {linked.map((note) => (
              <article className="saved-note saved-note--beat" data-ui="linked-card" key={note.id}>
                <div className="note-label">
                  Beat {(state?.currentBeatIndex ?? 0) + 1} · {current?.title}
                </div>
                <NoteBody note={note} />
              </article>
            ))}
            {state?.flashcards.length ? (
              <div className="note-label">
                {query && state.flashcards[0].question === query ? "Repository Q&A" : "Earlier Q&A"}
              </div>
            ) : null}
            {children(
              (card) => edit({ ...fromRepo(card), id: "" }),
              ask,
              !match && !linked.length && !query
            )}
          </>
        )}
      </div>
    </section>
  );
}
