import { useState } from "react";
import type { Beat, Flashcard } from "@demo-twin/core";
import { blank, fromRepo, limits, maxBytes, splitNotes, type Note, type SavedNote } from "../cards";
import { resolveApiUrl } from "../hooks/useVoiceEngine";

export function CardEditor({
  initial,
  beats,
  save,
  cancel,
}: {
  initial: SavedNote;
  beats: Beat[];
  save: (card: SavedNote) => void;
  cancel: () => void;
}) {
  const [card, setCard] = useState(initial);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  async function draft() {
    setLoading(true);
    try {
      const response = await fetch(resolveApiUrl("/api/cards/draft"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: card.title.trim() }),
        signal: AbortSignal.timeout(5000),
        redirect: "error",
      });
      if (!response.ok) throw Error();
      const { card: result } = (await response.json()) as { card: Flashcard | null };
      if (!result?.citations.length) {
        setMessage("No matching excerpts. Try a different question or write your own answer.");
        return;
      }
      const { answer, source } = fromRepo(result);
      setCard({ ...card, answer, source });
      setMessage("Review these local excerpts before saving.");
    } catch {
      setMessage("Could not reach the local index. You can still write your own answer.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <form
      className="note-form"
      onSubmit={(e) => {
        e.preventDefault();
        save({
          ...card,
          title: card.title.trim(),
          answer: card.answer.trim(),
          aliases: card.aliases.trim(),
          source: card.source.trim(),
        });
      }}
    >
      <h3>{initial.id ? "Edit card" : "New card"}</h3>
      <label>
        Question or cue
        <input
          autoFocus
          required
          disabled={loading}
          maxLength={limits.title}
          value={card.title}
          onChange={(e) => setCard({ ...card, title: e.target.value })}
          placeholder="How do we isolate customers?"
        />
      </label>
      <button
        type="button"
        className="mini-btn"
        disabled={loading || !card.title.trim() || !!card.answer.trim() || !!card.source.trim()}
        onClick={draft}
        title="Enter a question and leave the answer and source empty"
      >
        {loading ? "Finding excerpts…" : "Draft from repo"}
      </button>
      {message && <p role="status">{message}</p>}
      <label>
        Answer
        <textarea
          rows={5}
          required
          disabled={loading}
          maxLength={limits.answer}
          value={card.answer}
          onChange={(e) => setCard({ ...card, answer: e.target.value })}
          placeholder="What should you say?"
        />
      </label>
      <label>
        Trigger phrases <span>· comma separated</span>
        <input
          maxLength={limits.aliases}
          disabled={loading}
          value={card.aliases}
          onChange={(e) => setCard({ ...card, aliases: e.target.value })}
          placeholder="RLS, tenant isolation, customer rows"
        />
      </label>
      <label>
        Source <span>· optional</span>
        <input
          maxLength={limits.source}
          disabled={loading}
          value={card.source}
          onChange={(e) => setCard({ ...card, source: e.target.value })}
          placeholder="Appendix B, slide 12 or a URL"
        />
      </label>
      <label>
        Also show at
        <select
          value={card.beatId}
          disabled={loading}
          onChange={(e) => setCard({ ...card, beatId: e.target.value })}
        >
          <option value="">No linked beat</option>
          {card.beatId && !beats.some((b) => b.id === card.beatId) && (
            <option value={card.beatId}>Missing beat · relink</option>
          )}
          {beats.map((b, i) => (
            <option key={b.id} value={b.id}>
              {i + 1} · {b.title}
            </option>
          ))}
        </select>
      </label>
      <div className="note-actions">
        <button
          className="qa-form__btn"
          type="submit"
          disabled={loading || !card.title.trim() || !card.answer.trim()}
        >
          Save card
        </button>
        <button className="mini-btn" type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function ImportNotes({ save, cancel }: { save: (notes: Note[]) => void; cancel: () => void }) {
  const [raw, setRaw] = useState("");
  const [preview, setPreview] = useState<{ note: Note; selected: boolean }[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function suggest() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(resolveApiUrl("/api/cards/suggestions"), {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw Error();
      const { suggestions } = (await response.json()) as {
        suggestions: Pick<Note, "title" | "answer" | "source">[];
      };
      if (!suggestions.length) {
        setError("No Markdown sections found. Import a file or paste notes below.");
        return;
      }
      setPreview(suggestions.map((note) => ({ note: { ...blank, ...note }, selected: false })));
    } catch {
      setError("Unable to read the local documentation index.");
    } finally {
      setLoading(false);
    }
  }
  function parse(text: string, name: string) {
    setError("");
    try {
      const notes = splitNotes(text, name);
      if (!notes.length) throw Error("This file has no cards.");
      setPreview(notes.map((note) => ({ note, selected: true })));
    } catch (err) {
      setError(err instanceof SyntaxError ? "Invalid JSON backup." : String(err));
    }
  }
  const selected = preview.filter((item) => item.selected).map((item) => item.note);
  return (
    <div className="note-form">
      <h3>Import notes</h3>
      {preview.length ? (
        <>
          <p>Review the answers below. Only selected cards will be saved.</p>
          <div className="note-actions">
            <button
              className="mini-btn"
              onClick={() => setPreview(preview.map((p) => ({ ...p, selected: !selected.length })))}
            >
              {selected.length ? "Clear selection" : "Select all"}
            </button>
            <button className="qa-form__btn" disabled={!selected.length} onClick={() => save(selected)}>
              Save selection ({selected.length})
            </button>
          </div>
          {preview.map(({ note, selected }, i) => (
            <label className="note-preview" key={i}>
              <input
                type="checkbox"
                checked={selected}
                onChange={() =>
                  setPreview(preview.map((p, j) => (j === i ? { ...p, selected: !selected } : p)))
                }
              />
              {note.title}
              <p>{note.answer}</p>
              <span>{note.source}</span>
            </label>
          ))}
          <div className="note-actions">
            <button className="qa-form__btn" disabled={!selected.length} onClick={() => save(selected)}>
              Add {selected.length} {selected.length === 1 ? "card" : "cards"}
            </button>
            <button className="mini-btn" onClick={() => setPreview([])}>
              Back
            </button>
          </div>
        </>
      ) : (
        <>
          <button className="mini-btn mini-btn--run" disabled={loading} onClick={suggest}>
            {loading ? "Reading local docs…" : "Suggest from repo docs"}
          </button>
          <p>Choose a Markdown or text file, or restore a JSON backup. Files stay in this browser.</p>
          <input
            type="file"
            disabled={loading}
            aria-label="Choose notes"
            accept=".txt,.md,.markdown,.json"
            onChange={async (e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (!file) return;
              if (file.size > maxBytes) {
                setError("Choose a file under 512 KB.");
                return;
              }
              try {
                parse(await file.text(), file.name);
              } catch {
                setError("Could not read this file.");
              }
            }}
          />
          <label>
            Or paste your notes
            <textarea
              rows={8}
              placeholder={
                "# Question or topic\nAnswer to remember\n\nQ: Another question?\nA: Another answer"
              }
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
            />
          </label>
          <button
            className="qa-form__btn"
            disabled={!raw.trim() || loading}
            onClick={() => parse(raw, "Pasted notes")}
          >
            Preview cards
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="mini-btn" onClick={cancel}>
        Cancel
      </button>
    </div>
  );
}
