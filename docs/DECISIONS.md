# Decisions Log

| Date | Decision | Rationale |
| --- | --- | --- |
| 2026-12-16 | Use isolated `home_mgt` schema inside existing Supabase project `noahmore-memory` | Consolidates personal Supabase projects while strictly isolating household data and storage (`home-mgt-mail`) from other schemas. |
| 2026-12-16 | Single Admin login first + `household_members` records + day-one `module_shares` table | Fastest path to daily iPhone use without schema rework when adding family logins or revocable no-login share links later. |
| 2026-12-16 | Gemini Flash via Supabase Edge Function (`home-mgt-scan-mail`) | Handles multi-page photos and PDFs natively in one call, keeps API key off the browser, and outputs structured JSON for 1-tap triage. |
| 2026-12-16 | Batch Mail Capture → Triage Inbox Confirm before committing | Lets Mark rapidly snap an entire stack of mail while preventing occasional OCR errors from silently polluting budgets or calendars. |
| 2026-12-16 | Apple Calendar via iCloud CalDAV two-way + Google OAuth two-way + Work Outlook read-only `.ics` | Keeps iPhone Calendar as the live source of truth for family appointments/reminders while keeping work credentials strictly outside personal infrastructure. |
| 2026-12-16 | Dark-slate / warm-neutral Command Center UI on Vite + React + TS + Tailwind | High-contrast rings/gauges for quick iPhone scanning, central Quick-Scan tab button, modular codebase ready for Phases 2–4, static GitHub Pages output. |
| 2026-12-16 | Edge Functions use explicit `auth.getUser()` inside handler (`verify_jwt: false` at gateway) | Prevents CORS preflight and modern ES256/publishable-key gateway rejections while enforcing strict authenticated user ownership on every request. |
