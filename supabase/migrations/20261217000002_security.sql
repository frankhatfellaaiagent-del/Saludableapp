-- =====================================================================
-- 0002 · Security: roles, RLS, grants, audit, storage
--
-- Access model
--   anon / consumer : read verified catalogue; own submissions/prefs.
--   collector       : + create & correct own field submissions.
--   researcher      : + read staging & research queue (writes go via API).
--   admin           : everything, including publishing to the catalogue.
--   service_role    : server-only (ingestion API, logs). Bypasses RLS.
-- =====================================================================

-- ---------- role helpers --------------------------------------------
create or replace function public.current_app_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid())
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'admin' from public.profiles where id = (select auth.uid())), false)
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role in ('admin', 'collector', 'researcher')
                   from public.profiles where id = (select auth.uid())), false)
$$;

-- True for server-side callers using the secret (service-role) key.
create or replace function public.is_service() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select auth.role()) = 'service_role', false) or session_user in ('postgres', 'supabase_admin')
$$;

-- ---------- profile bootstrap ---------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users may edit their profile but never their own role.
create or replace function public.guard_profile_role() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role is distinct from old.role and not (public.is_admin() or public.is_service()) then
    raise exception 'Only an admin can change roles' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger guard_profile_role before update on public.profiles
  for each row execute function public.guard_profile_role();

-- ---------- submission guard ----------------------------------------
-- Non-admins can only move their submissions through the pre-review
-- states and can never touch review/publication fields.
create or replace function public.guard_submission() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.is_admin() or public.is_service() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.submitted_by := (select auth.uid());
    if new.channel not in ('collector', 'consumer') then
      raise exception 'Channel not allowed' using errcode = '42501';
    end if;
    if new.channel = 'collector' and not public.is_staff() then
      raise exception 'Collector role required' using errcode = '42501';
    end if;
    if new.status not in ('draft', 'uploaded') then
      raise exception 'Invalid initial status' using errcode = '42501';
    end if;
    new.extracted := null; new.ai_model := null; new.reviewer_id := null; new.reviewed_at := null;
    new.published_variant_id := null; new.published_formulation_id := null;
    return new;
  end if;

  if old.status in ('approved', 'rejected', 'duplicate') then
    raise exception 'Submission is closed' using errcode = '42501';
  end if;
  if new.status not in ('draft', 'uploaded', 'extracting', 'extracted', 'needs_review', 'error') then
    raise exception 'Only an admin can approve or reject' using errcode = '42501';
  end if;
  if new.submitted_by is distinct from old.submitted_by
     or new.channel is distinct from old.channel
     or new.reviewer_id is distinct from old.reviewer_id
     or new.reviewed_at is distinct from old.reviewed_at
     or new.published_variant_id is distinct from old.published_variant_id
     or new.published_formulation_id is distinct from old.published_formulation_id
     or new.api_client_id is distinct from old.api_client_id
     -- AI output is written by the server only; people correct it in `reviewed`.
     or new.extracted is distinct from old.extracted
     or new.ai_model is distinct from old.ai_model then
    raise exception 'Protected submission fields' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger guard_submission before insert or update on public.submissions
  for each row execute function public.guard_submission();

-- Keep the verification queue in sync with submissions.
create or replace function public.sync_verification_queue() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'needs_review' and (tg_op = 'INSERT' or old.status is distinct from 'needs_review') then
    insert into public.verification_queue (entity_type, submission_id, reason, priority)
    values ('submission', new.id,
            case when new.duplicate_of_variant_id is not null
                 then 'GTIN ya existe: posible reformulación o duplicado'
                 else 'Nuevo envío pendiente de verificación' end,
            case when new.duplicate_of_variant_id is not null then 2 else 3 end);
  elsif new.status in ('approved', 'rejected', 'duplicate') then
    update public.verification_queue
       set status = 'done', resolved_at = now()
     where submission_id = new.id and entity_type = 'submission' and status in ('open', 'in_progress');
  end if;
  return new;
end $$;

create trigger sync_verification_queue after insert or update of status on public.submissions
  for each row execute function public.sync_verification_queue();

-- ---------- audit log -----------------------------------------------
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - 'key_hash' end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - 'key_hash' end;
begin
  insert into public.audit_logs (actor_id, actor_role, action, table_name, row_id, old_data, new_data)
  values (
    (select auth.uid()),
    coalesce((select public.current_app_role())::text, (select auth.role()), session_user::text),
    tg_op, tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'user_id', v_old ->> 'user_id'),
    v_old, v_new
  );
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'manufacturers', 'brands', 'products', 'product_variants', 'barcodes',
    'product_formulations', 'product_ingredients', 'nutrition_facts', 'formulation_allergens',
    'ingredients', 'additives', 'product_prices', 'product_scores', 'sources',
    'scoring_methodology_versions', 'scientific_evidence', 'regulatory_references',
    'submissions', 'api_clients', 'research_queue'
  ] loop
    execute format(
      'create trigger audit_row after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- Audit log is append-only, even for admins.
create or replace function public.audit_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_logs is append-only';
end $$;
create trigger audit_immutable before update or delete on public.audit_logs
  for each row execute function public.audit_immutable();

-- ---------- rate limiting -------------------------------------------
-- Fixed-window counter. Returns true while the caller is under the limit.
create or replace function public.check_rate_limit(p_key text, p_limit int, p_window_seconds int)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count int;
begin
  insert into public.rate_limits as r (key, window_start, count)
  values (p_key, v_window, 1)
  on conflict (key, window_start) do update set count = r.count + 1
  returning count into v_count;
  delete from public.rate_limits where window_start < now() - interval '1 day';
  return v_count <= p_limit;
end $$;

revoke all on function public.check_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, int, int) to service_role;

-- ---------- RLS ------------------------------------------------------
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Explicit grants: nothing is exposed unless listed here.
revoke all on all tables in schema public from anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- (a) Open reference data: readable by everyone, writable by admins.
do $$
declare t text;
begin
  foreach t in array array[
    'countries', 'product_categories', 'retailers', 'allergens', 'additives',
    'ingredients', 'ingredient_synonyms'
  ] loop
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "read all" on public.%I for select using (true)', t);
    execute format('create policy "admin write" on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
end $$;

-- (b) Catalogue tables with their own verification_status:
--     public sees verified rows; staff see everything; admins write.
do $$
declare t text;
begin
  foreach t in array array[
    'manufacturers', 'products', 'product_variants', 'barcodes',
    'product_formulations', 'nutrition_facts'
  ] loop
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format($p$create policy "read verified" on public.%I for select using (verification_status = 'verified' or (select public.is_staff()))$p$, t);
    execute format('create policy "admin write" on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['scientific_evidence', 'regulatory_references'] loop
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format($p$create policy "read verified" on public.%I for select using (status = 'verified' or (select public.is_staff()))$p$, t);
    execute format('create policy "admin write" on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
end $$;

-- (c) Children of a formulation inherit its visibility (the subquery is
--     itself filtered by the parent's RLS policy).
do $$
declare t text;
begin
  foreach t in array array['product_ingredients', 'formulation_allergens', 'product_scores'] loop
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "read via formulation" on public.%I for select using (exists (select 1 from public.product_formulations f where f.id = formulation_id))', t);
    execute format('create policy "admin write" on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
end $$;

-- brands / sources / methodology / prices / product_sources
grant select on public.brands, public.sources, public.scoring_methodology_versions,
                public.product_prices, public.product_sources to anon, authenticated;
grant insert, update, delete on public.brands, public.sources, public.scoring_methodology_versions,
                public.product_prices, public.product_sources to authenticated;

create policy "read all" on public.brands for select using (true);
create policy "admin write" on public.brands for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Sources are public only when attached to something publicly visible;
-- keeping it simple: any source is readable (they are citations), but
-- internal notes stay out of the public API via the column grant below.
revoke select on public.sources from anon, authenticated;
grant select (id, source_type, title, url, publisher, retrieved_at, license) on public.sources to anon, authenticated;
grant select on public.sources to service_role;
create policy "read all" on public.sources for select using (true);
create policy "staff insert" on public.sources for insert to authenticated
  with check ((select public.is_staff()) and created_by = (select auth.uid()));
create policy "admin write" on public.sources for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "read published" on public.scoring_methodology_versions for select
  using (status in ('approved', 'retired') or (select public.is_staff()));
create policy "admin write" on public.scoring_methodology_versions for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "read via variant" on public.product_prices for select
  using (exists (select 1 from public.product_variants v where v.id = variant_id));
create policy "admin write" on public.product_prices for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "read all" on public.product_sources for select using (true);
create policy "admin write" on public.product_sources for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- (d) Profiles
grant select, update on public.profiles to authenticated;
create policy "read own or admin" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));
create policy "update own or admin" on public.profiles for update to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()))
  with check (id = (select auth.uid()) or (select public.is_admin()));

-- (e) Submissions & photos (staging)
grant select, insert, update on public.submissions to authenticated;
grant delete on public.submissions to authenticated;
create policy "read own or staff" on public.submissions for select to authenticated
  using (submitted_by = (select auth.uid())
         or (select public.current_app_role()) in ('admin', 'researcher'));
create policy "insert own" on public.submissions for insert to authenticated
  with check (submitted_by = (select auth.uid()) or (select public.is_admin()));
create policy "update own or admin" on public.submissions for update to authenticated
  using (submitted_by = (select auth.uid()) or (select public.is_admin()))
  with check (submitted_by = (select auth.uid()) or (select public.is_admin()));
create policy "delete own draft or admin" on public.submissions for delete to authenticated
  using ((submitted_by = (select auth.uid()) and status in ('draft', 'uploaded', 'extracting', 'extracted', 'error'))
         or (select public.is_admin()));

grant select on public.product_photos to anon, authenticated;
grant insert, update, delete on public.product_photos to authenticated;
create policy "read own, staff or published" on public.product_photos for select
  using (uploaded_by = (select auth.uid())
         or (select public.current_app_role()) in ('admin', 'researcher')
         or (variant_id is not null and exists (select 1 from public.product_variants v where v.id = variant_id)));
create policy "insert own" on public.product_photos for insert to authenticated
  with check (uploaded_by = (select auth.uid())
              and exists (select 1 from public.submissions s
                          where s.id = submission_id and s.submitted_by = (select auth.uid())));
create policy "delete own or admin" on public.product_photos for delete to authenticated
  using (uploaded_by = (select auth.uid()) or (select public.is_admin()));
create policy "admin update" on public.product_photos for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- (f) Per-user data
grant select, insert, update, delete on public.user_preferences, public.user_ingredient_preferences,
                                         public.scan_history to authenticated;
create policy "own" on public.user_preferences for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own" on public.user_ingredient_preferences for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own" on public.scan_history for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- (g) Queues
grant select, insert, update, delete on public.research_queue, public.verification_queue to authenticated;
create policy "staff read" on public.research_queue for select to authenticated
  using ((select public.current_app_role()) in ('admin', 'researcher'));
create policy "admin write" on public.research_queue for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admin all" on public.verification_queue for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- (h) Operations: admin read-only; writes come from the server.
grant select on public.audit_logs, public.ai_usage_logs, public.system_errors,
                public.ingestion_batches to authenticated;
create policy "admin read" on public.audit_logs for select to authenticated using ((select public.is_admin()));
create policy "admin read" on public.ai_usage_logs for select to authenticated using ((select public.is_admin()));
create policy "admin read" on public.system_errors for select to authenticated using ((select public.is_admin()));
create policy "admin read" on public.ingestion_batches for select to authenticated using ((select public.is_admin()));

-- api_clients: key_hash is never readable through the API.
grant select (id, name, key_prefix, scopes, rate_limit_per_minute, is_active, created_by, created_at, last_used_at)
  on public.api_clients to authenticated;
grant insert, update on public.api_clients to authenticated;
create policy "admin all" on public.api_clients for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- rate_limits: no policies, no grants → server only.

-- ---------- storage --------------------------------------------------
-- Private bucket. Object path convention: {user_id}/{submission_id}/{kind}.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-photos', 'product-photos', false, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "product photos: upload to own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "product photos: replace own" on storage.objects for update to authenticated
  using (bucket_id = 'product-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "product photos: read own or staff" on storage.objects for select to authenticated
  using (bucket_id = 'product-photos'
         and ((storage.foldername(name))[1] = (select auth.uid())::text
              or (select public.current_app_role()) in ('admin', 'researcher')));
create policy "product photos: delete own or admin" on storage.objects for delete to authenticated
  using (bucket_id = 'product-photos'
         and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin())));
