import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// --- XML & ICS helpers (lightweight, zero external deps for fast cold starts) ---

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function extractXmlTag(xml: string, localName: string): string | null {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`, "i");
  const m = xml.match(re);
  return m ? decodeXmlEntities(m[1].trim()) : null;
}

function extractAllXmlBlocks(xml: string, localName: string): string[] {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}[^>]*>[\\s\\S]*?<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`, "gi");
  return xml.match(re) ?? [];
}

function resolveUrl(baseUrl: string, href: string): string {
  if (/^https?:\/\//i.test(href)) return href;
  return new URL(href, baseUrl).toString();
}

function unfoldIcs(ics: string): string[] {
  const normalized = ics.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  const lines: string[] = [];
  for (const line of rawLines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && lines.length > 0) {
      lines[lines.length - 1] += line.slice(1);
    } else {
      lines.push(line);
    }
  }
  return lines;
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function parseIcsDate(rawVal: string, params: string): { iso: string; allDay: boolean } | null {
  const val = rawVal.trim();
  // All-day YYYYMMDD
  if (/^\d{8}$/.test(val) || /VALUE=DATE/i.test(params)) {
    const m = val.match(/^(\d{4})(\d{2})(\d{2})/);
    if (!m) return null;
    return {
      iso: `${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`,
      allDay: true,
    };
  }
  // UTC YYYYMMDDTHHMMSSZ
  const utc = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (utc) {
    return {
      iso: `${utc[1]}-${utc[2]}-${utc[3]}T${utc[4]}:${utc[5]}:${utc[6]}.000Z`,
      allDay: false,
    };
  }
  // Floating / TZID YYYYMMDDTHHMMSS — treat as America/New_York offset if Eastern, else UTC
  const loc = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/);
  if (loc) {
    const year = Number(loc[1]);
    const month = Number(loc[2]);
    const day = Number(loc[3]);
    const hour = Number(loc[4]);
    const min = Number(loc[5]);
    const sec = Number(loc[6]);
    // Approximate Eastern DST offset (-04:00 Mar-Nov, -05:00 otherwise) when TZID mentions New_York/Eastern
    const isEastern = /New_York|Eastern/i.test(params) || !params;
    const isDst = month > 3 && month < 11;
    const offsetHours = isEastern ? (isDst ? 4 : 5) : 0;
    const dt = new Date(Date.UTC(year, month - 1, day, hour + offsetHours, min, sec));
    return { iso: dt.toISOString(), allDay: false };
  }
  return null;
}

interface ParsedEvent {
  uid: string;
  title: string;
  description: string | null;
  location: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
}

function parseIcsEvents(icsText: string, windowStartMs: number, windowEndMs: number): ParsedEvent[] {
  const lines = unfoldIcs(icsText);
  const events: ParsedEvent[] = [];
  let inEvent = false;
  let cur: Record<string, { val: string; params: string }> = {};

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      inEvent = true;
      cur = {};
      continue;
    }
    if (line === "END:VEVENT") {
      inEvent = false;
      const startParsed = cur["DTSTART"] ? parseIcsDate(cur["DTSTART"].val, cur["DTSTART"].params) : null;
      if (startParsed) {
        let endParsed = cur["DTEND"] ? parseIcsDate(cur["DTEND"].val, cur["DTEND"].params) : null;
        if (!endParsed) {
          const endMs = new Date(startParsed.iso).getTime() + (startParsed.allDay ? 86400000 : 3600000);
          endParsed = { iso: new Date(endMs).toISOString(), allDay: startParsed.allDay };
        }
        const sMs = new Date(startParsed.iso).getTime();
        const eMs = new Date(endParsed.iso).getTime();
        if (eMs >= windowStartMs && sMs <= windowEndMs) {
          events.push({
            uid: cur["UID"]?.val?.trim() || `${sMs}-${cur["SUMMARY"]?.val ?? "evt"}`,
            title: cur["SUMMARY"] ? unescapeIcsText(cur["SUMMARY"].val) : "(No title)",
            description: cur["DESCRIPTION"] ? unescapeIcsText(cur["DESCRIPTION"].val) : null,
            location: cur["LOCATION"] ? unescapeIcsText(cur["LOCATION"].val) : null,
            startAt: startParsed.iso,
            endAt: endParsed.iso,
            allDay: startParsed.allDay,
          });
        }
      }
      continue;
    }
    if (!inEvent) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const left = line.slice(0, colonIdx);
    const val = line.slice(colonIdx + 1);
    const semiIdx = left.indexOf(";");
    const propName = (semiIdx === -1 ? left : left.slice(0, semiIdx)).toUpperCase();
    const params = semiIdx === -1 ? "" : left.slice(semiIdx + 1);
    if (!cur[propName]) {
      cur[propName] = { val, params };
    }
  }
  return events;
}

function formatIcsUtc(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function formatIcsDateOnly(iso: string): string {
  return iso.slice(0, 10).replace(/-/g, "");
}

function buildIcsEvent(evt: {
  uid: string;
  title: string;
  description?: string | null;
  location?: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  reminderMinutes?: number;
}): string {
  const nowStamp = formatIcsUtc(new Date().toISOString());
  const dtStartLine = evt.allDay
    ? `DTSTART;VALUE=DATE:${formatIcsDateOnly(evt.startAt)}`
    : `DTSTART:${formatIcsUtc(evt.startAt)}`;
  const dtEndLine = evt.allDay
    ? `DTEND;VALUE=DATE:${formatIcsDateOnly(evt.endAt)}`
    : `DTEND:${formatIcsUtc(evt.endAt)}`;

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Home Command Center//EN",
    "BEGIN:VEVENT",
    `UID:${evt.uid}`,
    `DTSTAMP:${nowStamp}`,
    dtStartLine,
    dtEndLine,
    `SUMMARY:${escapeIcsText(evt.title)}`,
  ];
  if (evt.location) lines.push(`LOCATION:${escapeIcsText(evt.location)}`);
  if (evt.description) lines.push(`DESCRIPTION:${escapeIcsText(evt.description)}`);
  if (evt.reminderMinutes && evt.reminderMinutes > 0) {
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcsText(evt.title)}`,
      `TRIGGER:-PT${evt.reminderMinutes}M`,
      "END:VALARM",
    );
  }
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

function isSafeHttpsUrl(raw: string): string | null {
  const normalized = raw.trim().replace(/^webcal:\/\//i, "https://");
  try {
    const u = new URL(normalized);
    if (u.protocol !== "https:") return null;
    const h = u.hostname.toLowerCase();
    if (
      h === "localhost" ||
      h.endsWith(".local") ||
      h.startsWith("127.") ||
      h.startsWith("10.") ||
      h.startsWith("192.168.") ||
      h.startsWith("169.254.") ||
      h === "::1" ||
      h.startsWith("[::1]")
    ) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

// --- Apple iCloud CalDAV helpers ---

function getAppleAuthHeader(): string | null {
  const user = Deno.env.get("APPLE_CALDAV_USERNAME");
  const pass = Deno.env.get("APPLE_CALDAV_APP_PASSWORD");
  if (!user || !pass) return null;
  return "Basic " + btoa(`${user}:${pass}`);
}

async function discoverAppleCalendars() {
  const auth = getAppleAuthHeader();
  if (!auth) throw new Error("APPLE_CALDAV_USERNAME or APPLE_CALDAV_APP_PASSWORD secret is not set.");

  const base = "https://caldav.icloud.com/";
  const p1 = await fetch(base, {
    method: "PROPFIND",
    headers: {
      Authorization: auth,
      Depth: "0",
      "Content-Type": "application/xml; charset=utf-8",
    },
    body: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`,
  });
  if (!p1.ok) throw new Error(`Apple CalDAV auth failed (${p1.status}). Verify Apple ID and app-specific password.`);
  const xml1 = await p1.text();
  const principalBlock = extractXmlTag(xml1, "current-user-principal");
  const principalHref = principalBlock ? extractXmlTag(principalBlock, "href") : null;
  if (!principalHref) throw new Error("Could not locate Apple CalDAV principal URL.");
  const principalUrl = resolveUrl(base, principalHref);

  const p2 = await fetch(principalUrl, {
    method: "PROPFIND",
    headers: {
      Authorization: auth,
      Depth: "0",
      "Content-Type": "application/xml; charset=utf-8",
    },
    body: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>`,
  });
  if (!p2.ok) throw new Error(`Apple CalDAV home-set lookup failed (${p2.status}).`);
  const xml2 = await p2.text();
  const homeBlock = extractXmlTag(xml2, "calendar-home-set");
  const homeHref = homeBlock ? extractXmlTag(homeBlock, "href") : null;
  if (!homeHref) throw new Error("Could not locate Apple calendar-home-set.");
  const homeUrl = resolveUrl(principalUrl, homeHref);

  const p3 = await fetch(homeUrl, {
    method: "PROPFIND",
    headers: {
      Authorization: auth,
      Depth: "1",
      "Content-Type": "application/xml; charset=utf-8",
    },
    body: `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
  <d:prop>
    <d:displayname/>
    <d:resourcetype/>
    <a:calendar-color/>
  </d:prop>
</d:propfind>`,
  });
  if (!p3.ok) throw new Error(`Apple CalDAV calendar list failed (${p3.status}).`);
  const xml3 = await p3.text();
  const responses = extractAllXmlBlocks(xml3, "response");

  const calendars: Array<{ id: string; name: string; color: string }> = [];
  for (const resp of responses) {
    const rtype = extractXmlTag(resp, "resourcetype") ?? "";
    if (!/<(?:[a-zA-Z0-9_-]+:)?calendar\b/i.test(rtype)) continue;
    const href = extractXmlTag(resp, "href");
    const name = extractXmlTag(resp, "displayname");
    if (!href || !name) continue;
    // Skip reminders/tasks collections if marked non-VEVENT
    const rawColor = extractXmlTag(resp, "calendar-color") ?? "#38bdf8";
    const color = rawColor.startsWith("#") ? rawColor.slice(0, 7) : "#38bdf8";
    calendars.push({
      id: resolveUrl(homeUrl, href),
      name,
      color,
    });
  }
  return calendars;
}

async function fetchAppleEvents(calendarUrl: string, startIso: string, endIso: string) {
  const auth = getAppleAuthHeader();
  if (!auth) throw new Error("Apple CalDAV secrets are not configured.");

  const reportBody = `<?xml version="1.0" encoding="utf-8" ?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
    <c:calendar-data/>
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="VEVENT">
        <c:time-range start="${formatIcsUtc(startIso)}" end="${formatIcsUtc(endIso)}"/>
      </c:comp-filter>
    </c:comp-filter>
  </c:filter>
</c:calendar-query>`;

  const res = await fetch(calendarUrl, {
    method: "REPORT",
    headers: {
      Authorization: auth,
      Depth: "1",
      "Content-Type": "application/xml; charset=utf-8",
    },
    body: reportBody,
  });
  if (!res.ok) throw new Error(`Apple CalDAV REPORT failed (${res.status})`);
  const xml = await res.text();
  const blocks = extractAllXmlBlocks(xml, "response");
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();

  const out: Array<ParsedEvent & { href: string | null; etag: string | null }> = [];
  for (const block of blocks) {
    const hrefRaw = extractXmlTag(block, "href");
    const etag = extractXmlTag(block, "getetag");
    const calData = extractXmlTag(block, "calendar-data");
    if (!calData) continue;
    const parsed = parseIcsEvents(calData, startMs, endMs);
    for (const ev of parsed) {
      out.push({
        ...ev,
        href: hrefRaw ? resolveUrl(calendarUrl, hrefRaw) : null,
        etag,
      });
    }
  }
  return out;
}

// --- Google Calendar helpers ---

async function getGoogleAccessToken(): Promise<string> {
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  const refreshToken = Deno.env.get("GOOGLE_REFRESH_TOKEN");
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Google OAuth secrets (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN) are not configured.");
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Google token refresh failed (${res.status}): ${t.slice(0, 200)}`);
  }
  const j = await res.json();
  return j.access_token;
}

async function discoverGoogleCalendars() {
  const token = await getGoogleAccessToken();
  const res = await fetch("https://www.googleapis.com/calendar/v3/users/me/calendarList", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Google calendarList failed (${res.status})`);
  const j = await res.json();
  const items = Array.isArray(j.items) ? j.items : [];
  return items.map((c: Record<string, unknown>) => ({
    id: String(c.id),
    name: String(c.summaryOverride || c.summary || c.id),
    color: typeof c.backgroundColor === "string" ? c.backgroundColor : "#34d399",
    primary: Boolean(c.primary),
    accessRole: String(c.accessRole || "reader"),
  }));
}

async function fetchGoogleEvents(calendarId: string, startIso: string, endIso: string) {
  const token = await getGoogleAccessToken();
  const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`);
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("timeMin", startIso);
  url.searchParams.set("timeMax", endIso);
  url.searchParams.set("maxResults", "250");

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Google events fetch failed (${res.status})`);
  const j = await res.json();
  const items = Array.isArray(j.items) ? j.items : [];

  const out: Array<ParsedEvent & { etag: string | null }> = [];
  for (const item of items) {
    if (item.status === "cancelled") continue;
    const allDay = Boolean(item.start?.date && !item.start?.dateTime);
    const startAt = item.start?.dateTime
      ? new Date(item.start.dateTime).toISOString()
      : item.start?.date
      ? `${item.start.date}T00:00:00.000Z`
      : null;
    const endAt = item.end?.dateTime
      ? new Date(item.end.dateTime).toISOString()
      : item.end?.date
      ? `${item.end.date}T00:00:00.000Z`
      : null;
    if (!startAt || !endAt) continue;
    out.push({
      uid: String(item.id),
      title: String(item.summary || "(No title)"),
      description: typeof item.description === "string" ? item.description : null,
      location: typeof item.location === "string" ? item.location : null,
      startAt,
      endAt,
      allDay,
      etag: typeof item.etag === "string" ? item.etag : null,
    });
  }
  return out;
}

// --- Main Handler ---

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return jsonResponse({ error: "Missing Authorization header" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) return jsonResponse({ error: "Unauthorized" }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      db: { schema: "home_mgt" },
    });

    const body = await req.json();
    const action: string = body?.action ?? "status";

    if (action === "status") {
      return jsonResponse({
        gemini_configured: Boolean(Deno.env.get("GEMINI_API_KEY")),
        apple_caldav_configured: Boolean(
          Deno.env.get("APPLE_CALDAV_USERNAME") && Deno.env.get("APPLE_CALDAV_APP_PASSWORD"),
        ),
        google_configured: Boolean(
          Deno.env.get("GOOGLE_CLIENT_ID") &&
            Deno.env.get("GOOGLE_CLIENT_SECRET") &&
            Deno.env.get("GOOGLE_REFRESH_TOKEN"),
        ),
      });
    }

    if (action === "discover_apple") {
      const calendars = await discoverAppleCalendars();
      return jsonResponse({ calendars });
    }

    if (action === "discover_google") {
      const calendars = await discoverGoogleCalendars();
      return jsonResponse({ calendars });
    }

    if (action === "sync_source" || action === "sync_all") {
      let query = admin
        .from("calendar_sources")
        .select("*")
        .eq("user_id", user.id)
        .eq("is_enabled", true);

      if (action === "sync_source" && body?.calendar_source_id) {
        query = query.eq("id", body.calendar_source_id);
      }

      const { data: sources, error: srcErr } = await query;
      if (srcErr) return jsonResponse({ error: srcErr.message }, 500);

      const now = Date.now();
      const startIso = new Date(now - 14 * 86400000).toISOString();
      const endIso = new Date(now + 90 * 86400000).toISOString();
      const results: Array<{ id: string; name: string; count: number; error?: string }> = [];

      for (const src of sources ?? []) {
        if (src.provider === "local") continue;
        await admin
          .from("calendar_sources")
          .update({ sync_status: "syncing", sync_error: null })
          .eq("id", src.id);

        try {
          let rows: Array<Record<string, unknown>> = [];

          if (src.provider === "apple_caldav" && src.external_calendar_id) {
            const evts = await fetchAppleEvents(src.external_calendar_id, startIso, endIso);
            rows = evts.map((ev) => ({
              user_id: user.id,
              calendar_source_id: src.id,
              external_uid: ev.uid,
              external_href: ev.href,
              external_etag: ev.etag,
              title: ev.title,
              description: ev.description,
              location: ev.location,
              start_at: ev.startAt,
              end_at: ev.endAt,
              all_day: ev.allDay,
              event_type: "event",
              assigned_member_id: src.member_id,
              sync_state: "synced",
            }));
          } else if (src.provider === "google" && src.external_calendar_id) {
            const evts = await fetchGoogleEvents(src.external_calendar_id, startIso, endIso);
            rows = evts.map((ev) => ({
              user_id: user.id,
              calendar_source_id: src.id,
              external_uid: ev.uid,
              external_etag: ev.etag,
              title: ev.title,
              description: ev.description,
              location: ev.location,
              start_at: ev.startAt,
              end_at: ev.endAt,
              all_day: ev.allDay,
              event_type: "event",
              assigned_member_id: src.member_id,
              sync_state: "synced",
            }));
          } else if (src.provider === "ics_readonly" && src.external_calendar_id) {
            const safeUrl = isSafeHttpsUrl(src.external_calendar_id);
            if (!safeUrl) throw new Error("Invalid or non-HTTPS .ics feed URL.");
            const icsRes = await fetch(safeUrl);
            if (!icsRes.ok) throw new Error(`ICS feed HTTP ${icsRes.status}`);
            const icsText = await icsRes.text();
            const evts = parseIcsEvents(icsText, new Date(startIso).getTime(), new Date(endIso).getTime());

            rows = evts.map((ev) => {
              let title = ev.title;
              let description = ev.description;
              let location = ev.location;
              let eventType = "event";
              if (src.is_work_boundary) {
                eventType = "work_busy";
                if (src.work_mask_mode === "free_busy") {
                  title = "Work — Busy";
                  description = null;
                  location = null;
                } else if (src.work_mask_mode === "title_only") {
                  description = null;
                  location = null;
                }
              }
              return {
                user_id: user.id,
                calendar_source_id: src.id,
                external_uid: ev.uid,
                title,
                description,
                location,
                start_at: ev.startAt,
                end_at: ev.endAt,
                all_day: ev.allDay,
                event_type: eventType,
                assigned_member_id: src.member_id,
                sync_state: "synced",
              };
            });
          }

          if (rows.length > 0) {
            const { error: upErr } = await admin
              .from("calendar_events")
              .upsert(rows, { onConflict: "calendar_source_id,external_uid" });
            if (upErr) throw new Error(upErr.message);
          }

          await admin
            .from("calendar_sources")
            .update({ sync_status: "ok", sync_error: null, last_synced_at: new Date().toISOString() })
            .eq("id", src.id);

          results.push({ id: src.id, name: src.display_name, count: rows.length });
        } catch (syncErr) {
          const msg = syncErr instanceof Error ? syncErr.message : String(syncErr);
          await admin
            .from("calendar_sources")
            .update({ sync_status: "error", sync_error: msg.slice(0, 300) })
            .eq("id", src.id);
          results.push({ id: src.id, name: src.display_name, count: 0, error: msg });
        }
      }

      return jsonResponse({ results });
    }

    if (action === "push_event") {
      const {
        calendar_source_id,
        title,
        description,
        location,
        start_at,
        end_at,
        all_day = false,
        event_type = "appointment",
        assigned_member_id = null,
        entity_id = null,
        source_ingest_id = null,
        reminder_minutes = 60,
      } = body;

      if (!calendar_source_id || !title || !start_at || !end_at) {
        return jsonResponse({ error: "calendar_source_id, title, start_at, and end_at are required" }, 400);
      }

      const { data: src, error: srcErr } = await admin
        .from("calendar_sources")
        .select("*")
        .eq("id", calendar_source_id)
        .eq("user_id", user.id)
        .single();

      if (srcErr || !src) return jsonResponse({ error: "Calendar source not found" }, 404);

      let externalUid: string | null = null;
      let externalHref: string | null = null;
      let externalEtag: string | null = null;
      let syncState = "local_only";

      if (src.provider === "apple_caldav" && src.sync_direction === "two_way" && src.external_calendar_id) {
        const auth = getAppleAuthHeader();
        if (!auth) return jsonResponse({ error: "Apple CalDAV secrets are not configured." }, 503);

        externalUid = `home-mgt-${crypto.randomUUID()}@homecommand.local`;
        const baseCal = src.external_calendar_id.endsWith("/")
          ? src.external_calendar_id
          : `${src.external_calendar_id}/`;
        externalHref = `${baseCal}${encodeURIComponent(externalUid)}.ics`;
        const icsPayload = buildIcsEvent({
          uid: externalUid,
          title,
          description,
          location,
          startAt: start_at,
          endAt: end_at,
          allDay: Boolean(all_day),
          reminderMinutes: Number(reminder_minutes) || 60,
        });

        const putRes = await fetch(externalHref, {
          method: "PUT",
          headers: {
            Authorization: auth,
            "Content-Type": "text/calendar; charset=utf-8",
            "If-None-Match": "*",
          },
          body: icsPayload,
        });
        if (!putRes.ok) {
          const t = await putRes.text();
          return jsonResponse({ error: `Apple CalDAV PUT failed (${putRes.status}): ${t.slice(0, 200)}` }, 502);
        }
        externalEtag = putRes.headers.get("etag");
        syncState = "synced";
      } else if (src.provider === "google" && src.sync_direction === "two_way" && src.external_calendar_id) {
        const token = await getGoogleAccessToken();
        const gBody: Record<string, unknown> = {
          summary: title,
          description: description || undefined,
          location: location || undefined,
          start: all_day ? { date: String(start_at).slice(0, 10) } : { dateTime: start_at },
          end: all_day ? { date: String(end_at).slice(0, 10) } : { dateTime: end_at },
          reminders: {
            useDefault: false,
            overrides: [{ method: "popup", minutes: Number(reminder_minutes) || 60 }],
          },
        };
        const postRes = await fetch(
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(src.external_calendar_id)}/events`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(gBody),
          },
        );
        if (!postRes.ok) {
          const t = await postRes.text();
          return jsonResponse({ error: `Google Calendar create failed (${postRes.status}): ${t.slice(0, 200)}` }, 502);
        }
        const createdG = await postRes.json();
        externalUid = createdG.id;
        externalEtag = createdG.etag ?? null;
        syncState = "synced";
      }

      const { data: savedEvent, error: insErr } = await admin
        .from("calendar_events")
        .insert({
          user_id: user.id,
          calendar_source_id: src.id,
          external_uid: externalUid,
          external_href: externalHref,
          external_etag: externalEtag,
          title,
          description: description ?? null,
          location: location ?? null,
          start_at,
          end_at,
          all_day: Boolean(all_day),
          event_type,
          assigned_member_id,
          entity_id,
          source_ingest_id,
          sync_state: syncState,
        })
        .select("*")
        .single();

      if (insErr) return jsonResponse({ error: insErr.message }, 500);
      return jsonResponse({ event: savedEvent, pushed: syncState === "synced" });
    }

    return jsonResponse({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: msg }, 500);
  }
});
