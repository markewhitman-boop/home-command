-- 001_home_mgt_init.sql
-- Isolated Home Management schema inside shared Supabase project (noahmore-memory)
-- Zero changes to existing schemas.

create schema if not exists home_mgt;

grant usage on schema home_mgt to authenticated, service_role;

create or replace function home_mgt.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Household members (assignable people/pets; ready for future linked user logins)
create table if not exists home_mgt.household_members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  initials text not null,
  color_hex text not null default '#38bdf8',
  role text not null default 'adult' check (role in ('admin', 'adult', 'child', 'pet', 'caregiver', 'other')),
  linked_user_id uuid references auth.users(id) on delete set null,
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_hm_members_user on home_mgt.household_members(user_id, sort_order);

-- 2. Normalized entities (vendors, utilities, medical providers, pharmacies, schools)
create table if not exists home_mgt.entities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  normalized_name text generated always as (lower(trim(name))) stored,
  entity_type text not null default 'vendor' check (
    entity_type in (
      'utility', 'medical', 'pharmacy', 'financial', 'school',
      'government', 'insurance', 'retail', 'home_service', 'vendor', 'other'
    )
  ),
  portal_url text,
  phone text,
  email text,
  account_hint text,
  default_category text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, normalized_name)
);

create index if not exists idx_hm_entities_user on home_mgt.entities(user_id, entity_type);

-- 3. Unified ingestion items (physical mail scans + future Gmail/inbound emails)
create table if not exists home_mgt.ingest_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_type text not null default 'physical_mail' check (
    source_type in ('physical_mail', 'gmail', 'inbound_email', 'manual_upload')
  ),
  status text not null default 'processing' check (
    status in ('processing', 'needs_review', 'confirmed', 'archived', 'junk', 'failed')
  ),
  title text not null default 'Processing scan...',
  sender_raw text,
  entity_id uuid references home_mgt.entities(id) on delete set null,
  assigned_member_id uuid references home_mgt.household_members(id) on delete set null,
  category text not null default 'general',
  priority_score int not null default 50 check (priority_score between 0 and 100),
  urgency_band text not null default 'normal' check (
    urgency_band in ('critical', 'high', 'normal', 'low', 'fyi')
  ),
  due_date date,
  amount_cents int,
  summary text,
  key_facts jsonb not null default '[]'::jsonb,
  action_links jsonb not null default '[]'::jsonb,
  suggested_actions jsonb not null default '[]'::jsonb,
  extracted_json jsonb not null default '{}'::jsonb,
  file_paths text[] not null default '{}',
  external_source_id text,
  received_at timestamptz not null default now(),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_hm_ingest_user_status on home_mgt.ingest_items(user_id, status, priority_score desc);
create index if not exists idx_hm_ingest_entity on home_mgt.ingest_items(entity_id);
create unique index if not exists idx_hm_ingest_ext_unique
  on home_mgt.ingest_items(user_id, source_type, external_source_id)
  where external_source_id is not null;

-- 4. Calendar sources (Apple iCloud CalDAV, Google Calendar, Work Outlook .ics, Local)
create table if not exists home_mgt.calendar_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('apple_caldav', 'google', 'ics_readonly', 'local')),
  display_name text not null,
  color_hex text not null default '#38bdf8',
  member_id uuid references home_mgt.household_members(id) on delete set null,
  external_calendar_id text,
  sync_direction text not null default 'read_only' check (
    sync_direction in ('two_way', 'read_only', 'write_only', 'local_only')
  ),
  is_work_boundary boolean not null default false,
  work_mask_mode text not null default 'free_busy' check (
    work_mask_mode in ('free_busy', 'title_only', 'full')
  ),
  is_default_write boolean not null default false,
  is_enabled boolean not null default true,
  last_synced_at timestamptz,
  sync_status text not null default 'idle' check (sync_status in ('idle', 'syncing', 'ok', 'error')),
  sync_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_hm_cal_sources_user on home_mgt.calendar_sources(user_id, is_enabled);

-- 5. Calendar events (unified schedule + pushed reminders/appointments)
create table if not exists home_mgt.calendar_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  calendar_source_id uuid not null references home_mgt.calendar_sources(id) on delete cascade,
  external_uid text,
  external_href text,
  external_etag text,
  title text not null,
  description text,
  location text,
  start_at timestamptz not null,
  end_at timestamptz not null,
  all_day boolean not null default false,
  event_type text not null default 'event' check (
    event_type in ('event', 'appointment', 'bill_due', 'med_refill', 'task_due', 'work_busy')
  ),
  assigned_member_id uuid references home_mgt.household_members(id) on delete set null,
  entity_id uuid references home_mgt.entities(id) on delete set null,
  source_ingest_id uuid references home_mgt.ingest_items(id) on delete set null,
  sync_state text not null default 'synced' check (
    sync_state in ('synced', 'pending_push', 'local_only', 'error')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_hm_cal_events_user_range on home_mgt.calendar_events(user_id, start_at, end_at);
create unique index if not exists idx_hm_cal_events_ext_unique
  on home_mgt.calendar_events(calendar_source_id, external_uid)
  where external_uid is not null;

-- 6. Household tasks ("What / When / By Whom")
create table if not exists home_mgt.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  description text,
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'waiting', 'done', 'archived')),
  category text not null default 'general',
  priority_score int not null default 50 check (priority_score between 0 and 100),
  urgency_band text not null default 'normal' check (urgency_band in ('critical', 'high', 'normal', 'low')),
  due_at timestamptz,
  completed_at timestamptz,
  assigned_member_id uuid references home_mgt.household_members(id) on delete set null,
  entity_id uuid references home_mgt.entities(id) on delete set null,
  source_ingest_id uuid references home_mgt.ingest_items(id) on delete set null,
  calendar_event_id uuid references home_mgt.calendar_events(id) on delete set null,
  amount_cents int,
  action_url text,
  recurrence_rule text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_hm_tasks_user_status on home_mgt.tasks(user_id, status, priority_score desc);
create index if not exists idx_hm_tasks_due on home_mgt.tasks(user_id, due_at);
create index if not exists idx_hm_tasks_entity on home_mgt.tasks(entity_id);

-- 7. Module shares (foundation for revocable token-based component sharing)
create table if not exists home_mgt.module_shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  module_key text not null check (
    module_key in ('dashboard', 'calendar', 'tasks', 'shopping', 'bills', 'medications', 'entities')
  ),
  label text not null,
  permission text not null default 'view' check (permission in ('view', 'edit')),
  share_token_hash text not null unique,
  filter_config jsonb not null default '{}'::jsonb,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_hm_shares_user on home_mgt.module_shares(user_id, module_key);

-- Updated_at triggers
do $$
declare
  t text;
begin
  foreach t in array array[
    'household_members', 'entities', 'ingest_items',
    'calendar_sources', 'calendar_events', 'tasks'
  ]
  loop
    if not exists (
      select 1 from pg_trigger where tgname = 'trg_hm_' || t || '_updated_at'
    ) then
      execute format(
        'create trigger trg_hm_%I_updated_at before update on home_mgt.%I for each row execute function home_mgt.set_updated_at()',
        t, t
      );
    end if;
  end loop;
end $$;

-- Grants for authenticated and service_role
grant select, insert, update, delete on all tables in schema home_mgt to authenticated, service_role;
grant usage, select on all sequences in schema home_mgt to authenticated, service_role;
alter default privileges in schema home_mgt
  grant select, insert, update, delete on tables to authenticated, service_role;
alter default privileges in schema home_mgt
  grant usage, select on sequences to authenticated, service_role;

-- Enable Row Level Security on every table
alter table home_mgt.household_members enable row level security;
alter table home_mgt.entities enable row level security;
alter table home_mgt.ingest_items enable row level security;
alter table home_mgt.calendar_sources enable row level security;
alter table home_mgt.calendar_events enable row level security;
alter table home_mgt.tasks enable row level security;
alter table home_mgt.module_shares enable row level security;

-- RLS policies: owner full access
do $$
begin
  if not exists (select 1 from pg_policies where schemaname='home_mgt' and tablename='household_members' and policyname='hm_members_owner') then
    create policy hm_members_owner on home_mgt.household_members
      for all to authenticated
      using (user_id = auth.uid() or linked_user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies where schemaname='home_mgt' and tablename='entities' and policyname='hm_entities_owner') then
    create policy hm_entities_owner on home_mgt.entities
      for all to authenticated
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies where schemaname='home_mgt' and tablename='ingest_items' and policyname='hm_ingest_owner') then
    create policy hm_ingest_owner on home_mgt.ingest_items
      for all to authenticated
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies where schemaname='home_mgt' and tablename='calendar_sources' and policyname='hm_cal_sources_owner') then
    create policy hm_cal_sources_owner on home_mgt.calendar_sources
      for all to authenticated
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies where schemaname='home_mgt' and tablename='calendar_events' and policyname='hm_cal_events_owner') then
    create policy hm_cal_events_owner on home_mgt.calendar_events
      for all to authenticated
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies where schemaname='home_mgt' and tablename='tasks' and policyname='hm_tasks_owner') then
    create policy hm_tasks_owner on home_mgt.tasks
      for all to authenticated
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies where schemaname='home_mgt' and tablename='module_shares' and policyname='hm_shares_owner') then
    create policy hm_shares_owner on home_mgt.module_shares
      for all to authenticated
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;
end $$;
