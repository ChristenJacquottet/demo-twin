# Local rehearsal results

December 11, 2026 · Windows · Node 24.14.1 · pnpm 12.18.0 · suite 20.2

All 20 scenarios completed ten times on each driver. This is a regression test on Acme Insights, using scripted text and deliberately modified pages. Several trials test a refusal to act. A passed trial means the expected behavior occurred.

| Driver | Chromium | Passed | Checks | Receipts | All p50 | All p95 | Walkthrough p95 | Median walkthrough |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Playwright | 159.0.8154.58 | 200/200 | 700 | 330 | 86 ms | 2529 ms | 913 ms | 5.86 s |
| MV3 extension | 158.0.8127.18 | 200/200 | 700 | 330 | 93 ms | 2515 ms | 666 ms | 5.22 s |

The two CLI batches ran concurrently on the same machine with screenshots disabled. Each batch used a fresh profile. Other local checks ran at the same time. The Chromium builds differ, so these figures describe the runs and do not establish a speed advantage. The time percentiles measure accepted driver receipts, including assertion waits. The overall p95 includes intentional failure timeouts. The walkthrough percentile covers 170 receipts per driver. Median walkthrough includes page reset, 14 steps and lab overhead. No microphone, transcription service or live LLM contributed to these numbers.

## Results worth checking

| Observation | Interpretation |
| --- | --- |
| 400 trials passed and 1,400 explicit checks passed | 20 cases × 2 configurations × 10 repeats. Some tests exercise shared core logic directly. Repeats are correlated. |
| 20 full walkthroughs completed | 17 registered calls per walkthrough, including the SVG chart point, workspace change and final no-data response. |
| 20 Hold trials had zero extra characters in the sampled field | Previously a cancellation let the rest of a long fill complete. The new test also checks that no search ran. This does not guarantee immediate cancellation on every machine. |
| Reviewed pack matched 20/20 positives and rejected 25/25 original negatives | The initial mapping from the authored corpus to the original generated pack scored 11/20. The script, review and matcher all changed. The comparison cannot attribute the improvement to one component. |
| 54/54 generated positives accepted, 288/288 synthetic traps rejected | Cases were used during development. A future blind evaluation needs different speakers and independent inputs. |
| Five unsupported questions declined, with a supported control | The first run answered every unsupported question. The new term coverage rule is a heuristic. It does not measure truthfulness. |

A previous sweep passed under a 95% requirement while missing “Asking for CPA by platform over the last 14 days right here.” The first-verb guard accepted the inflection but the similarity score ignored it. Suite 20.2 requires every positive in the reviewed corpus. This prevents a new miss from disappearing into a rounded aggregate.

## Presenter pilot

The [synthetic pilot](../evals/transcripts/presenter-pilot.json) covers ten presenter decisions and twelve audience prompts. A signed-in terminal agent generated the cases once. The first run fired Export PDF for “I was going to click Export PDF, but let's check the filters first.” The matcher now rejects abandoned plans and explicit changes of direction. All four intended exports and six refusals passed in the state machine.

The separate Companion browser run surfaced all nine intended prepared answers and showed no saved match on the three unrelated questions. Median time across the nine matches was 70 ms from the start of filling the simulator form through reading the rendered title. This includes Playwright overhead and excludes speech recognition. The bank and triggers were prepared for these topics. These are development regressions, so a new audience and different prompts are needed for a generalization estimate.

The test also recorded a synthetic audio stream to a loopback transcription stub, exercised fake WebRTC channels and verified an actual presenter-driven click on the sample. It blocked unexpected browser requests and checked that a private marker never appeared in outbound HTTP requests or Companion socket frames. No real API key, meeting audio or paid inference was used.

After the full sweep, a final excerpt-selection change removed irrelevant fallback sentences. All 20 scenarios then passed again on each driver, including 140 checks across the two configurations. The table above reflects the ten-repeat sweep.

## Reproduce

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build
pnpm typecheck
pnpm test
pnpm eval
pnpm lab:replay
pnpm lab:companion
pnpm lab:check playwright all 10
pnpm lab:check extension all 10
```

Rechecked on December 23, 2026 from the release tree. `pnpm eval` passed all six suites, including 14 of 14 walkthrough beats and 11 of 11 citations with matching excerpts within the cited lines. `pnpm test` passed 88 tests and skipped one, which runs only when `DEMO_TWIN_REFERENCE_REPO` points at a local checkout. The independent replay command correctly labeled all 12 example decisions, including three intended dispatches.

Each lab command prints its JSON path. See [measurement definitions](rehearsal.md) before comparing results. Preserve a baseline by exporting it before it ages out of local history. Read the [research notes](research.md) for the next experiments.
