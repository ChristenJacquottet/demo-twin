# What is worth building in demo automation?

Research notes · 11 December 2026

**Recommendation.** Start with the engineer who has to present a changing web app and still answer questions live. Give them a fast way to discover where the demo will break, take control when it does, and resume safely. Make a reviewed rehearsal file part of the product repository.

The important question after any instruction is *what can the audience see now?* A button may receive a perfectly valid click while its handler does nothing. That distinction is the reason for the [inert button](../evals/lab/fixture.ts), the [shared outcome checks](../packages/core/src/outcome.ts) and the first example in the README.

## Where other tools already deliver value

This is a review of public product descriptions and documentation. It is not a hands-on ranking, an assessment of adoption, or a claim that a vendor lacks a particular feature.

| User task | Public evidence | Decision for Demo Twin |
| --- | --- | --- |
| Keep a dependable demo environment ready | [Navattic](https://www.navattic.com/solutions/solution-engineers) describes captured environments with notes, shortcuts and engagement analytics. [Storylane](https://www.storylane.io/sandbox-demo) describes reusable sandboxes, personalization and recapturing changed screens. | Focus on teams that specifically need to show the current build. Turn a changed or missing control into a reproducible failed rehearsal. |
| Let a buyer explore at their own pace | [Walnut](https://help.walnut.io/help/demos/edit/structure/demo-types) documents guided, hybrid and sandbox experiences. [Supademo](https://supademo.com/features) combines interactive captures, routing and viewer analytics. | Defer hosted buyer tours, account personalization and sales analytics. Share a small reproducible scenario first. |
| Have a system deliver the demo | [Hyper](https://gethyper.ai/) describes an agent conducting product demos by interacting with an app containing demo data. | Real UI interaction alone is already a product category. Test whether presenters value giving up just the clicks while retaining the conversation. |
| Coach someone during a technical call | [ConversationPilot](https://conversationpilot.ai/roles/solutions-engineers) describes separate audio streams and prompts for live objections. | Separate roles at ingestion. Keep answers private by default, include source locations and make missing evidence obvious. |
| Script a live developer presentation | [Demo Time](https://demotime.show/) focuses on rehearsed live coding presentations. [Playwright codegen](https://playwright.dev/docs/codegen) records web interactions and assertions. | Script authoring should produce an editable artifact. A future recorder should propose a change to a reviewed pack and show its diff before applying. |
| Operate a browser by voice | [Kiki](https://github.com/kiki-group/kiki-oss) demonstrates browser voice control. [Talon](https://talonvoice.com/docs/reference/voice-control.html) documents a vocabulary of commands. | The durable contribution is how the system handles collisions between speech, manual input, delayed results and page changes. |

The best first users are technical presenters who repeat a five-to-fifteen minute story across releases, can run a staging build and can add stable DOM identifiers. A team that only needs a self-serve tour has a strong reason to choose an existing capture tool. Test demand before adding another delivery surface.

## Research translated into engineering choices

| Reference | Practical implication |
| --- | --- |
| [WebArena](https://arxiv.org/abs/2307.13854) evaluates functional outcomes in reproducible web environments. [Playwright assertions](https://playwright.dev/docs/test-assertions) retry observable conditions. | Represent success with visible text, counts or values. Test a silent button failure and a slow answer independently. A successful fixture UI check cannot establish how a production server enforces access. |
| [Playwright Trace Viewer](https://playwright.dev/docs/trace-viewer) presents actions and page snapshots together. [OpenTelemetry traces](https://opentelemetry.io/docs/concepts/signals/traces/) distinguish timed operations from point events. | Keep a per-trial sequence of cues, receipts, check events and checkpoint images. Store only compact event summaries. The lab implements a local JSON format, not an OpenTelemetry exporter or a full Playwright trace archive. |
| [Langfuse comparison](https://langfuse.com/docs/evaluation/experiments/compare-experiments) makes individual cases and baselines inspectable. [OpenAI evaluation practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices) emphasize targeted, iterative tests and realistic edge cases. | Compare equivalent trials by ID, preserve failures, flag regressions, and keep the authored set distinct from later blind evaluation. The last matching run is a convenience comparison. A release baseline needs explicit human review. |
| [Chrome temporary tab access](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab), [script injection](https://developer.chrome.com/docs/extensions/reference/api/scripting) and [Playwright extension testing](https://playwright.dev/docs/chrome-extensions) describe the permission and profile primitives. | Bind the chosen tab and origin. Inject the top document only. Exercise the actual extension bundle in an isolated Chromium profile. The lab seeds the session binding and does not test the toolbar permission prompt. |
| [OWASP WebSocket guidance](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html) covers origin validation, authorization and message controls. | Restrict local origins and driver selection, reject old receipts and minimize shared state. Before a multi-user deployment, add authenticated pairing, role-bound capabilities, limits and an independent review. |
| [Realtime client secrets](https://developers.openai.com/api/reference/resources/realtime/subresources/client_secrets/methods/create/), [WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc?voice-api=realtime) and the [deprecation list](https://developers.openai.com/api/docs/deprecations) define the current integration path. | Test role-specific client secrets and the calls endpoint with fake transports. Keep live issuance off until the spending limit covers streaming audio. An offline contract test can verify request shape but cannot establish account availability or microphone behavior. |
| [Transcription sessions](https://developers.openai.com/api/docs/guides/realtime-transcription), [voice activity detection](https://developers.openai.com/api/docs/guides/realtime-vad) and [server events](https://developers.openai.com/api/reference/resources/realtime/server-events) distinguish transcription, turn ownership and actual audio playback. | The meeting role receives transcription only. The presenter waits for an explicit reply request. Use a transcription model compatible with server-side turn detection. Check playback completion separately from response generation. Test echo and late finals on real hardware. |

## What the repository taught us

The original six-suite scorecard was green. At baseline `809ff91`, the 20 authored positive examples all matched their handcrafted benchmark beats. The same transcripts matched only **11 of 20** generated sample beats when paired by function ID. The repository had a test of the matcher, and a separate question about the quality of generated cues.

The [review file](../fixtures/sample-app/demo-twin.review.json) now holds the cues and outcomes for this fixture. The [lab](../evals/lab/cases.ts) maps the original corpus to the generated, reviewed pack. The result demonstrates the value of review. It does not demonstrate that automatic extraction solved the problem on a new repository.

A second experiment wrapped 18 approved phrases in 16 misleading contexts each. A version that passed the original negatives accepted **216 of 288** of these synthetic cases. Requiring a compatible opening verb and rejecting more conditional, quoted and delayed requests addressed those specific errors. The [variations](../evals/lab/variations.ts) are now development data. Keep them in CI. Do not present them as a held-out language benchmark.

The first lab run on each driver passed 14 of the original 16 scenarios. One failure exposed an incorrect fixture setup. The other exposed unsupported answers on all five out-of-scope questions. The retriever now checks original question terms against source text in addition to ranking passages. It can still reject valid paraphrases or return a related sentence that does not answer the question. File and line checks establish provenance only.

## Three experiments that could change the product

### 1. Can a stranger get a second use?

Recruit five engineers who have a real demo next week. Ask each to run the fixture without help, then set up three steps on their own staging app. Observe time to a checked result, number of interventions, abandoned steps, and the first place they misread the UI. Ask permission to observe a second rehearsal on a later build. Count actual repeat use per participant. Do not substitute stars or signups.

If most fail to author a three-step pack, build an interactive recorder and outcome picker before adding more voice commands. If people complete the pack but never rerun it, test a pull-request check that reports the first broken step.

### 2. Does voice help when the room gets messy?

Give each presenter two comparable scripts. Counterbalance which one uses manual controls and which uses voice. Introduce a question mid-fill, a delayed answer and one ambiguous control. Measure visible wrong actions, missed cues, recovery time, extra clicks and the presenter's assessment of whether the interruption was manageable. Preserve the denominator for every number.

Use an independent, consented set of recordings from other speakers. Keep development and holdout speakers separate. Capture timestamps for the end of speech, transcription final, command decision, first visible effect and confirmed outcome. Separate microphone and digital meeting streams. Evaluate overlap, shared speakers, echo, stutters, corrections, silence, lost connectivity and cancellation. Treat any audience-caused browser action, overwritten draft or unintended submission as a stop condition for a live pilot.

### 3. Does a model improve the part with uncertainty?

Start by shadowing decisions with actions disabled. Compare the same frozen inputs under manual controls, deterministic matching and a model that may propose only a registered action or abstain. Require the same policy checks for each. Inspect cases where the model disagrees, score false authorizations separately from misses, and report latency and spend alongside any improvement.

For Q&A, build a labeled set of supported questions, near misses and genuinely unanswerable questions. Score whether the cited passage supports the answer, whether the requested detail is present and whether the system should have abstained. Have two people review a sample independently. A model that improves fluency while increasing unsupported claims should stay out of the live path.

## A launch people can reproduce

Record one continuous take. Start a long query. Interrupt it, let the presenter take over, show the unchanged draft, then recover and finish the task. In the last few seconds show the failure case in the lab and the command to reproduce it. Label simulator input clearly. Show real microphone footage only after testing it.

Invite contributors to submit one sentence or page change that fools the system, the expected outcome and the smallest disposable fixture. Turn each accepted example into a named regression. A useful first public release would include a versioned example, this runbook, the measured limitations, and CI output.

A potential paid product is shared review and history for teams that already maintain several packs. Validate whether teams review broken rehearsals together and whether they will pay for that workflow before building a hosted service. Keep the local runner and basic evidence useful by themselves.
