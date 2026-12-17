# Setup Guide & Dashboard-Only Steps

## 1. Supabase Dashboard (`noahmore-memory`) — Required Once

SQL migrations (`001_home_mgt_init.sql`, `002_home_mgt_storage.sql`) and Edge Functions (`home-mgt-scan-mail`, `home-mgt-calendar-sync`) are already applied. Complete these dashboard-only settings:

### A. Expose the `home_mgt` schema
1. Open Supabase Dashboard → **`noahmore-memory`** → **Project Settings** → **Data API**.
2. Under **Exposed schemas**, append `home_mgt` to the existing list:
   `public, graphql_public, inventory, my_places, home_mgt`
3. Click **Save**.

### B. Add Auth Redirect URLs (for Magic Link / Password Reset)
1. Go to **Authentication** → **URL Configuration**.
2. Add both:
   - `http://localhost:5173/**`
   - `https://<your-github-username>.github.io/<your-repo-name>/**`

### C. Add Edge Function Secrets
Go to **Edge Functions** → **Secrets** (or **Project Settings → Edge Functions → Secrets**) and add:

| Secret Name | Required For | Where to Get It |
| --- | --- | --- |
| `GEMINI_API_KEY` | Mail Scanner AI OCR & Triage | Google AI Studio → Get API Key |
| `APPLE_CALDAV_USERNAME` | Apple Calendar 2-way sync | Your Apple ID email (e.g. `you@icloud.com`) |
| `APPLE_CALDAV_APP_PASSWORD` | Apple Calendar 2-way sync | `account.apple.com` → Sign-In & Security → App-Specific Passwords → Generate (`xxxx-xxxx-xxxx-xxxx`) |
| `GOOGLE_CLIENT_ID` | Google Calendar 2-way sync (and Phase 2 Gmail) | Google Cloud Console → OAuth 2.0 Client |
| `GOOGLE_CLIENT_SECRET` | Google Calendar 2-way sync | Same OAuth 2.0 Client |
| `GOOGLE_REFRESH_TOKEN` | Google Calendar 2-way sync | OAuth Playground with `https://www.googleapis.com/auth/calendar` scope |

> **Work Outlook boundary:** Never add work passwords or OAuth tokens here. If your org permits publishing a read-only free/busy `.ics` link from Outlook on the Web (Settings → Calendar → Shared calendars → Publish a calendar → "Can view when I'm busy"), paste that `.ics` link directly inside the app's **Settings → Calendars** panel with **Work Boundary Masking = Free/Busy Only**.

## 2. Local Development
```powershell
npm install
npm run dev
```

## 3. Deploy to GitHub Pages
1. Create a GitHub repository and push this folder to `main`.
2. In GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. On iPhone Safari, open your GitHub Pages URL → **Share → Add to Home Screen** for the full-screen PWA experience.
