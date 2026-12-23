# Acme Insights · Live Presenter Demo Script

Target URL: `http://localhost:4173`
Estimated runtime: 4 minutes

---

## Scene 1: Executive Home & Anomaly Alert

Welcome to Acme Insights. I'm signed in as Maya Rivera, Account Director at Halftone & Co., looking across all of our agency's brands. Right on the Home screen, Acme's governed KPI bento and Needs Attention feed flag our highest-priority issue immediately: **Oak & Ember TikTok CPA** jumped from **$38.70 to $46.95**, up 21% over the last 14 days.

Instead of opening three ad managers to verify the spike, let's pull up the governed evidence right from this alert card.

[Click Show evidence]

Here inside the evidence dialog we can inspect the exact 14-day CPA trajectory, the Snowflake mart filter, and the creative-level breakdown showing `Porch Makeover 15s` running at `$84.90` CPA while `Firepit Bundle UGC` sits at `$31.40`. Let's ask Acme's AI analyst to explain why this happened.

[Click Ask why]

---

## Scene 2: Ask Acme AI Root-Cause Streaming

Clicking **Ask why** takes us straight into **Ask Acme** and streams a governed root-cause explanation in real time. Notice how the answer cites our governed marts and waits until streaming completes before surfacing the next logical follow-up chip. Let's drill into which specific TikTok creative is driving the spike.

[Click follow-up "Which TikTok creative is driving it?"]

Ask Acme isolates `Porch Makeover 15s` at 42% of TikTok spend and +120% vs target because frequency climbed from 2.1x to 4.9x. Let's ask for a concrete budget reallocation recommendation.

[Fill assistant with "What should we pause first?" then Click Send]

---

## Scene 3: Natural Language Search & Query Transparency

Next, let's jump to **Natural Search** so an account manager can explore ad-hoc questions in plain English without writing SQL.

[Click Natural Search]
[Fill search with "CPA by platform, last 14 days" then Click Run search]

We immediately get a clean table comparing TikTok, Meta, and Google across our governed brands. And whenever a client asks how the numbers were calculated, we can inspect the exact query interpretation and Row-Level Security predicate.

[Click How Acme read this]

---

## Scene 4: Performance Deep-Dive & Governed PDF Export

Let's switch over to the **Performance** tab to inspect our interactive channel chart and share a governed snapshot with the client team.

[Click Performance]
[Filter Platform to TikTok]
[Click TikTok chart point]

Filtering to TikTok dynamically updates the SVG chart to compare channel CPA alongside individual creatives, and clicking the TikTok data point highlights **Porch Makeover 15s +120% vs target** right in the inline breakdown panel. Now let's export a governed PDF snapshot for our weekly client review.

[Click Export PDF]

---

## Scene 5: Multi-Tenant Row-Level Security Isolation

Finally, let's prove strict multi-tenant isolation. If I switch workspaces to **Brightline Solar** — a completely separate agency tenant — every view immediately scopes to `tenant_id = 'brightline_solar'`.

[Select Workspace "Brightline Solar"]
[Click Ask Acme]
[Fill assistant with "Show Oak & Ember TikTok CPA" then Click Send]

Even when someone explicitly asks the AI analyst for Oak & Ember data, Row-Level Security enforces tenant isolation before query execution and returns a clear scoped no-data security response — zero cross-tenant leakage.
