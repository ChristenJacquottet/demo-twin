# AGENTS.md

Repository instructions for working in `demo-twin`.

## Git, Commits, PRs, and Branch Naming

- **Concise, best-practice commits:** Write succinct, clear, well-scoped commit messages in imperative mood (e.g., `feat: ...`, `fix: ...`, `docs: ...`, `test: ...`, `chore: ...`).
- **Branch naming convention:** When a branch is primarily built by a coding agent/model, prefix the branch name with the model family followed by the feature, fix, or topic:
  - `gemini/<topic>` (e.g. `gemini/demo-twin-v1`, `gemini/fix-cue-matcher`)
  - `claude/<topic>` (e.g. `claude/live-stage-cover`, `claude/fix-extension-yield`)
  - `codex/<topic>` (e.g. `codex/video-renderer`, `codex/fix-select-locator`)

## Architecture & Workspace Layout

Cross-platform (Windows & macOS) pnpm TypeScript monorepo:

- `packages/core` — Zod schemas (`DemoPack`, `UIFunction`, `Beat`, `Flashcard`), WS protocol, `CueMatcher`, `DemoStateMachine`, offline BM25 `KnowledgeRetriever`
- `packages/analyzer` — Static + optional LLM repo scanner (`demo-twin init` / `inspect` / `qa`)
- `packages/hub` — Local HTTP/WS daemon (`localhost:4777`), Realtime session contract (live issuance disabled), spending guard, `QAEngine`, Companion static server
- `packages/extension` — Chrome MV3 extension (one explicitly attached tab, top document only), React-safe typing, DOM spotlight overlay, instant manual-input yield
- `packages/companion` — 2nd-monitor React/Vite Presenter HUD (OpenAI Realtime WebRTC, read-only meeting audio, inline payload editing, live Q&A flashcards)
- `packages/landing` — Public static landing page (React/Vite) with a simulated, self-contained rehearsal; no Hub, microphone or network access. Verify with `pnpm build:landing` and `pnpm check:landing`
- `packages/runner` — Playwright driver, preflight verifier, and Screen Studio / Remotion / ElevenLabs timeline exporter
- `packages/mcp` — Stdio MCP server exposing Demo Twin tools to coding agents
- `skills/demo-twin/SKILL.md` — Reusable Agent Skill documentation
- `fixtures/sample-app` — Self-contained React/Vite Acme Insights test app + docs + demo script
- `evals/` — Deterministic 6-suite evaluation harness plus the Rehearsal Lab in `evals/lab`

## Engineering Invariants

- **Offline-first verification:** Never require API keys for `pnpm test` or `pnpm eval`. Keep local keys only in gitignored `.env.local`.
- **Typed command boundary:** Never execute arbitrary model-generated JavaScript or shell commands against a live demo tab; execute only registered `functions.json` actions or safe parameterized primitives.
- **Control priority:** Physical Hold / Mute / manual presenter typing > spoken `"Hey Twin, hold"` > explicit `"Hey Twin"` command > armed happy-path beat.
- **Read-only meeting audio:** Audience/meeting audio feeds Q&A flashcards only and must never trigger browser actions or voice commands.

## Verification Commands

Always run before committing or opening a PR:

```bash
pnpm build
pnpm typecheck
pnpm test
pnpm eval        # all 6 suites; needs Chromium
pnpm eval:core   # suites 1-3 only; what CI runs
```
