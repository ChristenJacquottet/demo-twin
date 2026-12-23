# Acme Insights · Architecture Guide

This document describes the architecture and invariants implemented in `fixtures/sample-app` and how they mirror the production deployment of the fictional Acme Insights product.

## Row-Level Security (RLS) & Tenant Isolation

- **Attribute-Based Access Control (ABAC):** Every user session resolves to an immutable `tenant_id` and allowed `brand_id` set before any analytics query runs (`src/data/mockData.ts`, `TENANT_PROFILES`).
- **Three isolated workspace scopes:**
  - `All Clients` (Maya Rivera, Halftone & Co. agency): `tenant_id = 'halftone_agency' AND brand_id IN ('oak_ember', 'northwind', 'verve')`.
  - `Oak & Ember Home` (Daniel Okafor, Brand Portal): `tenant_id = 'halftone_agency' AND brand_id = 'oak_ember'`.
  - `Brightline Solar` (Priya Shah, Brightline Media): `tenant_id = 'brightline_solar' AND brand_id = 'brightline_solar'`.
- **Single governed predicate everywhere:** In production, Acme's backend mints short-lived (5-minute) trusted auth tokens carrying ABAC session variables so the warehouse and the analytics layer apply one row-security rule across dashboards, Natural Search, Data API, and Ask Acme.
- **No-data security behavior (zero leakage):**
  - When a user in `All Clients` or `Oak & Ember Home` searches for `"Brightline"` or `"unauthorized"` in Natural Search (`src/components/SearchView.tsx`), the query returns 0 rows and renders `[data-ui="search-no-data"]` (`"No accessible data for your current tenant scope"`).
  - When a user in `Brightline Solar` asks **Ask Acme** (`src/components/AssistantView.tsx`) about `"Oak & Ember"`, the assistant filters out cross-tenant rows prior to grounding and renders `[data-ui="assistant-no-data"]` explaining the active `tenant_id = 'brightline_solar'` restriction.
  - Switching workspaces via `[data-ui="tenant-switcher"]` (`src/App.tsx`, `handleTenantChange`) immediately cancels active streams, clears prior chat messages, resets filters, and recomputes search results so cached client state can never leak across tenants.

## AI Streaming & Follow-Up Chips

- **Two-phase streaming lifecycle (`src/App.tsx`, `src/components/AssistantView.tsx`):**
  - Submitting a question (via composer `Send`, pressing `Enter`, clicking `Ask why` inside Home's evidence modal, or clicking a follow-up chip) immediately appends a user bubble (`[data-ui="assistant-user-message"]`).
  - While the response is generating (~450ms across 6 progressive token chunks at 75ms intervals), the UI renders `[data-ui="assistant-streaming"]` with incremental text and a pulsing activity indicator.
  - Once all chunks complete, `[data-ui="assistant-streaming"]` unmounts and the final grounded bubble mounts as `[data-ui="assistant-answer"]` (or `[data-ui="assistant-no-data"]` for blocked cross-tenant queries) with governed table citations.
- **Deferred follow-up chips:** Suggested follow-up chips (`[data-ui="assistant-follow-up"]`, such as `"Which TikTok creative is driving it?"`) render **only after streaming finishes** on the latest valid assistant reply, preventing premature clicks and guaranteeing deterministic automation timing.
- **Creative-level root-cause grounding:** Follow-up questions drill from platform anomalies (`Oak & Ember TikTok CPA $38.70 → $46.95, +21%`) down to creative attribution (`Porch Makeover 15s` at `$84.90 CPA`, `+120% vs target`, vs `Firepit Bundle UGC` at `$31.40 CPA`).

## Data API & Caching

- **Governed mart layer:** Home KPI cards (`getKpisForTenant`), Needs Attention anomaly cards (`getAlertsForTenant`), Natural Search (`runDeterministicSearch`), and Performance charts (`getPerformancePoints`) all query the same canonical tenant-scoped models (`MARTS.CAMPAIGN_PERFORMANCE_DAILY` and `MARTS.CREATIVE_PERFORMANCE_DAILY`).
- **Tenant-keyed caching invariant:** In production, server-side Data API (`searchdata`) responses and Insights summaries are cached using composite keys of `(tenant_id, brand_scope, normalized_query_hash, time_window, platform_filter)` with short TTLs (5–15 minutes). Keys never omit `tenant_id`, preventing cross-tenant cache poisoning.
- **Transparent query interpretation:** Natural Search exposes a **How Acme read this** toggle (`[data-ui="search-interpretation-toggle"]`) that reveals `[data-ui="search-interpretation"]` — displaying parsed metrics, group-by dimensions, time window, governed source table, and the exact injected RLS predicate.
- **Local deterministic execution:** In this fixture app, all data API calls resolve synchronously and deterministically in-memory with zero network calls so offline demos and automated evaluations are fast and repeatable.

## Export Pipeline

- **Governed PDF snapshot export (`src/components/PerformanceView.tsx`):** Clicking **Export PDF** (`[data-ui="export-pdf"]`) captures the active view's exact tenant scope (`tenant_id`), active workspace label, and active platform filter (`All`, `TikTok`, `Meta`, `Google`).
- **RLS-enforced export payload:** Exports never run with elevated service-account privileges; they inherit the caller's session token so an exported PDF from `Brightline Solar` or `Oak & Ember Home` can only contain rows permitted for that tenant.
- **Verification feedback:** Upon export, the UI renders a non-blocking verification banner (`[data-ui="export-status"]`) containing the deterministic filename (e.g., `Acme_Insights_Performance_All_Clients_TikTok.pdf`) and verified RLS scope audit stamp.

## React State & Controlled Inputs

- **Standard controlled form bindings:** Both Natural Search (`[data-ui="search-app-input"]`) and Ask Acme (`[data-ui="assistant-composer-input"]`) bind React `value` state and standard `onChange` handlers, allowing both human typing and automation tools (such as Demo Twin's Chrome MV3 extension using native `HTMLInputElement` / `HTMLTextAreaElement` prototype setters plus `InputEvent`) to update React state cleanly character by character.
- **Keyboard ergonomics:** Natural Search supports `Enter` submission via semantic `<form onSubmit>` handling; Ask Acme supports `Enter` to send and `Shift+Enter` for multiline notes; Evidence modals close cleanly on `Escape` or backdrop click; SVG chart points implement `role="button"`, `tabIndex={0}`, and `Enter`/`Space` activation.
- **Resilient multi-strategy locators:** Every interactive element pairs a stable `data-ui` hook with accessible `<label htmlFor>`, `aria-label`, semantic ARIA roles (`tab`, `dialog`, `button`, `status`), and descriptive `placeholder` text.
- **StrictMode-safe timer lifecycle:** Streaming timers in `src/App.tsx` are tracked in `timersRef` and cleared on unmount, new submissions, or workspace switches, preventing orphaned state updates under React 19 `StrictMode`.
