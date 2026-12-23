# Acme Insights · Sample Analytics Fixture App

**Acme Insights** is a self-contained React + Vite B2B SaaS Marketing Analytics demo application built for this repository; every company, person and number in it is fictional. It runs 100% locally with zero backend or external API keys required, making it a deterministic testbed for Demo Twin's browser drivers, Chrome MV3 extension, Playwright eval suite, repo analyzer, and live Q&A flashcards.

## Tech Stack

- **UI Framework:** React 19 + TypeScript 5.7
- **Bundler / Dev Server:** Vite 6 (`http://localhost:4173`)
- **State & Data:** Zero-backend deterministic mock data engine (`src/data/mockData.ts`) modeling multi-tenant Snowflake marts (`MARTS.CAMPAIGN_PERFORMANCE_DAILY` and `MARTS.CREATIVE_PERFORMANCE_DAILY`)
- **Charts & Modals:** Accessible inline SVG charts and WAI-ARIA modal dialogs with zero third-party chart dependencies

## Local Development

Run from the monorepo root:

```bash
pnpm --filter @demo-twin/sample-app dev
pnpm --filter @demo-twin/sample-app typecheck
pnpm --filter @demo-twin/sample-app build
```

The dev server starts on `http://localhost:4173`.

## Demo Highlights

- **Multi-Tenant Workspace Switcher (`Header.tsx`):** Switch between `All Clients` (Halftone & Co. agency — Maya Rivera), `Oak & Ember Home` (single-brand portal — Daniel Okafor), and `Brightline Solar` (isolated tenant — Priya Shah) to test strict Row-Level Security (RLS).
- **Executive Home & Anomaly Evidence (`HomeView.tsx`):** Displays KPI bento metrics and "Needs Attention" alert cards (`[data-ui="alert"]`), led by **Oak & Ember TikTok CPA** (`$38.70 → $46.95 (+21%)`). Clicking **Show evidence** opens a governed evidence modal (`alert-evidence-dialog`) with creative attribution rows and an **Ask why** CTA that transitions directly into Ask Acme.
- **Natural Search (`SearchView.tsx`):** Controlled plain-English search (`search-app-input`) with deterministic tables, query interpretation disclosure (**How Acme read this**), and automatic tenant-isolation enforcement (`search-no-data`) when querying out-of-scope tenants such as `"Brightline"` or `"unauthorized"`.
- **Ask Acme Streaming AI Analyst (`AssistantView.tsx`):** Controlled textarea (`assistant-composer-input`) that renders a user bubble, streams chunked replies over ~450ms (`assistant-streaming` → `assistant-answer`), reveals contextual follow-up chips (`assistant-follow-up`) only after streaming completes, and returns a scoped security guardrail (`assistant-no-data`) on cross-tenant prompts.
- **Interactive Performance Analytics & Export (`PerformanceView.tsx`):** Dynamic SVG CPA vs Target chart (`cpa-chart`) filtered by platform (`All`, `TikTok`, `Meta`, `Google`), clickable platform data points (`chart-point-tiktok`, `chart-point-meta`, `chart-point-google`) revealing creative breakdowns (`Porch Makeover 15s +120% vs target`), and governed PDF snapshot export (`export-pdf` → `export-status`).

## Key UI Automation Selectors

| Selector (`data-ui`) | View | Element |
| --- | --- | --- |
| `tenant-switcher` | Header | Workspace tenant `<select>` |
| `active-workspace` | Header | Active tenant & RLS scope badge |
| `nav-home`, `nav-search`, `nav-assistant`, `nav-performance` | Header | Primary navigation tabs |
| `alert`, `alert-evidence-toggle`, `alert-evidence-dialog`, `alert-evidence-ask` | Home | Needs Attention alerts and evidence modal |
| `search-app-input`, `search-run`, `search-interpretation-toggle`, `search-interpretation`, `search-no-data` | Natural Search | Search bar, results, SQL interpretation, and RLS empty state |
| `assistant-composer-input`, `assistant-submit`, `assistant-user-message`, `assistant-streaming`, `assistant-answer`, `assistant-follow-up`, `assistant-no-data` | Ask Acme | AI analyst composer, streaming status, answer, follow-up chip, and cross-tenant guard |
| `platform-filter`, `cpa-chart`, `chart-point-tiktok`, `chart-point-meta`, `chart-point-google`, `export-pdf`, `export-status` | Performance | Channel filter, SVG chart points, inline breakdown, and PDF export toast |

## Further Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Row-Level Security, AI streaming, Data API caching, export pipeline, and React controlled input architecture
- [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md) — Scene-by-scene presenter narration script and stage directions
