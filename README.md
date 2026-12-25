# Demo Twin

**A realtime voice co-presenter that drives your live browser demo, with an MCP server, a Chrome extension, and 6 offline eval suites.**

You talk to the room. Demo Twin listens for the line you rehearsed, clicks and types in the real app, checks that the audience can see the promised result, and lets go the instant you touch the keyboard.

[![CI](https://github.com/ChristenJacquottet/demo-twin/actions/workflows/ci.yml/badge.svg)](https://github.com/ChristenJacquottet/demo-twin/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![Companion, the private presenter screen, with the armed step, live transcript and a saved answer to an audience question](docs/presenter-cards.png)

> **Voice status.** Speech reaches the cue gate through a local transcription server, opt-in browser speech, or the built-in text simulator. The OpenAI Realtime WebRTC client and session contract are written and tested against fake transports, but **live Realtime is switched off in this build, even with a key**. [Why, and what a key does today](#what-needs-a-key).

## Results

Measured on December 23, 2026 on Windows with Node 24. No API key, no paid inference. Reproduce them with `pnpm eval`, `pnpm lab:check` and `pnpm lab:companion`.

| Question | Result |
| --- | --- |
| Do misleading phrases fire an action? | **0 false triggers across 25** adversarial phrases: negations, quotes, future plans, partial speech |
| Do rehearsed lines and paraphrases still work? | **20 of 20** matched, plus 10 of 10 “Hey Twin” commands |
| Can it finish the whole show in a browser? | **14 of 14 beats** verified in Chromium through the MCP tools |
| Does the real Chrome extension behave? | Typing, spotlight and yielding to a real keypress all verified in the unpacked MV3 build |
| Does it survive a bad day? | **20 of 20** Rehearsal Lab scenarios on each driver, including dead buttons, late receipts and Hold mid-typing |
| Are answers traceable to source? | **11 of 11** citations matched the cited file and lines |

These are regression tests on scripted text and a synthetic app. The phrases were authored alongside the matcher, so they are not a held-out benchmark, and they say nothing about microphones, accents or live model latency. The [benchmark notes](docs/benchmark.md) cover method and limits.

## How it works

```mermaid
flowchart LR
  subgraph listen[Listen]
    MIC[Presenter mic]
    ROOM[Meeting audio]
    RT[OpenAI Realtime<br/>built, not enabled]
  end
  subgraph hub[Local Hub]
    GATE[Cue gate<br/>armed beat, negation and quote checks]
    SM[State machine<br/>Hold beats everything]
    QA[Repo Q&A<br/>with file and line citations]
  end
  subgraph act[Act and verify]
    EXT[Chrome extension]
    PW[Playwright runner]
  end
  MIC -->|local STT or browser speech| GATE
  RT -.-> GATE
  ROOM -->|read-only| QA
  GATE --> SM --> EXT --> APP[Your live app]
  SM --> PW --> APP
  APP -->|visible outcome| SM
  QA --> HUD[Companion<br/>private second screen]
  AGENT[Coding agent] --> MCP[MCP server] --> PW
```

- **The model never gets a free hand.** Only registered, typed UI functions can run. No generated JavaScript or shell commands reach the page.
- **The audience cannot drive.** Meeting audio can surface a private answer card. It can never trigger an action.
- **A click is not a success.** Each reviewed beat declares what should be visible afterwards. If a button does nothing, the run stops there and says so.
- **Your hands win.** Hold, mute or a keypress in the page outranks voice, and typing stops mid-word.

## Quickstart

Tested with Node 24 and pnpm 12. No account, microphone or key needed.

**1. Install and build**

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build
```

**2. Start the sample show**

```sh
pnpm demo --offline --playwright
```

**3. Give it a cue.** Open [Companion](http://127.0.0.1:4777) in a separate window, press **Start**, and send the first suggested cue from the simulator. Watch the app respond, then press **Escape** in Companion to take over.

Want to see it fail properly? Stop the demo, run `pnpm lab:serve`, open [Rehearsal Lab](http://127.0.0.1:4779/lab) and choose **Unresponsive button**.

![Rehearsal Lab with a browser checkpoint, trial results and event timings](docs/rehearsal-lab.png)

## Landing page

The public site in [`packages/landing`](packages/landing) is a small rehearsal you can play with: a line is heard, a cursor clicks a real filter, and the page counts the rows that are left. It is a static build with simulated voice. It uses no microphone, no Hub and no key.

```sh
pnpm dev:landing       # edit at http://127.0.0.1:4780
pnpm build:landing     # static files in packages/landing/dist
pnpm preview:landing   # serve that build at http://127.0.0.1:4780
pnpm check:landing     # test that build in headless Chromium
```

Asset URLs are relative, so the build can be hosted at a domain root or under a subpath. Font and icon credits ship with it as [third-party notices](packages/landing/public/third-party-notices.txt).

## What needs a key

| Capability | Needs | Status |
| --- | --- | --- |
| All evals, Rehearsal Lab, simulator, Q&A cards, Chrome extension, MCP server | Nothing | Runs offline |
| Voice through your own Whisper-style server | `LOCAL_STT_URL` on loopback | Audio transport tested with a stub, not with real speech |
| Voice through browser speech recognition | Opt-in in Companion | May send audio to your browser vendor. Not covered by the evals |
| Text polish for packs and typed questions | `OPENAI_API_KEY` **and** `DEMO_TWIN_API_BUDGET_USD` | Off by default. $0 limit, $20 ceiling |
| Speech through OpenAI Realtime | A Realtime-enabled key and a code change | [Session contract](packages/hub/src/realtime.ts) and WebRTC client tested with fake peers. The Hub does not issue live credentials |

Realtime is held back on purpose. Once a browser holds a streaming credential it can keep spending outside the local [spending guard](docs/presenter.md#keep-spending-off), so live issuance waits until that guard can meter audio.

## Use it from a coding agent

The stdio [MCP server](packages/mcp/src) exposes five tools: `analyze_repo`, `inspect_pack`, `query_repo_qa`, `verify_demo_pack` and `export_video_timeline`. An agent can turn a repo into a demo pack, rehearse it in Chromium, and export a JSON timeline with Screen Studio markers, Remotion cues and ElevenLabs narration segments. Rendering and speech synthesis are separate steps.

```json
{
  "mcpServers": {
    "demo-twin": { "command": "node", "args": ["<path>/demo-twin/packages/mcp/dist/server.js"] }
  }
}
```

The [agent skill](skills/demo-twin/SKILL.md) documents the full workflow.

## Present in your own Chrome

Run `pnpm demo --offline`. Load `packages/extension/dist` unpacked at `chrome://extensions`, open the [sample](http://127.0.0.1:4173), invoke the extension and choose **Attach This Tab**. Share only the demo tab and keep Companion private. If a click may already have happened when you resume, inspect the page and use **Skip** or the step's **Run** button.

To prepare answers in advance, open **Card bank → Import notes → Suggest from repo docs**. The [presenter guide](docs/presenter.md) has a one-minute walkthrough.

## Bring your own demo

Use a disposable test app with a resettable account and stable `data-ui` attributes. Verification **executes real actions**, including any approved sends or exports. The bundled Acme Insights app is synthetic: every company, person and number is fictional. Start with the [sample script](fixtures/sample-app/docs/DEMO-SCRIPT.md) and [review file](fixtures/sample-app/demo-twin.review.json).

```sh
pnpm demo:init ../my-app --url http://127.0.0.1:3000 --offline
```

Review the generated calls, fill out `../my-app/.demo-twin/review.draft.json` and save it as `../my-app/demo-twin.review.json`. Run init again, then verify and present the same pack.

```sh
pnpm verify:pack ../my-app/.demo-twin http://127.0.0.1:3000 ../my-app/.demo-twin/timeline.json
pnpm demo --offline --pack ../my-app/.demo-twin --playwright
```

The timeline contains markers, caption cues and narration segments. It is JSON. Rendering and narration synthesis are separate steps.

## What's covered

| Layer | Responsibility |
| --- | --- |
| [Analyzer](packages/analyzer/src) | Discover UI controls, parse Markdown, index source excerpts and validate the reviewed call sequence |
| [Core](packages/core/src) | Match final cues, enforce control priority, track in-flight actions and check result evidence |
| [Hub](packages/hub/src) | Coordinate the local session and optional voice and Q&A services |
| [Companion](packages/companion/src) | Presenter controls, private cards, simulator and the separate lab screen |
| [Extension](packages/extension/src) and [runner](packages/runner/src) | Drive an explicitly bound top document, read back fields and check visible outcomes |
| [Lab](evals/lab) | Exercise both drivers with the same fixture and collect local traces |
| [MCP](packages/mcp/src) | Inspect, query and verify packs or produce a timeline |
| [Landing](packages/landing/src) | Public page with a self-contained simulated rehearsal |

## Contributor checks

```sh
pnpm build
pnpm typecheck
pnpm test
pnpm eval
pnpm lab:replay
pnpm lab:companion
pnpm lab:check playwright all 1
pnpm lab:check extension all 1
pnpm check:landing
```

[CI](.github/workflows/ci.yml) runs the build, types, unit tests, eval suites 1–3 (`pnpm eval:core`) and transcript replay on every pull request. Suites 4–6, the lab, the Companion pilot and the landing page check launch headless Chromium, so run them locally before a pull request. The [browser workflow](.github/workflows/rehearsal.yml) runs them on Windows and macOS when triggered by hand. Live voice has no automated coverage.

Set `DEMO_TWIN_REFERENCE_REPO` to a local checkout to also run the analyzer on an app of your own. A useful contribution is a minimal failing case with the expected page state, actual trace, driver and browser version. Leave private recordings, keys and customer data out of issues.

## Read more

- [Rehearsal guide](docs/rehearsal.md): scenarios, metrics, privacy and authoring a pack
- [Benchmark](docs/benchmark.md): the 400-trial sweep, timing definitions and limitations
- [Research](docs/research.md): product choices, comparable tools and open questions
- [Specification](SPEC.md): the full design target

## Still missing: a live voice recording

The screenshots use the simulator. The most useful addition is one continuous 45-second take with a real microphone: speak a rehearsed line, say “don't click that yet” and show nothing happen, interrupt mid-typing by touching the keyboard, then resume and finish.

## Limits

The lab replays text. Its results say nothing about accent coverage, microphone quality, echo or live model latency. The Companion pilot uses simulated audio and mock voice transports. Keep keys in ignored `.env.local` files. Browser Speech is opt-in and may send audio to a browser vendor.

The live Hub assumes a trusted local machine. Use isolated test accounts, keep loopback ports private and review actions before enabling automation. Child frames are deliberately out of scope. The scanner proposes steps, and authors decide what counts as success.

## License

[MIT](LICENSE) © 2026 Christen Jacquottet
