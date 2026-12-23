# Demo Twin

**Product and engineering specification · v1.0 (Cross-Platform Sprint Edition) · December 11, 2026**

Demo Twin is a cross-platform (Windows & macOS) voice-driven co-presenter and reusable demo automation engine. **Point it at any web app repo, and it builds the typed UI functions, happy-path demo script, and live Q&A knowledge base** — so it can type, click, spotlight UI, answer "Hey Twin" aloud, and pop up repo-grounded cheat-sheet flashcards while you present.

Repository · [ChristenJacquottet/demo-twin](https://github.com/ChristenJacquottet/demo-twin)

> **Status.** This is the design target. In the current build the Hub does not issue live OpenAI Realtime credentials, the extension drives the top document of one attached tab, and paid text calls default to a $0 limit. See the [README](README.md) for what runs today.

---

## 1. Product promise & core mental model

Inspired by OpenAI's Realtime UI tool-calling pattern, Demo Twin turns *any* demo repository into a voice- and agent-drivable surface without forcing presenters to hard-code throwaway "fill-in-the-blank" buttons into their apps.

One shared artifact — the **Demo Pack** (`.demo-twin/`) — powers two workflows:
1. **Live Co-Presenter Mode:** Attach the Chrome extension to any open tab (deployed Vercel app or `localhost`). Speak naturally while Demo Twin silently types pre-baked payloads, clicks verified targets, and spotlights UI elements. Say **"Hey Twin…"** to direct it mid-demo or invite a spoken reply, while your second monitor shows live transcripts and auto-generated **Q&A cheat-sheet flashcards** grounded in your repo.
2. **Agent / Video Runner Mode:** Expose the exact same generated UI functions and demo script via **MCP Server + Agent Skill + Playwright CLI** so coding agents (Codex, Claude, Antigravity) can dry-run verify every selector or export timed action/narration timelines for Screen Studio / Remotion / ElevenLabs tutorial videos and sizzle reels.

| Decision | v1 Default (Cross-Platform) | v2 Roadmap |
| --- | --- | --- |
| Platforms | **Windows & macOS** (Node/TypeScript hub + Chrome MV3 + browser Companion UI) | Optional native desktop/PowerPoint computer-use driver |
| Browser attachment | **Chrome Extension (MV3)** for live presenting on any Vercel/`localhost` tab + **Playwright driver** for dry-run verification & agent video runs | Multi-profile automated login & broadcast Stage compositor |
| Authoring | **Repo Analyzer (`demo-twin init`)** scans code + docs (with optional LLM enrichment) → emits `functions.json`, `script.json`, `knowledge.json` | Visual point-to-bind inspector & voice rehearsal recorder |
| Listening & Voice | **OpenAI Realtime (WebRTC)** in Companion tab (silent cue execution by default; spoken replies on **"Hey Twin"** with WebRTC AEC & barge-in) + pluggable local Whisper HTTP STT adapter + deterministic offline Mock mode | Bundled local Whisper/wake-word binary, ElevenLabs live TTS |
| Live Q&A | 2nd-monitor **Q&A Cheat-Sheet Flashcards** grounded in `knowledge.json` with file citations; supports mic + optional read-only browser-tab meeting audio (`getDisplayMedia`) | Continuous multi-speaker diarization |
| Testing & Eval | Self-contained `fixtures/sample-app` + automated `pnpm eval` suite (unit, cue matching, real Chrome extension & Playwright E2E, optional local reference repo) | Live meeting 720p Stage output harness |

---

## 2. Architecture

```text
Local Repo + Docs + Optional Deployed URL (e.g. Vercel)
        │
        ▼  demo-twin init (@demo-twin/analyzer)
  .demo-twin/ Pack
   ├── functions.json   (Typed UI Action Catalog + resilient selectors)
   ├── script.json      (Happy-path beats, prefilled payloads, highlights)
   └── knowledge.json   (Chunked repo/doc Q&A index with file citations)
        │
        ▼
  Local Hub Daemon (@demo-twin/hub · http/ws://localhost:4777)
   ├── Deterministic Cue & Command State Machine (@demo-twin/core)
   ├── Live Q&A Flashcard Engine (hybrid search + optional LLM synthesis)
   ├── Voice Session Broker (OpenAI Realtime WebRTC / Local STT / Mock)
   │
   ├──► 2nd-Monitor Companion UI (@demo-twin/companion)
   │      • Live transcript + beat tracker + inline payload editing
   │      • Run Next / Skip / Jump / Hold / Mute Voice
   │      • "Hey Twin" spoken co-presenter + barge-in
   │      • Repo-cited Q&A Cheat-Sheet Flashcards
   │
   ├──► Chrome Extension Driver (@demo-twin/extension · MV3)
   │      • Attaches to any Vercel or localhost tab (`all_frames: true`)
   │      • React-safe character-by-character visible typing
   │      • Click / select / scroll / hover + DOM UI Spotlight overlay
   │      • Instant yield when presenter types or clicks manually
   │
   └──► Playwright Driver & MCP/Skill (@demo-twin/runner, @demo-twin/mcp)
          • Headless/headed preflight verification of every selector
          • Automated E2E evals & timed video timeline export
          • Reusable Agent Skill (`skills/demo-twin/SKILL.md`)
```

---

## 3. Core Contracts (`@demo-twin/core`)

All contracts are validated at runtime with **Zod**.

### 3.1 Demo Pack
- **`functions.json` (`UIFunction[]`):** Semantic actions generated from the repo/app (`id`, `name`, `description`, `pageHint`, `parameters`, `steps[]`). Each step uses a finite primitive op (`fill`, `click`, `select`, `scroll`, `navigate`, `highlight`, `wait`, `pressKey`) with an ordered list of resilient **LocatorStrategies** (`dataUi`, `testId`, `roleAndName`, `label`, `placeholder`, `text`, `css`).
- **`script.json` (`DemoScript`):** Ordered `Beat[]` entries containing `id`, `title`, `scene`, `triggerPhrases[]`, `triggerMode` (`auto` | `manual` | `commandOnly`), `functionCalls[]` (referencing `functions.json` IDs with concrete pre-baked args/text payloads), `highlightTarget`, `speakerNotes`, and optional `verifyExpectation`.
- **`knowledge.json` (`KnowledgeIndex`):** Chunked documents extracted from `README.md`, `docs/`, code comments, schema/auth/RLS files, and route maps (`id`, `filePath`, `heading`, `content`, `keywords[]`).

### 3.2 Control Priority & Safety Invariants
1. **Priority order:** Physical `Hold` / `Mute` / Presenter manual typing → Spoken `"Hey Twin, hold / stop"` → Explicit direct voice command (`"Hey Twin, …"`) → Armed happy-path beat.
2. **Typed command boundary:** The model may only invoke registered `functions.json` tools or safe parameterized primitives on verified visible elements — never arbitrary JavaScript or shell execution.
3. **Flexible live presenting:** Unlike rigid single-step scripts, the engine tracks an active armed beat for zero-friction narration triggers while allowing the presenter to **Skip**, **Jump to any beat**, **Edit a payload live**, or issue **ad-hoc `"Hey Twin"` commands** mid-demo.
4. **Anti-misfire guards:** Rehearsed beat matching requires clause completion + normalized phrase/keyword confidence and explicitly rejects negations (*"we won't click…"*, *"don't run…"*), quoted/meta references, and future-scene mentions (*"later we'll…"*).
5. **Read-only audience audio:** Optional meeting-tab audio feeds *only* the Q&A Flashcard generator; it can never trigger UI actions or `"Hey Twin"` commands.
6. **Typing safety:** Verify element visibility & editability before focusing; preserve existing non-empty drafts unless `replace: true`; use React/DOM-safe value setters + `InputEvent` at human typing pace; yield immediately if the presenter presses a key or clicks elsewhere.

---

## 4. Listening, "Hey Twin", and Live Q&A

| Mode | Trigger | Behavior |
| --- | --- | --- |
| **Silent beat driving** | Presenter narration matches armed beat | Executes the beat's `functionCalls` silently (types, clicks, spotlights UI) and advances the beat tracker. |
| **Direct command** | `"Hey Twin, fill this with …"` / `"Hey Twin, jump to …"` / `"Hey Twin, highlight …"` | Executes the requested UI action immediately; replies briefly aloud if invited or confirms visually on Monitor 2. |
| **Spoken co-presenter** | `"Hey Twin, I'm blanking here…"` / `"Hey Twin, explain how RLS works"` | Answers aloud via OpenAI Realtime voice (grounded in `knowledge.json` + current screen state) and pins the concise card on Monitor 2. Instant barge-in on presenter speech or `Mute`/`Hold`. |
| **Live Q&A flashcards** | Question detected in transcript (mic or read-only meeting tab audio) | Retrieves top repo/doc chunks from `knowledge.json`, generates a 2–3 bullet cheat-sheet flashcard with `file:line` citations, and displays it on Monitor 2 without interrupting the demo. |

**Offline & Local STT Support:** When `OPENAI_API_KEY` is absent (or in eval/offline mode), the Hub runs a deterministic **Mock Realtime + Local Heuristic Q&A** provider so every UI, extension, MCP, and eval test executes with zero network calls. A pluggable `LOCAL_STT_URL` hook allows forwarding audio chunks to a local Whisper HTTP server (e.g., `whisper.cpp` / `mlx-whisper`).

---

## 5. Testing & Evaluation Harness (`fixtures/sample-app` + `evals/`)

Any developer or coding agent can verify the full system deterministically with one command (`pnpm eval`):

1. **Repo Analyzer Eval:** Runs `@demo-twin/analyzer` against both the self-contained `fixtures/sample-app` and (when `DEMO_TWIN_REFERENCE_REPO` is set) any larger local checkout — asserting extracted functions, selectors, beats, and knowledge chunks.
2. **Cue Matching & Safety Eval:** Replays scripted narration (paraphrases, normal flow) and adversarial negatives (negations, future mentions, audience chatter, quotes) — verifying high recall and **0 unintended side effects**.
3. **Live Browser & Extension Eval:** Launches `fixtures/sample-app` and verifies:
   - Real **Playwright driver** execution of generated `functions.json` + `script.json` (visible typing, React state updates, modals, streaming AI replies, filters, spotlight overlay).
   - Real **Chrome MV3 Extension** loaded into Chromium via Playwright persistent context — proving end-to-end WebSocket hub ↔ extension ↔ live React DOM execution and instant yield on presenter keystrokes.
4. **Live Q&A Flashcard Eval:** Replays technical audience questions (e.g., *"How does row-level security work?"*, *"What happens when a tenant has no data?"*) and asserts accurate repo-grounded answers with valid file citations.
5. **MCP & Video Timeline Export Eval:** Invokes the MCP server tools programmatically and validates generated dry-run receipts + timed Screen Studio / Remotion / ElevenLabs timeline export.

---

## 6. Reference Demo & v2 Extensions

- **Reference demo:** `fixtures/sample-app`, a synthetic multi-tenant analytics product called Acme Insights. Set `DEMO_TWIN_REFERENCE_REPO` to a local path to exercise the analyzer on an app of your own.
- **v2 Roadmap (post-sprint):**
  - Native desktop/PowerPoint `Driver` (macOS/Windows computer-use bridge).
  - Broadcast Stage window & automated multi-profile privacy freeze-gates (agency → brand → isolated tenant).
  - Bundled offline Whisper/Parakeet wake-word binary & ElevenLabs live TTS voice option.
  - Automated Screen Studio / Remotion video renderer consuming v1's exported timeline JSON.
