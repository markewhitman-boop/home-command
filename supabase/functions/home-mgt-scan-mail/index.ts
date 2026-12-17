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

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function guessMimeType(path: string, fallback = "image/jpeg"): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".heic")) return "image/heic";
  if (lower.endsWith(".heif")) return "image/heif";
  return fallback;
}

const VALID_ENTITY_TYPES = new Set([
  "utility", "medical", "pharmacy", "financial", "school",
  "government", "insurance", "retail", "home_service", "vendor", "other",
]);

const VALID_URGENCY = new Set(["critical", "high", "normal", "low", "fyi"]);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return jsonResponse({ error: "Missing Authorization header" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

    // Verify user JWT explicitly
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const body = await req.json();
    const ingestItemId: string | undefined = body?.ingest_item_id;
    if (!ingestItemId) {
      return jsonResponse({ error: "ingest_item_id is required" }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      db: { schema: "home_mgt" },
    });

    // Fetch item and verify ownership
    const { data: item, error: itemErr } = await admin
      .from("ingest_items")
      .select("*")
      .eq("id", ingestItemId)
      .eq("user_id", user.id)
      .single();

    if (itemErr || !item) {
      return jsonResponse({ error: "Ingest item not found" }, 404);
    }

    const geminiKey = Deno.env.get("GEMINI_API_KEY");
    if (!geminiKey) {
      await admin
        .from("ingest_items")
        .update({
          status: "failed",
          error_message: "GEMINI_API_KEY secret is not configured in Supabase Edge Function secrets.",
        })
        .eq("id", ingestItemId);

      return jsonResponse(
        {
          error: "GEMINI_API_KEY secret is not configured on Supabase yet.",
          missing_secret: "GEMINI_API_KEY",
        },
        503,
      );
    }

    const filePaths: string[] = Array.isArray(item.file_paths) ? item.file_paths : [];
    if (filePaths.length === 0) {
      return jsonResponse({ error: "No files attached to this ingest item" }, 400);
    }

    // Load household context (existing entities & members) for smarter linking
    const [entitiesRes, membersRes] = await Promise.all([
      admin.from("entities").select("id, name, entity_type, default_category").eq("user_id", user.id).limit(100),
      admin.from("household_members").select("id, name, role").eq("user_id", user.id).eq("is_active", true),
    ]);

    const existingEntities = entitiesRes.data ?? [];
    const members = membersRes.data ?? [];

    // Download uploaded pages from private Storage bucket
    const inlineParts: Array<{ inline_data: { mime_type: string; data: string } }> = [];
    for (const path of filePaths.slice(0, 8)) {
      if (!path.startsWith(`${user.id}/`)) {
        return jsonResponse({ error: "Invalid file path ownership" }, 403);
      }
      const { data: blob, error: dlErr } = await admin.storage
        .from("home-mgt-mail")
        .download(path);
      if (dlErr || !blob) {
        throw new Error(`Failed to download ${path}: ${dlErr?.message ?? "unknown"}`);
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      inlineParts.push({
        inline_data: {
          mime_type: blob.type || guessMimeType(path),
          data: uint8ToBase64(bytes),
        },
      });
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const prompt = `You are an elite home management assistant analyzing scanned household mail (one or more pages of the same mail piece).
Today's date is ${todayIso}.

Known household members:
${JSON.stringify(members.map((m) => ({ name: m.name, role: m.role })))}

Known household vendors/entities (reuse exact name if this mail is from one of them):
${JSON.stringify(existingEntities.map((e) => ({ name: e.name, entity_type: e.entity_type })))}

Extract structured, actionable information strictly as valid JSON matching this schema:
{
  "title": "Short clear headline, e.g. 'National Grid Electric Bill - $184.20' or 'Dr. Patel Appointment Reminder'",
  "sender_name": "Clean canonical organization or sender name",
  "entity_type": "utility|medical|pharmacy|financial|school|government|insurance|retail|home_service|vendor|other",
  "category": "bill|utility|medical|medication|financial|school|home|insurance|government|appointment|delivery|promo|general",
  "is_junk": false,
  "priority_score": 0 to 100 integer (90-100 overdue/urgent legal/medical/shutoff, 70-89 bills due soon/appointments/refills, 40-69 routine action, 10-39 fyi/statements, 0-9 junk/promo),
  "urgency_band": "critical|high|normal|low|fyi",
  "due_date": "YYYY-MM-DD or null",
  "amount_cents": integer cents (e.g. 18420 for $184.20) or null,
  "assigned_member_name": "Exact name from known household members if clearly addressed to or for them, else null",
  "portal_url": "HTTPS payment/account/portal URL printed on document or null",
  "phone": "Customer service or office phone number or null",
  "email": "Contact email or null",
  "account_hint": "ONLY the last 4 digits/characters of an account/policy/Rx number (NEVER full account numbers) or null",
  "summary": "2-3 concise plain-English sentences explaining what this is, what needs to happen, and any notable changes or trends visible (e.g. usage up vs last month, autopay status, rate notice).",
  "key_facts": ["Up to 5 short scannable bullet strings: amounts, dates, usage/trend figures, autopay status, Rx/policy details"],
  "action_links": [
    { "label": "Pay Online", "url": "https://...", "type": "portal|phone|email|map|other" }
  ],
  "suggested_actions": [
    {
      "type": "task|calendar_event",
      "title": "Actionable title e.g. 'Pay National Grid bill ($184.20)' or 'Dental cleaning - Sarah'",
      "due_date": "YYYY-MM-DD or null",
      "start_time": "HH:MM (24h local) or null",
      "notes": "Short helpful detail",
      "priority_score": 0 to 100,
      "event_type": "appointment|bill_due|med_refill|task_due|event"
    }
  ]
}

Rules:
- Never include full credit card, SSN, or bank account numbers in any field.
- If the bill says "AutoPay" or "Do Not Pay", mention that clearly in summary & key_facts and lower priority_score accordingly.
- If it is promotional/junk mail with no real action needed, set is_junk=true, urgency_band="fyi", priority_score <= 10, suggested_actions=[].
- For phone numbers in action_links, format url as "tel:+1XXXXXXXXXX" when possible.
- Return ONLY JSON.`;

    const model = Deno.env.get("GEMINI_MODEL") || "gemini-2.5-flash";
    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: prompt }, ...inlineParts],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json",
          },
        }),
      },
    );

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      await admin
        .from("ingest_items")
        .update({ status: "failed", error_message: `Gemini API error (${geminiRes.status}): ${errText.slice(0, 300)}` })
        .eq("id", ingestItemId);
      return jsonResponse({ error: "Gemini API call failed", details: errText.slice(0, 300) }, 502);
    }

    const geminiJson = await geminiRes.json();
    const rawText: string =
      geminiJson?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";

    let parsed: Record<string, unknown>;
    try {
      const cleaned = rawText.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
      parsed = JSON.parse(cleaned);
    } catch {
      await admin
        .from("ingest_items")
        .update({ status: "failed", error_message: "Failed to parse AI JSON response." })
        .eq("id", ingestItemId);
      return jsonResponse({ error: "Invalid JSON returned by AI" }, 502);
    }

    // Match or upsert entity
    let entityId: string | null = item.entity_id ?? null;
    const senderName = typeof parsed.sender_name === "string" ? parsed.sender_name.trim() : "";
    if (senderName) {
      const normalized = senderName.toLowerCase();
      const matched = existingEntities.find((e) => e.name.trim().toLowerCase() === normalized);
      const entityType = VALID_ENTITY_TYPES.has(String(parsed.entity_type))
        ? String(parsed.entity_type)
        : "vendor";

      if (matched) {
        entityId = matched.id;
        // Opportunistically enrich missing contact fields
        const patch: Record<string, unknown> = {};
        if (typeof parsed.portal_url === "string" && parsed.portal_url.startsWith("http")) patch.portal_url = parsed.portal_url;
        if (typeof parsed.phone === "string" && parsed.phone.trim()) patch.phone = parsed.phone.trim();
        if (typeof parsed.email === "string" && parsed.email.includes("@")) patch.email = parsed.email.trim();
        if (typeof parsed.account_hint === "string" && parsed.account_hint.trim()) patch.account_hint = parsed.account_hint.trim().slice(-8);
        if (Object.keys(patch).length > 0) {
          await admin.from("entities").update(patch).eq("id", matched.id);
        }
      } else {
        const { data: createdEntity } = await admin
          .from("entities")
          .upsert(
            {
              user_id: user.id,
              name: senderName,
              entity_type: entityType,
              portal_url: typeof parsed.portal_url === "string" && parsed.portal_url.startsWith("http") ? parsed.portal_url : null,
              phone: typeof parsed.phone === "string" ? parsed.phone.trim() || null : null,
              email: typeof parsed.email === "string" && parsed.email.includes("@") ? parsed.email.trim() : null,
              account_hint: typeof parsed.account_hint === "string" ? parsed.account_hint.trim().slice(-8) || null : null,
              default_category: typeof parsed.category === "string" ? parsed.category : "general",
            },
            { onConflict: "user_id,normalized_name" },
          )
          .select("id")
          .single();
        if (createdEntity?.id) entityId = createdEntity.id;
      }
    }

    // Match household member
    let assignedMemberId: string | null = item.assigned_member_id ?? null;
    if (typeof parsed.assigned_member_name === "string" && parsed.assigned_member_name.trim()) {
      const target = parsed.assigned_member_name.trim().toLowerCase();
      const foundMember = members.find((m) => m.name.trim().toLowerCase() === target);
      if (foundMember) assignedMemberId = foundMember.id;
    }

    const priorityScore = Math.max(0, Math.min(100, Math.round(Number(parsed.priority_score ?? 50))));
    const urgencyBand = VALID_URGENCY.has(String(parsed.urgency_band))
      ? String(parsed.urgency_band)
      : priorityScore >= 85
      ? "critical"
      : priorityScore >= 65
      ? "high"
      : priorityScore >= 35
      ? "normal"
      : "low";

    const isJunk = Boolean(parsed.is_junk);
    const dueDate =
      typeof parsed.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.due_date)
        ? parsed.due_date
        : null;
    const amountCents =
      typeof parsed.amount_cents === "number" && Number.isFinite(parsed.amount_cents)
        ? Math.round(parsed.amount_cents)
        : null;

    const updatePayload = {
      status: isJunk ? "junk" : "needs_review",
      title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : senderName || "Scanned Mail",
      sender_raw: senderName || null,
      entity_id: entityId,
      assigned_member_id: assignedMemberId,
      category: typeof parsed.category === "string" ? parsed.category : "general",
      priority_score: priorityScore,
      urgency_band: urgencyBand,
      due_date: dueDate,
      amount_cents: amountCents,
      summary: typeof parsed.summary === "string" ? parsed.summary : null,
      key_facts: Array.isArray(parsed.key_facts) ? parsed.key_facts : [],
      action_links: Array.isArray(parsed.action_links) ? parsed.action_links : [],
      suggested_actions: Array.isArray(parsed.suggested_actions) ? parsed.suggested_actions : [],
      extracted_json: parsed,
      error_message: null,
    };

    const { data: updated, error: updErr } = await admin
      .from("ingest_items")
      .update(updatePayload)
      .eq("id", ingestItemId)
      .select("*, entity:entities(*)")
      .single();

    if (updErr) {
      return jsonResponse({ error: updErr.message }, 500);
    }

    return jsonResponse({ item: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: msg }, 500);
  }
});
