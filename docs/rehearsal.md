# Rehearsal guide

## Choose the question first

| Question | Run | Evidence |
| --- | --- | --- |
| Can the presenter finish the story? | Full walkthrough | 14 reviewed cues, 17 registered calls, checked page results and a clean final workspace |
| Can the presenter leave the script? | Audience detour, Slow answer | Manual filter preserved while held, then successful rejoin. The follow-up waits for the stream |
| Can someone else trigger the browser? | Negations & quotes, Meeting isolation, Physical mute | Dispatch count, page state, private cards and spoken-reply decisions |
| Can I trust the input path? | Dictation only, Preserve a draft, Hold mid-typing, Focus moves away | Draft readback, original text, stable length after Hold, focus and absence of submission |
| Can I trust the run state? | Double trigger, Repeated transcript, Reset mid-action, Late receipt | Exactly one advance or a clean reset, including old acknowledgments arriving after retry |
| Did a UI change break the demo? | Unresponsive button, Ambiguous control, Sibling frames, Missing target | A precise reason for refusing to advance and no unintended activation |
| What did the language checks measure? | Cue variations, Unsupported answers | Reviewed transcript corpus, synthetic variants, five unsupported questions plus a supported control |

The fixture is a local build of [Acme Insights](../fixtures/sample-app). Mutations use separate static pages on its ephemeral origin. The lab binds a fresh Hub and browser per batch, reloads the page and resets the run between trials. It reuses the browser context within the batch. The slow stream takes about 1.32 seconds. A scripted audience detour changes a real filter during Hold.

Most scenarios use Companion protocol messages against the live Hub. Cue variations calls the matcher directly, Late receipt uses an isolated state machine, and Unsupported answers invokes the Hub's Q&A engine directly. Repeating those deterministic checks on both drivers adds regression coverage, not independent speech observations. The original `pnpm eval` separately opens the real Companion and dispatches a trusted keyboard event to the extension.

## Run and diagnose

```sh
pnpm sandbox
# After a build, restart the server without rebuilding
pnpm lab:serve
# Headless, from another terminal
pnpm lab:check extension hold 10
pnpm lab:check playwright walkthrough 3
```

The CLI takes `playwright` or `extension`, a [scenario ID](../evals/lab/protocol.ts) or `all`, and a repeat count of 1, 3 or 10. It exits nonzero if any trial fails. The dashboard accepts the same settings. It has no arbitrary URL, source code or command input.

1. Select a scenario. **Run selected** runs it once per requested repeat. **Run all** runs the suite. **Stop run** discards the incomplete batch. Allow the browser a moment to close.
2. Inspect the first failed check. In a deliberate failure case a driver receipt can say failed while the trial passes. Read the following check to see which refusal was expected.
3. Scrub the in-memory checkpoints after completion. These are occasional snapshots, so a missing intermediate image cannot prove a transient state never appeared. The browser checks are authoritative.
4. Compare the same engine, suite version, scenario selection and repeat count. A fixed trial changed from fail to pass. A regression changed from pass to fail. Match by scenario and trial number. Check Chromium versions before comparing timing.
5. Use the latest report selector to revisit a run. A green trial for a different driver cannot clear a failure here. To act on an intermittent issue, run the selected case ten times, change one thing and repeat.

### Reading the numbers

- Trial duration starts before reload and includes setup, checks and any screenshots. The CLI omits screenshots. Browser launch and analysis happen once before the first trial.
- Each event timestamp is elapsed time since that trial began. Event order is the order observed in the lab. The Hub accepts a receipt only for the current action occurrence. A physical interrupt reported before the driver unwinds is timed at the Hub.
- Driver time is the duration recorded on an accepted receipt. A multi-call step produces multiple receipts. Some receipts include wait time for an assertion. Deliberate missing controls and inert buttons inflate p95 across the full batch. Use **Walkthrough p95** to isolate the intended path. Both use nearest-rank percentiles, with no interpolation.
- The Hold check allows at most one extra character between sending Hold and observing the settled field. It reads again after a second delay and checks for a submit. This does not establish a universal latency bound or undo an action that already happened.
- Text-to-page latency in the six-suite scorecard begins with simulated input. Real voice measurement needs audio capture, end-of-turn, transcription, dispatch, page result and any reply playback timestamps.

### Privacy and lifecycle

The lab serves only loopback requests at [127.0.0.1:4779](http://127.0.0.1:4779/lab). Its control endpoint requires same-origin JSON. It runs one UI batch at a time, sets offline mode and restricts fixture-page requests to the fixture origin. Its browser profile is separate from your normal profile. CLI runs use their own temporary services.

The newest 20 completed JSON reports are kept under `.demo-twin/lab/`. They contain the engine and Chromium version, scenario and trial IDs, authored fixture cues, named checks, receipt summaries, statuses and durations. They exclude audio, user transcripts, full page text, screenshots, API credentials and raw field values. Replay images stay in the current tab for up to 20 recent scenario trials and disappear on reload or starting another run. `LAB_DEBUG=1` adds diagnostics to the terminal. Inspect diagnostics before sharing. Stop the foreground server with Ctrl+C.

The separate live Hub and Companion do handle transcripts, field values, URLs, knowledge excerpts and receipts. Protect the entire generated pack and private screen. Keep them off public networks. The local controls constrain browser origins and driver selection. They do not authenticate every process on the machine.

## Author a checkable demo

Start with a short Markdown scene. Use explicit action pairs like the [fixture script](../fixtures/sample-app/docs/DEMO-SCRIPT.md). Treat each generated call as a proposal. A fill alone preserves a nonempty draft and has no submit permission. For a reviewed fill followed by a send, give the input its own stable `data-ui`. The drivers need to verify its value before the click.

Run `pnpm demo:init ../my-app --url http://127.0.0.1:3000 --offline`. Inspect `functions.json` and `script.json`. When checks are missing the CLI creates a draft without overwriting an existing draft. Copy the reviewed version into the repository root as `demo-twin.review.json`. Use one row per step in the same order. For example, the first sample row is equivalent to the following.

```json
{
  "version": 1,
  "beats": [
    {
      "calls": ["click_alert_evidence_toggle"],
      "mode": "auto",
      "cues": ["Pull up the governed evidence from this alert"],
      "checks": [{"dataUi": "alert-evidence-dialog", "text": "Oak & Ember"}]
    }
  ]
}
```

- A cue must be at least six characters. Put the intended verb first. Use a short line a presenter can actually say. Repeat with a misleading variation before trusting the line. Modes are `auto`, `manual` and `commandOnly`. Only `auto` participates in narration matching.
- `dataUi` is the value of a top-level `data-ui` attribute. The default is exactly one visible element. Set `count` for repeated cards. Optional `text` checks inclusion after whitespace normalization and `value` checks exact field content on the last match. `timeoutMs` controls the polling deadline. Avoid checks already true at the start of the step.
- Review validation checks ordered function IDs and step counts. It cannot tell whether the same ID now sends different data. Review arguments and outcome text whenever the script or app changes. Keep rehearsal data disposable. A successful UI check is evidence of visible state only. It cannot establish backend authorization or prove a file was downloaded.
- Rerun init. A changed call sequence blocks applying an old review. Fix the review and rerun. Generated `pack.json` takes precedence over split artifacts when both exist. Keep durable edits in the source script and review file.
- Run `pnpm verify:pack ../my-app/.demo-twin http://127.0.0.1:3000 ../my-app/.demo-twin/timeline.json`. The CLI requires the approved origin and actionable, checked steps. The runner reports verified, performed, manual and failed evidence. Only verified steps count as passing. Keep narration around actionable steps for this workflow.
- Use `pnpm demo --offline --pack ../my-app/.demo-twin --playwright` to present that pack against the already-running app. For Chrome, omit `--playwright` and attach the target explicitly. Use one driver at a time. A cross-origin navigation requires review and a fresh binding.

For MCP callers, pass `exportTimelinePath` to `verify_demo_pack` for the production timeline from the same rehearsal. Calling `export_video_timeline` starts a **new execution**. Check the saved verification status before using the markers.

## Replay previously unseen transcripts without acting

Run `pnpm lab:replay` for the [12 examples](../evals/transcripts/decision-examples.jsonl). To evaluate a new labeled set, use `pnpm lab:replay .demo-twin/my-utterances.jsonl` or append a pack directory as the second argument. No browser or model is started. The process exits nonzero on any mismatch and reports row numbers, expected and actual decisions, and registered function IDs. It does not echo transcript text.

Each JSON line is independent. `step` is one-based. Mark partial input with `"final":false` and use `start` for armed, held or manual initial state. The source is presenter or meeting. Include an expected function ID for a direct action. For example, these two rows differ only in channel and expected decision.

```jsonl
{"step":1,"source":"presenter","text":"Hey Twin, next","expect":"advance","functionId":"click_alert_evidence_toggle"}
{"step":1,"source":"meeting","text":"Hey Twin, next","expect":"ignore"}
```

The labels describe the first decision. `advance` means the script requested its first call. `action` means an ad hoc function request. `hold`, `move` and `mute` record state changes. `question` requests private Q&A and `speak` requests an audible answer. `ignore` means none of those effects. A request does not establish delivery or correctness. For sequences, delayed receipts and manual interruptions, use the full lab instead.

For an independent test, freeze the build, collect consented utterances from other speakers, label expected actions before running and save the results. Keep recordings private. Once you tune on a failure, move that row into regression coverage and reserve fresh examples.

## Presenter prep and voice testing

Follow [the card bank walkthrough](presenter.md) to review local suggestions, import notes and inspect the $0 default budget. Run `pnpm lab:companion` to test the built Companion with a synthetic audio source and local stubs. A key by itself leaves paid features off. The Hub does not issue live cloud voice credentials under the spending guard.

Only capture audio with permission. Browser Speech may use an external service. Test microphone permission denial, real barge-in, dropped network, repeated turns, speaker bleed and recovery with two humans before a live pilot. Speaker bleed into the presenter microphone can bypass the separation of digital channels.

## Common issues

| Symptom | Check |
| --- | --- |
| Chromium executable missing | Run `pnpm exec playwright install chromium`. The extension needs a full Chromium build. The Playwright driver can also use installed Chrome or Edge. |
| Changes do not appear | Rebuild and restart the server. Reload the unpacked extension after rebuilding. |
| Driver disconnected | Confirm the tab is bound, the origin matches and another browser has not already paired. Reattach explicitly. |
| Held after a click | Inspect the page. Resume, then skip if the effect already happened or explicitly run that step again. Never blindly retry a send. |
| No card | Verify the indexed source and its exact terminology. The offline filter can miss valid paraphrases. |
| Same button in several frames | The top document is the only supported target. Bind a top-level test control or run that interaction manually. |
