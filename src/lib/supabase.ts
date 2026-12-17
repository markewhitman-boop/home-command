import { createClient } from "@supabase/supabase-js";

// Publishable client-side credentials for noahmore-memory (RLS enforces all table/storage access)
export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || "https://kcsjrdratfiahvweaftv.supabase.co";

export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  "sb_publishable_g6P28IepSJSWbqMEnXKfhg_1sigozkI";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  db: { schema: "home_mgt" },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

export async function invokeHomeFunction<T = Record<string, unknown>>(
  functionName: "home-mgt-scan-mail" | "home-mgt-calendar-sync",
  payload: Record<string, unknown>,
): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    throw new Error("You must be signed in to run this action.");
  }

  const res = await fetch(`${SUPABASE_URL}/functions/v1/${functionName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as { error?: string; message?: string })?.error ||
      (data as { message?: string })?.message ||
      `Edge function ${functionName} failed (${res.status})`;
    const err = new Error(msg) as Error & { missing_secret?: string; status?: number };
    err.missing_secret = (data as { missing_secret?: string })?.missing_secret;
    err.status = res.status;
    throw err;
  }

  return data as T;
}
