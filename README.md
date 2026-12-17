# Home Command Center

Mobile-first household management dashboard and ingestion platform built for iPhone Safari (Home Screen PWA) and desktop.

## Phase 1 Capabilities (Live)
- **Visual Command Center**: Priority rings, triage queue gauges, workload meters per household member, upcoming schedule strip, and filterable/sortable priority queue.
- **Batch Mail Scanner + Triage Inbox**: Multi-page iPhone camera, photo library, or PDF capture → private Supabase Storage → Gemini Flash OCR & extraction → normalized Vendor/Entity linking, priority scoring, actionable links, and 1-tap Confirm into Tasks & Calendar reminders.
- **Unified Multi-Calendar Hub**: Two-way Apple Calendar (iCloud CalDAV) and Google Calendar sync, plus read-only free/busy `.ics` support for Work Outlook (with strict work-boundary masking and zero work credentials stored).
- **Entity / Vendor Timelines**: Tap any vendor, utility, or provider to inspect every linked scan, task, appointment, portal URL, and phone number in one place.

## Stack
- **Frontend**: Vite + React 19 + TypeScript + Tailwind CSS v4 → static PWA on GitHub Pages
- **Backend**: Isolated `home_mgt` schema in Supabase project `noahmore-memory` (`kcsjrdratfiahvweaftv`), private Storage bucket `home-mgt-mail`, RLS on all tables
- **Server-Side Functions**: `home-mgt-scan-mail` (Gemini Flash) & `home-mgt-calendar-sync` (Apple CalDAV, Google Calendar, Work `.ics`)

## Docs
- [Architecture](docs/ARCHITECTURE.md)
- [Decisions Log](docs/DECISIONS.md)
- [Setup & Dashboard Steps](docs/SETUP.md)
- [Migrations](migrations/)
