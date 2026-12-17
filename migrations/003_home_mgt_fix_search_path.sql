-- 003_home_mgt_fix_search_path.sql
-- Lock search_path on trigger function to satisfy Supabase security advisor lint 0011

alter function home_mgt.set_updated_at() set search_path = '';
