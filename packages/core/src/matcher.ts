import type { Beat, UIFunction } from "./schemas.js";

/** Normalize text for reliable matching across punctuation & casing. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "is",
  "are",
  "was",
  "were",
  "be",
  "to",
  "of",
  "in",
  "on",
  "for",
  "with",
  "at",
  "by",
  "from",
  "this",
  "that",
  "it",
  "we",
  "i",
  "you",
  "our",
  "lets",
  "let",
  "just",
  "now",
  "here",
  "there",
  "so",
  "can",
  "go",
  "ahead",
  "going",
]);

export function tokenizeContent(text: string): string[] {
  return normalizeText(text)
    .split(" ")
    .filter((tok) => tok.length > 1 && !STOP_WORDS.has(tok));
}

/** Wake phrase regex tolerant of common STT transcriptions ("Hey Twin", "H2N", "Hey 2N", "Hey Twinn"). */
const WAKE_PHRASE_RE = /\b(?:hey|hi|ok|okay)?\s*(?:twin|twinn|twen|h2n|2n|a\s+twin)\b[,:\s-]*(.*)$/i;

const EXPLICIT_WAKE_RE = /^(?:hey|hi|ok|okay)\s+(?:twin|twinn|twen|h2n|2n)\b[,:\s-]*(.*)$/i;

const STANDALONE_H2N_RE = /^\s*(?:hey\s+)?h2n\b[,:\s-]*(.*)$/i;

export type DirectCommand =
  | { kind: "hold"; raw: string }
  | { kind: "resume"; raw: string }
  | { kind: "mute"; raw: string }
  | { kind: "unmute"; raw: string }
  | { kind: "skip"; raw: string }
  | { kind: "next"; raw: string }
  | { kind: "jump"; targetQuery: string; raw: string }
  | { kind: "fill"; payload: string; raw: string }
  | { kind: "highlight"; targetQuery: string; raw: string }
  | { kind: "clear_highlight"; raw: string }
  | { kind: "help_blanking"; question: string; raw: string }
  | { kind: "spoken_qa"; question: string; raw: string }
  | { kind: "invoke_function"; functionId: string; args: Record<string, string>; raw: string };

export function parseWakeCommand(rawText: string, functions: UIFunction[] = []): DirectCommand | null {
  const trimmed = rawText.trim();
  const explicit = EXPLICIT_WAKE_RE.exec(trimmed) ?? STANDALONE_H2N_RE.exec(trimmed);
  if (!explicit) {
    // Also allow unmistakable physical-equivalent stop commands even without "hey twin"
    const norm = normalizeText(trimmed);
    if (
      norm === "twin hold" ||
      norm === "twin stop" ||
      norm === "demo twin stop" ||
      norm === "demo twin hold"
    ) {
      return { kind: "hold", raw: rawText };
    }
    return null;
  }

  const body = (explicit[1] ?? "").trim();
  const normBody = normalizeText(body);

  if (!normBody) {
    return {
      kind: "help_blanking",
      question: "Summarize the current screen and next beat",
      raw: rawText,
    };
  }

  // A request to stop takes precedence over any other words in this turn.
  if (/^(?:hold|stop|pause|wait|freeze|cancel|abort)\b/.test(normBody)) {
    return { kind: "hold", raw: rawText };
  }
  if (unsafeClause(body) && !/^skip(?: this| beat)?$/.test(normBody)) return null;
  if (/^(?:run that|submit that|do it)\b/.test(normBody)) return null;
  if (
    body.includes("?") &&
    !/^(?:type|fill|enter|write|put in|explain|tell|what|why|how|im blanking)\b/.test(normBody)
  )
    return null;
  if (/^(?:resume|continue|unpause|go again)\b/.test(normBody)) {
    return { kind: "resume", raw: rawText };
  }
  if (/^(?:mute|be quiet|silence|shush|quiet mode)\b/.test(normBody)) {
    return { kind: "mute", raw: rawText };
  }
  if (/^(?:unmute|speak again|voice on)\b/.test(normBody)) {
    return { kind: "unmute", raw: rawText };
  }
  if (/^(?:skip|skip this|skip beat)\b/.test(normBody)) {
    return { kind: "skip", raw: rawText };
  }
  if (/^(?:next|run next|next beat|next step)$/.test(normBody)) {
    return { kind: "next", raw: rawText };
  }
  if (/^(?:clear highlight|remove highlight|hide spotlight|clear spotlight)\b/.test(normBody)) {
    return { kind: "clear_highlight", raw: rawText };
  }

  // Jump / go to scene or beat
  const jumpMatch = /^(?:jump to|go to|switch to|move to|open)\s+(.+)$/i.exec(body);
  if (jumpMatch) {
    return { kind: "jump", targetQuery: jumpMatch[1].trim(), raw: rawText };
  }

  // Explicit fill / type dictation
  const fillMatch =
    /^(?:type|fill|fill in|enter|write|put in)(?:\s+(?:in|this|the\s+field|it))?(?:\s+with)?\s+(.+)$/i.exec(
      body
    );
  if (fillMatch) {
    const payload = fillMatch[1].trim().replace(/^["']|["']$/g, "");
    return { kind: "fill", payload, raw: rawText };
  }

  // Highlight / spotlight
  const highlightMatch = /^(?:highlight|spotlight|point to|point out|focus on)\s+(.+)$/i.exec(body);
  if (highlightMatch) {
    return { kind: "highlight", targetQuery: highlightMatch[1].trim(), raw: rawText };
  }

  // Blanking / co-presenter spoken rescue
  if (
    /\b(?:blanking|help me out|remind me|save me|take over talking|what should i say|jump in)\b/i.test(
      body
    )
  ) {
    return { kind: "help_blanking", question: body, raw: rawText };
  }

  // Spoken explanation / Q&A aloud
  if (
    /^(?:explain|tell us|tell them|what is|what does|how does|why did|walk us through|answer|describe|summarize)\b/i.test(
      body
    ) ||
    body.endsWith("?")
  ) {
    return { kind: "spoken_qa", question: body, raw: rawText };
  }

  // An exact label or a unique enum selection is a capability. A few
  // overlapping description words are insufficient to authorize a click.
  const choice = /^(?:filter|select|choose|show only)\s+(.+)$/.exec(normBody);
  if (choice) {
    const matches = functions.flatMap((fn) => {
      if (fn.steps.length !== 1 || fn.steps[0].op !== "select") return [];
      return fn.parameters.flatMap((p) =>
        (p.enumValues ?? [])
          .filter(
            (v) =>
              (" " + choice[1]).endsWith(" " + normalizeText(v)) &&
              choice[1]
                .slice(0, -normalizeText(v).length)
                .split(" ")
                .every(
                  (t) =>
                    !t ||
                    ["to", "by", "only", "the"].includes(t) ||
                    tokenizeContent(fn.name + " " + fn.id + " " + p.name).includes(t)
                )
          )
          .map((v) => ({ functionId: fn.id, args: { [p.name]: v } }))
      );
    });
    if (matches.length === 1) return { kind: "invoke_function", ...matches[0], raw: rawText };
    return null;
  }
  if (/^(?:click|press|tap) /.test(normBody)) {
    const label = normBody.replace(/^(?:click|press|tap) /, "");
    const matches = functions.filter(
      (f) =>
        f.steps.length === 1 &&
        f.steps[0].op === "click" &&
        normalizeText(f.name).replace(/^click /, "") === label
    );
    if (matches.length !== 1) return null;
    return { kind: "invoke_function", functionId: matches[0].id, args: {}, raw: rawText };
  }

  // Fallback: treat direct "Hey Twin ..." as a spoken assistant question
  return { kind: "spoken_qa", question: body, raw: rawText };
}

/** Fuzzy-match a direct command body to a registered UIFunction. */
export function matchFunctionByText(
  text: string,
  functions: UIFunction[]
): { fn: UIFunction; score: number; args: Record<string, string> } | null {
  const inputTokens = new Set(tokenizeContent(text));
  if (inputTokens.size === 0 || functions.length === 0) return null;

  let best: { fn: UIFunction; score: number; args: Record<string, string> } | null = null;

  for (const fn of functions) {
    const fnTokens = new Set(
      tokenizeContent(`${fn.id.replace(/[_-]/g, " ")} ${fn.name} ${fn.description}`)
    );
    if (fnTokens.size === 0) continue;

    let overlap = 0;
    for (const tok of inputTokens) {
      if (fnTokens.has(tok)) overlap++;
    }

    // Score favors matching most of the command's meaningful words
    const precision = overlap / inputTokens.size;
    const recall = overlap / Math.min(fnTokens.size, 6);
    const score = precision * 0.65 + recall * 0.35;

    // Extract enum arguments if present in the utterance
    const args: Record<string, string> = {};
    const norm = normalizeText(text);
    for (const p of fn.parameters) {
      if (p.enumValues && p.enumValues.length > 0) {
        for (const ev of p.enumValues) {
          if (norm.includes(normalizeText(ev))) {
            args[p.name] = ev;
            break;
          }
        }
      }
    }

    if (!best || score > best.score) {
      best = { fn, score, args };
    }
  }

  return best;
}

/** Negative / adversarial filters that must block automatic armed-beat execution. */
const NEGATION_PATTERNS = [
  /\b(?:don'?t|do not|won'?t|will not|never|not going to|aren'?t going to|shouldn'?t|avoid|without)\s+(?:\w+\s+){0,4}/i,
  /\b(?:instead of|rather than|not yet|skip)\b/i,
];

const FUTURE_OR_PAST_META_PATTERNS = [
  /\b(?:was|were)\s+(?:going\s+to|gonna|planning\s+to|about\s+to)\b/i,
  /\b(?:but|actually)\s+(?:first|let['’]?s|we should|instead|before)\b/i,
  /\b(?:later|eventually|in a minute|in a moment|soon|after this|next up|next we'?ll|in the next scene|before we|earlier we|already showed|last time)\b/i,
  /\b(?:if someone says|for example|imagine saying|you could say|suppose we|as an example|hypothetically|someone asked)\b/i,
];

const QUOTED_SPEECH_PATTERN = /["“][^"”]{4,}["”]|(?:^|\s)['‘].{4,}['’](?=\s|[.,!?]|$)/;

function unsafeClause(raw: string): boolean {
  const text = raw.replace(/’/g, "'");
  return (
    NEGATION_PATTERNS.some((re) => re.test(text)) ||
    FUTURE_OR_PAST_META_PATTERNS.some((re) => re.test(text)) ||
    /\b(?:no|not|neither|never|wouldn't|couldn't|can't|cannot|actually wait|scratch that|ignore that|hold on|maybe|perhaps|might|unless|if|until|tomorrow|yesterday|next (?:week|month|time|year)|(?:actually|but) (?:stop|wait|hold|pause|cancel)|said|suggested|already)\b/i.test(
      text
    )
  );
}

export interface BeatMatchResult {
  matched: boolean;
  confidence: number;
  matchedPhrase?: string;
  rejectedReason?: string;
}

/**
 * Compare presenter narration against the currently armed beat.
 * Rejects common negations, quotes and future references before scoring.
 */
export function matchArmedBeat(
  rawText: string,
  armedBeat: Beat | null,
  isFinal = true
): BeatMatchResult {
  if (!armedBeat) {
    return { matched: false, confidence: 0, rejectedReason: "no_armed_beat" };
  }
  if (armedBeat.triggerMode !== "auto") {
    return { matched: false, confidence: 0, rejectedReason: "beat_not_auto" };
  }
  if (!isFinal) {
    return { matched: false, confidence: 0, rejectedReason: "partial_transcript" };
  }
  if (armedBeat.triggerPhrases.length === 0) {
    return { matched: false, confidence: 0, rejectedReason: "no_trigger_phrases" };
  }

  // Allow a positive second clause only after an explicit "instead of …, let's …" pivot.
  const trimmed = rawText.trim().replace(/^instead of [^,]+,\s*(?=let['’]s\s)/i, "");
  if (trimmed.length < 6) {
    return { matched: false, confidence: 0, rejectedReason: "too_short" };
  }

  // Reject questions directed at audience / presenter (questions shouldn't accidentally fire beats unless explicitly in triggerPhrases)
  const normInput = normalizeText(trimmed);
  if (
    trimmed.includes("?") ||
    /^(?:should|could|would|can|what if|why|do we|is it|did we)\b/.test(normInput) ||
    /\b(?:hey|hi|okay|ok)\s+(?:twin|twinn|twen|2n|h2n)\b|\bh2n\b/i.test(trimmed)
  ) {
    return { matched: false, confidence: 0, rejectedReason: "question_or_command" };
  }

  // Guard 1: Quoted speech
  if (QUOTED_SPEECH_PATTERN.test(trimmed)) {
    return { matched: false, confidence: 0, rejectedReason: "quoted_speech" };
  }

  // Guard 2: Negations
  for (const re of NEGATION_PATTERNS) {
    if (re.test(trimmed)) {
      return { matched: false, confidence: 0, rejectedReason: "negation" };
    }
  }

  // Guard 3: Future/past meta references
  for (const re of FUTURE_OR_PAST_META_PATTERNS) {
    if (re.test(trimmed)) {
      return { matched: false, confidence: 0, rejectedReason: "future_or_meta_reference" };
    }
  }

  if (unsafeClause(trimmed)) return { matched: false, confidence: 0, rejectedReason: "unsafe_clause" };

  // Guard 4: Do not fire armed beat if wake word was spoken
  if (WAKE_PHRASE_RE.test(trimmed) && EXPLICIT_WAKE_RE.test(trimmed)) {
    return { matched: false, confidence: 0, rejectedReason: "wake_command" };
  }

  const inputTokens = tokenizeContent(trimmed);
  const inputSet = new Set(inputTokens);
  if (inputSet.size === 0) {
    return { matched: false, confidence: 0, rejectedReason: "no_content_tokens" };
  }

  // Require the presenter to start the cue. A keyword buried in a story
  // about the script should not be treated as a request to act.
  const lead = (value: string) =>
    tokenizeContent(value).find(
      (token) => !["ok", "okay", "ill", "well", "please", "alright"].includes(token)
    );
  const first = lead(trimmed);
  let bestConfidence = 0;
  let bestPhrase: string | undefined;

  for (const phrase of armedBeat.triggerPhrases) {
    const normPhrase = normalizeText(phrase);
    if (!normPhrase) continue;
    const expected = lead(phrase);
    if (
      !first ||
      !expected ||
      !(
        first === expected ||
        first === expected + "ing" ||
        (expected.length >= 4 && first.startsWith(expected.slice(0, 5)))
      )
    )
      continue;

    // Exact substring match of full trigger phrase
    if ((" " + normInput + " ").includes(" " + normPhrase + " ")) {
      return { matched: true, confidence: 1.0, matchedPhrase: phrase };
    }

    const phraseTokens = tokenizeContent(phrase);
    if (phraseTokens.length === 0) continue;

    let hits = 0;
    for (const pt of phraseTokens) {
      if (inputSet.has(pt)) {
        hits++;
      } else if (pt === expected && first === expected + "ing") {
        // Match the same inflection admitted by the opening-verb guard.
        // Short verbs such as "ask" do not qualify for prefix matching.
        hits += 0.85;
      } else {
        // Allow simple stem prefix match (e.g., "drilling" ~ "drill", "filters" ~ "filter", "alerts" ~ "alert")
        for (const it of inputSet) {
          if (
            pt.length >= 4 &&
            it.length >= 4 &&
            (it.startsWith(pt.slice(0, Math.min(pt.length, 5))) ||
              pt.startsWith(it.slice(0, Math.min(it.length, 5))))
          ) {
            hits += 0.85;
            break;
          }
        }
      }
    }

    const phraseCoverage = hits / phraseTokens.length;
    if (phraseCoverage > bestConfidence) {
      bestConfidence = phraseCoverage;
      bestPhrase = phrase;
    }
  }

  // Keep the benchmark threshold separate from the intent guards.
  if (bestConfidence >= 0.72) {
    return {
      matched: true,
      confidence: Math.min(1, Number(bestConfidence.toFixed(3))),
      matchedPhrase: bestPhrase,
    };
  }

  return {
    matched: false,
    confidence: Number(bestConfidence.toFixed(3)),
    matchedPhrase: bestPhrase,
    rejectedReason: "below_threshold",
  };
}

const QUESTION_STARTERS =
  /\b(?:how does|how do|how is|how are|what is|what are|what happens|why does|why did|can you explain|could you explain|does this|do you|where is|where does|which)\b/i;

/** Detect whether a transcript utterance contains a technical question suitable for a live Q&A flashcard. */
export function detectQuestion(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (trimmed.length < 12) return null;

  // Don't treat trivial filler questions as technical Q&A
  const norm = normalizeText(trimmed);
  if (
    /^(?:can you hear me|can everyone see my screen|does that make sense|any questions|ready|sound good|right|okay)$/.test(
      norm
    )
  ) {
    return null;
  }

  const tokens = tokenizeContent(trimmed);
  if (tokens.length < 2) return null;

  if (trimmed.endsWith("?") || QUESTION_STARTERS.test(trimmed)) {
    // Extract the question clause if embedded after a lead-in like "Quick question, how does RLS work?"
    const match = QUESTION_STARTERS.exec(trimmed);
    if (match && match.index > 0) {
      return trimmed.slice(match.index).trim();
    }
    return trimmed;
  }

  return null;
}
