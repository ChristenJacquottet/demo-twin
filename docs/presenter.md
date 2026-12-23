# Presenter cards and spending controls

## Try a one-minute rehearsal

Start a built checkout with `pnpm demo --offline`. Open [Companion](http://127.0.0.1:4777). Preparing cards and simulating questions work without an attached driver. If a different app is already listening on 4173, use `pnpm demo --offline --sample-port 4174`.

1. Open **Card bank → Import notes → Suggest from repo docs**. Choose **Row-Level Security (RLS) & Tenant Isolation**. Verify the excerpt at [the cited line](../fixtures/sample-app/docs/ARCHITECTURE.md#L7). Save the selection.
2. Choose **Edit**. Add trigger phrases such as `customer rows, tenant isolation`. Optionally link the card to beat 12, the workspace change. Save.
3. Switch to **Live Q&A**. Click the **[Meeting]** example in the middle column. The saved answer should appear above the repo excerpts. Send “Can one customer see another customer's rows?” from **Meeting Audio (Read-Only)** and check the result again.
4. Ask “Can we schedule a weekly email summary?” A question with no prepared match clears the previous recommendation. Earlier excerpts are labeled separately. Use **Dismiss** to return to the step notes.
5. Choose **Jump** on beat 12. The linked card appears without a question. Jump changes the armed step without executing it.

![A presenter sees a saved answer to a PDF question and a separate beat reminder](presenter-cards.png)

## Prepare your own appendix

- **+ New card** accepts a title, answer, comma-separated triggers, a reference or URL and an optional beat. Write a question and choose **Draft from repo** for a local, cited starting point. Review the proposed text. **Save to bank** also lets you edit an existing repo answer.
- **Suggest from repo docs** proposes up to 20 excerpts from indexed Markdown sections. The extractor looks for the first substantive line under each heading. Inspect the citation before using it. These are snapshots and can go stale as documents change.
- **Import notes** accepts Markdown, text, pasted notes and JSON backups. Separate plain paragraphs with a blank line. A Markdown heading or a line starting with `Q:` begins a new section. Review and select the desired answers before saving. Restore skips exact title-and-answer duplicates.
- **Export JSON** saves the whole bank, including sources and beat links. Treat this file as private. The bank lives in unencrypted browser storage on the Companion origin, grouped by pack ID, script ID and target origin. Use the same browser, profile, hostname and ports for the next session. Clearing site data removes saved cards. The limit is 250 cards and 512 KiB per bank.
- **Live Q&A** compares the latest final question with saved titles, trigger phrases and answer terms. Exact triggers carry more weight than incidental words. Tied top matches are suppressed. This is a lexical heuristic and may miss paraphrases or surface a plausible but irrelevant card. Use the filter in **Card bank** to look up another answer.
- Manual questions search the saved bank first. A miss queries the Hub. With a saved match, **Check repo** explicitly sends the typed question to the Hub. Passive transcripts can retrieve local repo excerpts alongside saved cards. Meeting audio never authorizes an action or spoken reply. Browser storage and prepared answers remain separate from the shared Hub history.
- **Review web search** opens an editable draft. **Search web** sends the displayed query to Google in a separate tab. Remove confidential information first. Web results are never automatically read, saved or executed. Saved source URLs open only on a click.

Try this import with your own verified answers.

```md
## Who approves a rollout?
See the owner listed in the release checklist.

Q: How long are audit logs retained?
A: Confirm the retention schedule with the account owner before quoting a number.
```

## Keep spending off

**The default limit is $0.** A key alone cannot enable a paid request. `--offline` also disables text refinement. Tests, lab runs, card preparation and passive Q&A run locally. The browser speech option is opt-in and may send audio to a browser vendor. A local transcription server must use loopback HTTP(S). Check its own downstream configuration before sharing audio.

Run `pnpm budget` after building to see the current shell's limit, the $20 ceiling, estimated spend, outstanding reservations, request count and input/output token totals. The Companion badge and `GET /api/budget` reflect the current Hub process. The app keeps no API keys, question text or answers in its ledger.

For optional paid text refinement, put a fresh key in the ignored root `.env.local` and set `DEMO_TWIN_API_BUDGET_USD` explicitly in the launching shell. Leave it unset for normal use. The loader ignores budget settings in environment files. The variable accepts USD amounts up to 20 with at most two decimal places. Invalid or larger values disable paid calls. Run without `--offline` only if you intend to send repo metadata or a manual question and matching excerpts to the provider. Clear the variable before launching future sessions to restore the $0 limit.

### How the limit works

- The analyzer and manual Q&A share a ledger at `~/.demo-twin/api-spend-v1.json` across local processes and restarts. There is no automatic reset. File locking, a temporary file and atomic replacement protect reservations. A corrupt file or a stale lock prevents new paid calls. Preserve the ledger and reconcile outstanding requests against provider usage before taking recovery actions.
- The allowed model is [GPT-4o mini](https://developers.openai.com/api/docs/models/gpt-4o-mini) at standard text rates of $0.15 per million input tokens and $0.60 per million output tokens. Each request first reserves $0.020429 for up to 128,000 input tokens plus 2,048 output tokens, rounded up to the nearest millionth of a dollar. Usage settles at the reported token counts. Cached input counts at full price. Missing usage or network errors consume the full reservation. A crashed process leaves its reservation pending.
- The Companion badge warns at 80% including pending calls. The next call is refused if its reservation would exceed the limit. The app falls back to local answers or static analysis. Unpriced models and unmetered cloud Realtime sessions are disabled. A browser that has received a streaming credential could keep consuming tokens independently of the Hub.
- This is an application estimate for one OS user on one machine. It cannot enforce the provider invoice, price changes, taxes, other applications, accounts or machines, downstream services or manual tampering with the ledger. [ChatGPT and API billing are separate](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform). This meter does not count Codex plan usage.

## Reproduce the pilot

`pnpm lab:companion` runs the [frozen synthetic prompts](../evals/transcripts/presenter-pilot.json) through the cue matcher and the real Companion. Add `--screenshots` to save local UI captures under `.demo-twin/lab`. The questions and narration were generated once using a signed-in [Codex CLI in non-interactive mode](https://developers.openai.com/codex/noninteractive/). Replaying them needs neither Codex nor a key. They were used during development and do not estimate performance on unseen meetings.

The pilot blocks unexpected browser requests. It tests the card lifecycle, local draft citations, read-only audience channel, negative questions, a real driver action, pack isolation and a $0 budget. A synthetic audio track goes through Chromium's recorder, the Hub and a loopback server returning fixed text. The separate WebRTC simulation uses fake peers, credentials and session responses. This verifies application behavior around the transports. Real hearing accuracy, microphone permissions, network conditions, live API access and billing remain untested.
