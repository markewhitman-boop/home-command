-- 002_home_mgt_storage.sql
-- Private Storage bucket + per-user folder RLS for scanned mail images & PDFs

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'home-mgt-mail',
  'home-mgt-mail',
  false,
  20971520,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='hm_mail_storage_select') then
    create policy hm_mail_storage_select on storage.objects
      for select to authenticated
      using (
        bucket_id = 'home-mgt-mail'
        and (storage.foldername(name))[1] = auth.uid()::text
      );
  end if;

  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='hm_mail_storage_insert') then
    create policy hm_mail_storage_insert on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'home-mgt-mail'
        and (storage.foldername(name))[1] = auth.uid()::text
      );
  end if;

  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='hm_mail_storage_update') then
    create policy hm_mail_storage_update on storage.objects
      for update to authenticated
      using (
        bucket_id = 'home-mgt-mail'
        and (storage.foldername(name))[1] = auth.uid()::text
      )
      with check (
        bucket_id = 'home-mgt-mail'
        and (storage.foldername(name))[1] = auth.uid()::text
      );
  end if;

  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='hm_mail_storage_delete') then
    create policy hm_mail_storage_delete on storage.objects
      for delete to authenticated
      using (
        bucket_id = 'home-mgt-mail'
        and (storage.foldername(name))[1] = auth.uid()::text
      );
  end if;
end $$;
