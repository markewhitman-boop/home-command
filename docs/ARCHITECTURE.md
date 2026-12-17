# Architecture — Home Command Center

## Overview
- **Client**: Standalone SPA compiled by Vite (`base: './'`) for GitHub Pages and iPhone Home Screen PWA. Uses only the Supabase publishable key; all data access is gated by Supabase Auth + Row Level Security.
- **Database**: Isolated `home_mgt` Postgres schema inside shared Supabase project `noahmore-memory` (`kcsjrdratfiahvweaftv`). Never touches `public`, `inventory`, `my_places`, or `archive_noahmore`.
- **Storage**: Private bucket `home-mgt-mail` scoped by folder prefix `<auth.uid()>/<ingest_item_id>/...`.
- **Edge Functions** (`verify_jwt: false` at gateway for clean CORS/ES256 compatibility; strict `auth.getUser()` validation inside every function):
  - `home-mgt-scan-mail`: Downloads uploaded pages from `home-mgt-mail`, passes household members + existing entities as context to Gemini Flash, parses structured JSON, upserts/enriches `home_mgt.entities`, and moves the item to `needs_review` (or `junk`).
  - `home-mgt-calendar-sync`: Handles `status`, `discover_apple` (iCloud CalDAV PROPFIND), `discover_google` (Google Calendar API), `sync_source`/`sync_all` (Apple CalDAV REPORT, Google Events, HTTPS `.ics` with SSRF & work-masking guards), and `push_event` (two-way write-back with VALARM reminders).

## Data Model (`home_mgt`)
1. `household_members` — Assignable people/pets with color badges and optional `linked_user_id` for future family logins.
2. `entities` — Normalized vendors, utilities, doctors, pharmacies, schools (`unique(user_id, normalized_name)`).
3. `ingest_items` — Unified queue for physical mail (Phase 1) and Gmail/inbound email (Phase 2).
4. `tasks` — Prioritized "What / When / By Whom" household actions linked to entities, scans, and calendar reminders.
5. `calendar_sources` — Connected Apple CalDAV, Google, Work `.ics`, or Local calendars.
6. `calendar_events` — Unified cached/created schedule events with sync metadata.
7. `module_shares` — Foundation for revocable token-based component sharing in Phases 3–4.

## Roadmap
- **Phase 1 (Current)**: Command Center Dashboard, Batch Mail Scanner + Triage Inbox, Entity Timelines, Tasks, Multi-Calendar Sync (Apple/Google/Work `.ics`).
- **Phase 2**: Native Gmail API sync + Inbound Forward-to-Ingest email webhook + Daily/Weekly Digest email.
- **Phase 3**: Utility Bill Tracker & Payment Plans, Monthly Budget Planner, Grocery Budget + Shareable Shopping List (CSV import + SimpleFIN/Plaid ready).
- **Phase 4**: Medication Inventory & Refill Tracker (supply gauges, 1-tap pharmacy links, optional daily toggle), Cross-Source Trend/Anomaly Reports, and Component Sharing UI.
