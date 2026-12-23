import type { DemoPack, Flashcard, TranscriptEvent } from "@demo-twin/core";
import { detectQuestion } from "@demo-twin/core/matcher";

export interface Note {
  title: string;
  answer: string;
  aliases: string;
  source: string;
  beatId: string;
}
export type SavedNote = Note & { id: string };
export const blank: Note = { title: "", answer: "", aliases: "", source: "", beatId: "" };
export const limits = { title: 240, answer: 4000, aliases: 600, source: 500, beatId: 256 };
export const maxBytes = 512 * 1024;
export const maxCards = 250;

export function bankKey(pack: DemoPack | null | undefined) {
  if (!pack) return "";
  const target = pack.targetUrl || pack.script.targetUrl;
  let origin = "";
  try {
    if (target) origin = new URL(target).origin;
  } catch {
    return "";
  }
  return "demo-twin:cards:v1:" + JSON.stringify([pack.packId, pack.script.demoId, origin]);
}

export function fromRepo(card: Flashcard): Note {
  return {
    ...blank,
    title: card.question.slice(0, limits.title),
    answer: card.answerBullets.join("\n").slice(0, limits.answer),
    source: card.citations
      .map((c) => c.filePath + ":" + c.lineStart + "-" + c.lineEnd)
      .join(" · ")
      .slice(0, limits.source),
  };
}

export function webSource(label: string) {
  try {
    const url = new URL(label);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    /* A filename or a freeform reference. */
  }
  return null;
}

function validateNote(value: unknown): Note {
  if (!value || typeof value !== "object") throw Error("Invalid card.");
  const note = { ...blank };
  for (const key of Object.keys(limits) as (keyof Note)[]) {
    const field = (value as Note)[key];
    if (typeof field !== "string" || field.length > limits[key])
      throw Error("Check the " + key + " field. Limit " + limits[key] + " characters.");
    note[key] = field.trim();
  }
  if (!note.title || !note.answer) throw Error("Every card needs a title and an answer.");
  return note;
}

function checkSize(raw: string) {
  if (new TextEncoder().encode(raw).length > maxBytes)
    throw Error("Use a smaller bank or file (512 KB maximum).");
}
export function readBank(raw: string): SavedNote[] {
  checkSize(raw);
  const data = JSON.parse(raw);
  if (data?.version !== 1 || !Array.isArray(data.cards) || data.cards.length > maxCards)
    throw Error("Use a Demo Twin card backup with up to 250 cards.");
  const ids = new Set<string>();
  return data.cards.map((item: unknown) => {
    const note = validateNote(item);
    const { id } = item as SavedNote;
    if (typeof id !== "string" || !id || id.length > 100 || ids.has(id))
      throw Error("Invalid or duplicate card ID.");
    ids.add(id);
    return { ...note, id };
  });
}
export function serialize(cards: SavedNote[]) {
  const raw = JSON.stringify({ version: 1, cards });
  readBank(raw);
  return raw;
}

// Only the reviewed sections are saved. File and line stay attached to each one.
export function splitNotes(raw: string, name: string): Note[] {
  checkSize(raw);
  if (name.toLowerCase().endsWith(".json")) return readBank(raw).map(validateNote);
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const header = /^\s*(?:#{1,6}\s+|Q(?:uestion)?\s*:\s*)/i;
  const structured = lines.some((line) => header.test(line));
  const notes: Note[] = [];
  let start = 0,
    block: string[] = [];
  const flush = () => {
    if (!block.length) return;
    const first = block[0].replace(header, "").trim();
    const body = block
      .slice(1)
      .join("\n")
      .trim()
      .replace(/^A(?:nswer)?\s*:\s*/i, "");
    if (first && (body || !structured)) {
      notes.push(
        validateNote({
          ...blank,
          title: body ? first : first.slice(0, 72),
          answer: body || first,
          source: name + ":" + (start + 1),
        })
      );
    }
    block = [];
  };
  lines.forEach((line, i) => {
    if (header.test(line) || (!structured && !line.trim())) flush();
    if (!block.length) {
      if (!line.trim() || (structured && !header.test(line))) return;
      start = i;
    }
    block.push(line);
  });
  flush();
  if (!notes.length) throw Error("Add an answer below each heading or question.");
  if (notes.length > maxCards) throw Error("Import up to 250 cards at a time.");
  return notes;
}

export function latestQuestion(events: TranscriptEvent[]) {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.isFinal && (event.text.trim().endsWith("?") || detectQuestion(event.text))) return event;
  }
}

const filler = new Set(
  "a an and are as at be but by can could did do does for from how i if in is it its just let like me my of on or our please so that the their them this to us we what when where which who why will with would you your work works about have there any tell see one get go look make sure only own".split(
    " "
  )
);
function terms(raw: string) {
  return [
    ...new Set(
      raw
        .toLowerCase()
        .replace(/\brow[- ]level security\b/g, "rls")
        .replace(/\bdownload(?:ing|s|ed)?\b/g, "export")
        .replace(/\b(logs|exports|rows|reports|customers|tenants|records|organizations)\b/g, (word) =>
          word.slice(0, -1)
        )
        .replace(/['’]s\b/g, "")
        .match(/[\p{L}\p{N}]+/gu)
        ?.filter((word) => !filler.has(word)) ?? []
    ),
  ];
}
export function indexNotes(cards: SavedNote[]) {
  return cards.map((card) => ({
    card,
    title: terms(card.title),
    aliases: card.aliases
      .split(",")
      .map(terms)
      .filter((t) => t.length),
    body: new Set(terms(card.answer)),
  }));
}

// Explicit trigger phrases outrank incidental answer text. Prefer silence on ties.
export function matchNote(index: ReturnType<typeof indexNotes>, question: string) {
  const words = terms(question);
  if (!words.length) return null;
  const ranked = index
    .map(({ card, title, aliases, body }) => {
      const phrases = [title, ...aliases];
      const hits = words.filter((w) => phrases.some((p) => p.includes(w)));
      const exact = phrases.some(
        (p, i) =>
          p.length > 0 &&
          p.every((w) => words.includes(w)) &&
          (i > 0 || p.length >= 2 || words.length === 1)
      );
      const bodyHits = words.filter((w) => !hits.includes(w) && body.has(w));
      const acronym = hits.some(
        (w) => w.length > 1 && card.title.split(/[^\p{L}\p{N}]+/u).includes(w.toUpperCase())
      );
      const strong =
        exact ||
        acronym ||
        hits.length >= 2 ||
        (hits.length === 1 && bodyHits.length > 0 && words.length <= 4);
      return {
        card,
        score: strong
          ? Number(exact) * 6 + hits.length * 3 + Number(acronym) * 2 + Math.min(2, bodyHits.length)
          : 0,
      };
    })
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.score && ranked[0].score !== ranked[1]?.score ? ranked[0].card : null;
}
