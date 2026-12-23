---
name: demo-twin
description: Analyze a supported local web app repo into a Demo Pack, verify every UI selector against localhost or a deployed URL, run a live voice co-presenter session, answer repo-cited Q&A, and export timed Screen Studio / Remotion / ElevenLabs video production timelines using Demo Twin CLI and MCP tools.
---

# Demo Twin

Use this skill whenever a user wants to prepare, verify, rehearse, live-present, or record a polished product demo from a local web repository.

Demo Twin turns supported apps into a validated `.demo-twin/` **Demo Pack** (`functions.json`, `script.json`, `knowledge.json`, `pack.json`), verifies every beat against a live browser via Playwright, drives the real app safely during a live voice presentation, answers deep technical Q&A with exact `filePath:lineStart-lineEnd` citations, and exports frame-accurate video timelines.

## Prerequisites & MCP Setup

Ensure the Demo Twin workspace is built (`pnpm build` from the Demo Twin repo root).

### Available Tools

| Capability | MCP Tool (`@demo-twin/mcp`) | CLI Equivalent |
| --- | --- | --- |
| Analyze repo into Demo Pack | `analyze_repo` | `demo-twin init <repoPath> [--url <url>] [--out <dir>] [--script <md>] [--offline]` |
| Inspect Demo Pack contents | `inspect_pack` | `demo-twin inspect <packDir>` |
| Grounded repo Q&A | `query_repo_qa` | `demo-twin qa <packDir> "<question>"` |
| Verify selectors & beats live | `verify_demo_pack` | `@demo-twin/runner` (`verifyDemoPack`) |
| Export video timeline JSON | `export_video_timeline` | `@demo-twin/runner` (`verifyDemoPack`) |

### Connecting the MCP Server (Codex / Claude Code / Antigravity)

Register the stdio MCP server pointing at `@demo-twin/mcp`:

```json
{
  "mcpServers": {
    "demo-twin": {
      "command": "node",
      "args": ["<DEMO_TWIN_ROOT>/packages/mcp/dist/server.js"]
    }
  }
}
```

Or run directly in the Demo Twin monorepo with `pnpm mcp` (or the `demo-twin-mcp` binary).

---

## Workflow 1: Analyze Any Local Demo Repo

Generate `.demo-twin/functions.json`, `.demo-twin/script.json`, `.demo-twin/knowledge.json`, and `.demo-twin/pack.json` from any local repository.

### Via MCP (`analyze_repo`)

Call `analyze_repo` with:
- `repoPath`: path to the target app repository (e.g. `./fixtures/sample-app` or `/path/to/my-app`)
- `targetUrl` (optional): `http://localhost:5173` or a deployed preview URL (e.g. `https://my-demo.vercel.app`)
- `outDir` (optional): defaults to `<repoPath>/.demo-twin`
- `scriptPath` (optional): explicit Markdown demo script path (auto-discovered if omitted)
- `offline` (optional): set `true` to skip optional OpenAI metadata polish and run 100% deterministically offline

### Via CLI

```bash
demo-twin init ./path/to/repo --url http://localhost:5173 --offline
```

Or from the Demo Twin workspace root:

```bash
pnpm demo:init ./fixtures/sample-app --url http://localhost:4173 --offline
```

### Inspect the Generated Pack

Call MCP `inspect_pack` with `{ "packDir": "<repoPath>/.demo-twin" }` (or run `demo-twin inspect <repoPath>/.demo-twin`) to review:
- Discovered UI functions (`fill_*`, `select_*`, `click_*`, `highlight_*`, `navigate_*`) and their primary locators
- Ordered demo script beats, trigger phrases, trigger modes (`auto`, `manual`, `commandOnly`), and linked `functionCalls`
- Indexed knowledge chunks broken down by source type (`doc`, `code`, `script`, `config`) and file

---

## Workflow 2: Verify Every Selector Against `localhost` or Deployed Vercel URL

Start with `pnpm sandbox` for the local fixture. For another app, review `demo-twin.review.json` and the pack against [the authoring guide](../../docs/rehearsal.md). Verification executes real actions. Use a disposable test environment with the approved origin. Only the top document is supported. A performed action without an observed result is unverified.

### Via MCP (`verify_demo_pack`)

1. Start the target app locally (e.g. `pnpm dev:sample` on `http://localhost:4173`) or confirm the deployed Vercel URL is reachable.
2. Call `verify_demo_pack`:
   ```json
   {
     "packDir": "<repoPath>/.demo-twin",
     "url": "http://localhost:5173",
     "headless": true,
     "exportTimelinePath": "<repoPath>/.demo-twin/timeline.json"
   }
   ```
3. Inspect the returned `VerificationReport`:
   - `passed`: must be `true` (`failedBeats === 0`) before presenting or recording.
   - `beats[]` & `receipts[]`: check `matchedLocator`, `durationMs`, `readbackValue`, and any `error`.
   - `timelineSummary`: total duration, cue marker count, Remotion frame count, and ElevenLabs segment count.

### Fixing Verification Failures

Demo Twin resolves locators in resilient fallback order: `dataUi` -> `testId` -> `role` -> `label` -> `placeholder` -> `text` -> `css`.
- If a beat fails because a control changed or lacks a stable hook, add a `data-ui="..."` attribute in the app (or refine the step in `.demo-twin/functions.json`), re-run `analyze_repo` if needed, and re-run `verify_demo_pack` until `passed: true`.
- Set `headless: false` during rehearsal to watch Playwright execute each beat visually.

---

## Workflow 3: Run a Live Voice Co-Presenter Session

During a live call or stage demo, Demo Twin pairs a local Hub with the Chrome MV3 extension (driving your live browser tab on the shared screen) and a 2nd-monitor Companion UI (private teleprompter, beat arming, and live Q&A flashcards).

### Step-by-Step Launch

1. **Start the Target Demo App** (or open your deployed Vercel URL in Chrome).
   - For the bundled fixture app: `pnpm dev:sample` (`http://localhost:4173`).
2. **Start Demo Twin Hub (`demo-twin-hub`)**:
   ```bash
   pnpm dev:hub
   ```
   - Runs the local WebSocket coordinator at `ws://localhost:4777/ws` and loads the active `.demo-twin` pack.
3. **Attach the Chrome MV3 Extension**:
   - Build if needed: `pnpm --filter @demo-twin/extension build`.
   - Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `packages/extension/dist`.
   - Navigate to the live demo tab, open the **Demo Twin** extension popup, and connect/arm the tab against `ws://localhost:4777/ws`.
4. **Open the 2nd-Monitor Companion UI**:
   ```bash
   pnpm dev:companion
   ```
   - Open `http://localhost:4778` on your private/second monitor (keep it off screen-share).
   - Use the Companion UI to monitor live transcript matching, arm/fire beats, trigger manual overrides, inspect verified `ActionReceipt` logs, and read grounded Q&A flashcards in real time.

### Live Safety Guarantees

- **Zero-fight Manual Yield**: If the presenter clicks or types directly in the demo tab, the driver immediately yields and cancels active automation so the presenter never fights the tool.
- **Controlled React Inputs**: Typing uses native input/textarea setters and `InputEvent` dispatching so React state updates cleanly.
- **Explicit Arming**: Beats execute in order with generation-based cancellation; sensitive beats can be kept in `manual` or `commandOnly` trigger mode.

---

## Workflow 4: Export Timed Screen Studio / Remotion / ElevenLabs Timelines

Turn a verified demo rehearsal into a production-ready JSON timeline for automated tutorials, product launch videos, and sizzle reels.

### Via MCP (`export_video_timeline`)

Use the production timeline saved by `verify_demo_pack` when available. Calling `export_video_timeline` starts a new rehearsal and repeats every action. Use it only for a fresh recording.

```json
{
  "packDir": "<repoPath>/.demo-twin",
  "url": "https://my-demo.vercel.app",
  "outPath": "<repoPath>/.demo-twin/video-timeline.json",
  "headless": true
}
```

### What Gets Exported

The written JSON file (and returned payload) contains synchronized assets anchored to beat 1 start (`0ms`):

1. **Screen Studio Markers (`screenStudioMarkers` & `markers`)**:
   - Beat-by-beat `startOffsetMs`, `endOffsetMs`, `durationMs`, formatted `MM:SS.mmm` timestamps (`startTimestamp`, `endTimestamp`), `scene`, `title`, `highlightLabel`, `matchedLocators`, and `zoomHint` booleans to guide camera zoom/chapter cuts in Screen Studio.
2. **Remotion Props (`remotionProps`)**:
   - Ready-to-pass composition props: `fps` (`30`), `width`, `height`, `durationInFrames`, `title`, `demoId`, optional `videoSrc`, and frame-accurate `cues[]` (`fromFrame`, `durationInFrames`, `text`, `highlightLabel`) for lower-thirds, captions, and chapter callouts.
3. **ElevenLabs Narration Segments (`elevenLabsSegments`)**:
   - Ordered voiceover script blocks with `id`, `beatId`, `scene`, `text`, `startOffsetMs`, `endOffsetMs`, `targetDurationMs`, and `voiceSettingsHint` (`stability`, `similarityBoost`, `style`) ready to synthesize via the ElevenLabs TTS API and align directly on the Remotion or NLE audio track.

---

## Workflow 5: Answer Architectural & Codebase Q&A with Citations

Use the Demo Pack's offline BM25 `KnowledgeRetriever` to answer unexpected audience questions (e.g., RLS/tenant isolation, caching, auth tokens, streaming, export pipelines) with exact repo citations—zero API keys required.

### Via MCP (`query_repo_qa`)

```json
{
  "packDir": "<repoPath>/.demo-twin",
  "question": "How does row-level security and tenant isolation work?"
}
```

Returns:
- `found`: whether grounded evidence was found
- `answerBullets`: up to 3 concise technical points extracted from the repo
- `spokenSummary`: short 1–2 sentence verbal answer ready to say out loud on a call
- `confidence`: normalized `0–1` score
- `citations` & `citationRefs`: exact `filePath:lineStart-lineEnd` references with section headings and text snippets

### Via CLI

```bash
demo-twin qa <repoPath>/.demo-twin "How does row-level security work?"
```

---

## Recommended End-to-End Agent Playbook

When asked to prepare a demo for a repository:

1. Run `analyze_repo` (with `offline: true` if no API key is configured) to generate `.demo-twin/`.
2. Run `inspect_pack` to verify discovered UI functions, beats, and knowledge files.
3. Run `query_repo_qa` with 1–2 key architecture/security questions to confirm high-confidence citations.
4. Confirm the target app URL is running and run `verify_demo_pack` once with `exportTimelinePath`. Inspect failures before retrying.
5. If the user needs a recorded tutorial or sizzle reel, use the saved production timeline JSON for Screen Studio, Remotion, and ElevenLabs narration.
6. If the user is presenting live, walk them through starting Hub (`ws://localhost:4777/ws`), attaching the Chrome MV3 extension, and opening the Companion UI (`http://localhost:4778`) on their second monitor.
