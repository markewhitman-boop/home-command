export type TabKey = "home" | "triage" | "calendar" | "tasks" | "hub";

export type UrgencyBand = "critical" | "high" | "normal" | "low" | "fyi";

export interface HouseholdMember {
  id: string;
  user_id: string;
  name: string;
  initials: string;
  color_hex: string;
  role: "admin" | "adult" | "child" | "pet" | "caregiver" | "other";
  linked_user_id: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
}

export interface Entity {
  id: string;
  user_id: string;
  name: string;
  entity_type:
    | "utility"
    | "medical"
    | "pharmacy"
    | "financial"
    | "school"
    | "government"
    | "insurance"
    | "retail"
    | "home_service"
    | "vendor"
    | "other";
  portal_url: string | null;
  phone: string | null;
  email: string | null;
  account_hint: string | null;
  default_category: string | null;
  notes: string | null;
  created_at: string;
}

export interface ActionLink {
  label: string;
  url: string;
  type?: "portal" | "phone" | "email" | "map" | "other";
}

export interface SuggestedAction {
  type: "task" | "calendar_event";
  title: string;
  due_date?: string | null;
  start_time?: string | null;
  notes?: string | null;
  priority_score?: number;
  event_type?: "appointment" | "bill_due" | "med_refill" | "task_due" | "event";
  accepted?: boolean;
}

export interface IngestItem {
  id: string;
  user_id: string;
  source_type: "physical_mail" | "gmail" | "inbound_email" | "manual_upload";
  status: "processing" | "needs_review" | "confirmed" | "archived" | "junk" | "failed";
  title: string;
  sender_raw: string | null;
  entity_id: string | null;
  assigned_member_id: string | null;
  category: string;
  priority_score: number;
  urgency_band: UrgencyBand;
  due_date: string | null;
  amount_cents: number | null;
  summary: string | null;
  key_facts: string[];
  action_links: ActionLink[];
  suggested_actions: SuggestedAction[];
  extracted_json: Record<string, unknown>;
  file_paths: string[];
  received_at: string;
  error_message: string | null;
  created_at: string;
}

export interface TaskItem {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  status: "todo" | "in_progress" | "waiting" | "done" | "archived";
  category: string;
  priority_score: number;
  urgency_band: "critical" | "high" | "normal" | "low";
  due_at: string | null;
  completed_at: string | null;
  assigned_member_id: string | null;
  entity_id: string | null;
  source_ingest_id: string | null;
  calendar_event_id: string | null;
  amount_cents: number | null;
  action_url: string | null;
  recurrence_rule: string | null;
  created_at: string;
}

export interface CalendarSource {
  id: string;
  user_id: string;
  provider: "apple_caldav" | "google" | "ics_readonly" | "local";
  display_name: string;
  color_hex: string;
  member_id: string | null;
  external_calendar_id: string | null;
  sync_direction: "two_way" | "read_only" | "write_only" | "local_only";
  is_work_boundary: boolean;
  work_mask_mode: "free_busy" | "title_only" | "full";
  is_default_write: boolean;
  is_enabled: boolean;
  last_synced_at: string | null;
  sync_status: "idle" | "syncing" | "ok" | "error";
  sync_error: string | null;
}

export interface CalendarEvent {
  id: string;
  user_id: string;
  calendar_source_id: string;
  external_uid: string | null;
  title: string;
  description: string | null;
  location: string | null;
  start_at: string;
  end_at: string;
  all_day: boolean;
  event_type: "event" | "appointment" | "bill_due" | "med_refill" | "task_due" | "work_busy";
  assigned_member_id: string | null;
  entity_id: string | null;
  source_ingest_id: string | null;
  sync_state: "synced" | "pending_push" | "local_only" | "error";
}

export interface ProviderStatus {
  gemini_configured: boolean;
  apple_caldav_configured: boolean;
  google_configured: boolean;
}
