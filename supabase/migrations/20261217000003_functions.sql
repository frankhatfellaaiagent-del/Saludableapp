-- =====================================================================
-- 0003 · Catalogue functions: publish, search, duplicates, dashboard
-- =====================================================================

-- Flat, RLS-respecting view used by search and product pages.
create view public.variant_summary with (security_invoker = true) as
select
  v.id                  as variant_id,
  p.id                  as product_id,
  p.name                as product_name,
  b.name                as brand_name,
  m.name                as manufacturer_name,
  c.slug                as category_slug,
  c.name_es             as category_name,
  v.variant_name,
  v.net_quantity,
  v.net_quantity_unit,
  v.market_country_code,
  v.verification_status,
  (select bc.gtin from public.barcodes bc
    where bc.variant_id = v.id order by bc.is_primary desc, bc.created_at limit 1) as gtin,
  (select f.id from public.product_formulations f
    where f.variant_id = v.id and f.is_current) as current_formulation_id
from public.product_variants v
join public.products p on p.id = v.product_id
left join public.brands b on b.id = p.brand_id
left join public.manufacturers m on m.id = b.manufacturer_id
left join public.product_categories c on c.id = p.category_id;

grant select on public.variant_summary to anon, authenticated, service_role;

create or replace function public.search_products(q text, max_results int default 20)
returns setof public.variant_summary
language sql stable set search_path = '' as $$
  select vs.*
  from public.variant_summary vs
  where length(trim(q)) >= 2
    and (
      vs.gtin = trim(q)
      or public.norm_text(vs.product_name) like '%' || public.norm_text(q) || '%'
      or public.norm_text(coalesce(vs.brand_name, '')) like '%' || public.norm_text(q) || '%'
      or extensions.word_similarity(public.norm_text(q), public.norm_text(vs.product_name || ' ' || coalesce(vs.brand_name, ''))) > 0.45
    )
  order by
    (vs.gtin = trim(q)) desc,
    extensions.word_similarity(public.norm_text(q), public.norm_text(vs.product_name || ' ' || coalesce(vs.brand_name, ''))) desc
  limit least(greatest(max_results, 1), 50)
$$;

-- Likely duplicate products: same brand, very similar name.
create view public.duplicate_product_candidates with (security_invoker = true) as
select a.id as product_a, a.name as name_a, b.id as product_b, b.name as name_b,
       a.brand_id,
       extensions.similarity(public.norm_text(a.name), public.norm_text(b.name)) as similarity
from public.products a
join public.products b
  on a.id < b.id
 and a.brand_id is not distinct from b.brand_id
 and extensions.similarity(public.norm_text(a.name), public.norm_text(b.name)) > 0.8;

grant select on public.duplicate_product_candidates to authenticated, service_role;

-- ---------------------------------------------------------------------
-- publish_submission: the ONLY path from staging to the verified
-- catalogue. Admin-only. Never overwrites an existing formulation:
-- a changed ingredient list creates a new version.
-- ---------------------------------------------------------------------
create or replace function public.publish_submission(
  p_submission_id uuid,
  p_nova_group    smallint default null,
  p_notes         text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s                 public.submissions%rowtype;
  d                 jsonb;
  v_gtin            text;
  v_name            text;
  v_source_id       uuid;
  v_manufacturer_id uuid;
  v_brand_id        uuid;
  v_category_id     uuid;
  v_product_id      uuid;
  v_variant_id      uuid;
  v_formulation     public.product_formulations%rowtype;
  v_formulation_id  uuid;
  v_new_product     boolean := false;
  v_new_formulation boolean := false;
  v_ingredients     text;
  v_basis           public.nutrition_basis;
  v_src             jsonb;
  v_nutrition_rows  int;
begin
  if not (public.is_admin() or public.is_service()) then
    raise exception 'Only an admin can publish' using errcode = '42501';
  end if;

  select * into s from public.submissions where id = p_submission_id for update;
  if not found then raise exception 'Submission not found'; end if;
  if s.status in ('approved', 'rejected', 'duplicate') then
    raise exception 'Submission already closed (%)', s.status;
  end if;

  d := coalesce(s.reviewed, s.extracted, s.raw_payload);
  if d is null then raise exception 'Submission has no data to publish'; end if;

  v_gtin := coalesce(nullif(s.gtin, ''), d ->> 'gtin');
  if not public.is_valid_gtin(v_gtin) then
    raise exception 'A valid GTIN is required to publish (got %)', coalesce(v_gtin, 'null');
  end if;
  v_name := nullif(trim(d #>> '{product,name}'), '');
  v_ingredients := nullif(trim(d ->> 'ingredients_text'), '');

  -- 1. Source ---------------------------------------------------------
  v_source_id := s.source_id;
  if v_source_id is null then
    v_src := coalesce(d -> 'source', '{}'::jsonb);
    insert into public.sources (source_type, title, url, publisher, retrieved_at, license,
                                usage_permission, research_task_id, created_by)
    values (
      coalesce((v_src ->> 'type')::public.source_type,
               case s.channel when 'collector' then 'field_collection'
                              when 'consumer'  then 'consumer_submission'
                              else 'other' end::public.source_type),
      coalesce(v_src ->> 'title',
               case s.channel when 'collector' then 'Etiqueta fotografiada en punto de venta'
                              when 'consumer'  then 'Etiqueta fotografiada por una persona usuaria'
                              else 'Envío de investigación' end),
      v_src ->> 'url',
      v_src ->> 'publisher',
      coalesce((v_src ->> 'retrieved_at')::timestamptz, s.collected_at),
      v_src ->> 'license',
      v_src ->> 'usage_permission',
      s.research_task_id,
      s.submitted_by
    ) returning id into v_source_id;
  end if;

  -- 2. Variant (by GTIN) ----------------------------------------------
  select variant_id into v_variant_id from public.barcodes where gtin = v_gtin;

  if v_variant_id is null then
    if v_name is null then raise exception 'Product name is required for a new product'; end if;
    v_new_product := true;

    if nullif(trim(d #>> '{product,manufacturer}'), '') is not null then
      select id into v_manufacturer_id from public.manufacturers
       where public.norm_text(name) = public.norm_text(d #>> '{product,manufacturer}');
      if v_manufacturer_id is null then
        insert into public.manufacturers (name, country_code, source_id, verification_status)
        values (trim(d #>> '{product,manufacturer}'), null, v_source_id, 'preliminary')
        returning id into v_manufacturer_id;
      end if;
    end if;

    if nullif(trim(d #>> '{product,brand}'), '') is not null then
      select id into v_brand_id from public.brands
       where public.norm_text(name) = public.norm_text(d #>> '{product,brand}');
      if v_brand_id is null then
        insert into public.brands (name, manufacturer_id)
        values (trim(d #>> '{product,brand}'), v_manufacturer_id)
        returning id into v_brand_id;
      end if;
    end if;

    select id into v_category_id from public.product_categories where slug = d #>> '{product,category_slug}';

    insert into public.products (brand_id, category_id, name, description, verification_status, created_by)
    values (v_brand_id, v_category_id, v_name, nullif(d #>> '{product,description}', ''), 'verified', s.submitted_by)
    returning id into v_product_id;

    insert into public.product_variants (product_id, market_country_code, variant_name, net_quantity,
                                         net_quantity_unit, packaging_type, verification_status)
    values (v_product_id, s.country_code,
            nullif(d #>> '{variant,variant_name}', ''),
            (d #>> '{variant,net_quantity}')::numeric,
            nullif(d #>> '{variant,net_quantity_unit}', ''),
            nullif(d #>> '{variant,packaging_type}', ''),
            'verified')
    returning id into v_variant_id;

    insert into public.barcodes (variant_id, gtin, source_id, verification_status)
    values (v_variant_id, v_gtin, v_source_id, 'verified');
  end if;

  -- 3. Formulation (versioned) ----------------------------------------
  select * into v_formulation from public.product_formulations
   where variant_id = v_variant_id and is_current;

  if found and (v_ingredients is null
                or public.norm_text(v_formulation.ingredients_text) = public.norm_text(v_ingredients)) then
    v_formulation_id := v_formulation.id;       -- same recipe: reuse
    if v_formulation.ingredients_text is null and v_ingredients is not null then
      update public.product_formulations set ingredients_text = v_ingredients where id = v_formulation_id;
      v_new_formulation := true;                -- first time we see ingredients
    end if;
  else
    if found then                               -- recipe changed: keep history
      update public.product_formulations
         set is_current = false, valid_to = current_date, verification_status = 'superseded'
       where id = v_formulation.id;
      insert into public.verification_queue (entity_type, variant_id, submission_id, reason, priority, status, resolved_at)
      values ('reformulation', v_variant_id, s.id, 'Lista de ingredientes cambió; nueva versión de formulación', 3, 'done', now());
    end if;
    insert into public.product_formulations (variant_id, version, market_country_code, ingredients_text,
                                             nova_group, source_id, retrieved_at, verification_status, notes)
    values (v_variant_id, coalesce(v_formulation.version, 0) + 1, s.country_code, v_ingredients,
            p_nova_group, v_source_id, s.collected_at, 'verified', p_notes)
    returning id into v_formulation_id;
    v_new_formulation := true;
  end if;

  if p_nova_group is not null then
    update public.product_formulations set nova_group = p_nova_group where id = v_formulation_id;
  end if;

  -- 4. Ingredients (only when this call established the list) ----------
  if v_new_formulation and jsonb_typeof(d -> 'ingredients') = 'array' then
    delete from public.product_ingredients where formulation_id = v_formulation_id;
    insert into public.product_ingredients (formulation_id, position, raw_text, ingredient_id, percentage)
    select v_formulation_id, i.ord::int, trim(i.item ->> 'text'),
           coalesce(
             (select sy.ingredient_id from public.ingredient_synonyms sy
               where public.norm_text(sy.synonym) = public.norm_text(i.item ->> 'text') limit 1),
             (select ing.id from public.ingredients ing
               where public.norm_text(ing.name_es) = public.norm_text(i.item ->> 'text') limit 1)),
           (i.item ->> 'percentage')::numeric
    from jsonb_array_elements(d -> 'ingredients') with ordinality as i(item, ord)
    where nullif(trim(i.item ->> 'text'), '') is not null;
  end if;

  -- 5. Nutrition --------------------------------------------------------
  if d -> 'nutrition' is not null and jsonb_typeof(d -> 'nutrition') = 'object'
     and d #>> '{nutrition,basis}' is not null then
    v_basis := (d #>> '{nutrition,basis}')::public.nutrition_basis;
    insert into public.nutrition_facts (
      formulation_id, basis, serving_size, serving_unit, servings_per_container,
      energy_kcal, energy_kj, fat_g, saturated_fat_g, trans_fat_g, cholesterol_mg,
      carbohydrates_g, sugars_g, added_sugars_g, fiber_g, protein_g, sodium_mg,
      source_id, retrieved_at, verification_status)
    values (
      v_formulation_id, v_basis,
      (d #>> '{nutrition,serving_size}')::numeric, d #>> '{nutrition,serving_unit}',
      (d #>> '{nutrition,servings_per_container}')::numeric,
      (d #>> '{nutrition,energy_kcal}')::numeric, (d #>> '{nutrition,energy_kj}')::numeric,
      (d #>> '{nutrition,fat_g}')::numeric, (d #>> '{nutrition,saturated_fat_g}')::numeric,
      (d #>> '{nutrition,trans_fat_g}')::numeric, (d #>> '{nutrition,cholesterol_mg}')::numeric,
      (d #>> '{nutrition,carbohydrates_g}')::numeric, (d #>> '{nutrition,sugars_g}')::numeric,
      (d #>> '{nutrition,added_sugars_g}')::numeric, (d #>> '{nutrition,fiber_g}')::numeric,
      (d #>> '{nutrition,protein_g}')::numeric, (d #>> '{nutrition,sodium_mg}')::numeric,
      v_source_id, s.collected_at, 'verified')
    on conflict (formulation_id, basis) do nothing;
    get diagnostics v_nutrition_rows = row_count;
    if v_nutrition_rows = 0 then
      -- Existing verified values are never silently replaced.
      insert into public.verification_queue (entity_type, variant_id, submission_id, reason, priority)
      values ('conflict', v_variant_id, s.id,
              'Ya existe información nutricional para esta formulación; comparar con el nuevo envío', 2);
    end if;
  end if;

  -- 6. Allergens ---------------------------------------------------------
  insert into public.formulation_allergens (formulation_id, allergen_id, presence, source_id)
  select v_formulation_id, a.id, x.presence::public.allergen_presence, v_source_id
  from (
    select jsonb_array_elements_text(coalesce(d #> '{allergens,contains}', '[]')) as code, 'contains' as presence
    union all
    select jsonb_array_elements_text(coalesce(d #> '{allergens,may_contain}', '[]')), 'may_contain'
  ) x
  join public.allergens a on a.code = x.code
  on conflict do nothing;

  -- 7. Price observation ---------------------------------------------------
  if s.price is not null and s.currency is not null then
    insert into public.product_prices (variant_id, retailer_id, store_location, price, currency,
                                       observed_at, submission_id, source_id)
    values (v_variant_id, s.retailer_id, s.store_location, s.price, s.currency,
            s.collected_at, s.id, v_source_id);
  end if;

  -- 8. Photos & bookkeeping ------------------------------------------------
  update public.product_photos set variant_id = v_variant_id where submission_id = s.id;
  insert into public.product_sources (source_id, variant_id, formulation_id, note)
  values (v_source_id, v_variant_id, v_formulation_id, 'Publicado desde envío ' || s.id);

  update public.submissions
     set status = 'approved', gtin = v_gtin, source_id = v_source_id,
         published_variant_id = v_variant_id, published_formulation_id = v_formulation_id,
         reviewer_id = (select auth.uid()), reviewed_at = now(),
         review_notes = coalesce(p_notes, review_notes)
   where id = s.id;

  return jsonb_build_object(
    'variant_id', v_variant_id,
    'formulation_id', v_formulation_id,
    'gtin', v_gtin,
    'new_product', v_new_product,
    'new_formulation', v_new_formulation);
end $$;

revoke all on function public.publish_submission(uuid, smallint, text) from public, anon;
grant execute on function public.publish_submission(uuid, smallint, text) to authenticated, service_role;

create or replace function public.reject_submission(p_submission_id uuid, p_reason text, p_duplicate boolean default false)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.is_service()) then
    raise exception 'Only an admin can reject' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  update public.submissions
     set status = case when p_duplicate then 'duplicate' else 'rejected' end::public.submission_status,
         reviewer_id = (select auth.uid()), reviewed_at = now(), review_notes = p_reason
   where id = p_submission_id and status not in ('approved', 'rejected', 'duplicate');
  if not found then raise exception 'Submission not found or already closed'; end if;
end $$;

revoke all on function public.reject_submission(uuid, text, boolean) from public, anon;
grant execute on function public.reject_submission(uuid, text, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Admin dashboard numbers in one round trip.
-- ---------------------------------------------------------------------
create or replace function public.admin_dashboard_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.is_service()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'products_total',      (select count(*) from public.products),
    'products_verified',   (select count(*) from public.products where verification_status = 'verified'),
    'variants_total',      (select count(*) from public.product_variants),
    'barcodes_total',      (select count(*) from public.barcodes),
    'manufacturers',       (select count(*) from public.manufacturers),
    'brands',              (select count(*) from public.brands),
    'ingredients',         (select count(*) from public.ingredients),
    'ingredient_lines_unmatched', (select count(*) from public.product_ingredients where ingredient_id is null),
    'submissions_pending', (select count(*) from public.submissions
                             where status in ('uploaded', 'extracting', 'extracted', 'needs_review', 'error')),
    'submissions_by_status', (select coalesce(jsonb_object_agg(status, n), '{}')
                                from (select status, count(*) n from public.submissions group by status) x),
    'missing_nutrition',   (select count(*) from public.product_formulations f
                             where f.is_current
                               and not exists (select 1 from public.nutrition_facts n where n.formulation_id = f.id)),
    'missing_ingredients', (select count(*) from public.product_formulations f
                             where f.is_current and f.ingredients_text is null),
    'variants_without_formulation', (select count(*) from public.product_variants v
                             where not exists (select 1 from public.product_formulations f where f.variant_id = v.id)),
    'avg_completeness',    (select round(avg(completeness), 3) from public.submissions where completeness is not null),
    'duplicate_candidates',(select count(*) from public.duplicate_product_candidates),
    'conflicts_open',      (select count(*) from public.verification_queue
                             where entity_type = 'conflict' and status in ('open', 'in_progress')),
    'verification_open',   (select count(*) from public.verification_queue where status in ('open', 'in_progress')),
    'research_by_status',  (select coalesce(jsonb_object_agg(status, n), '{}')
                                from (select status, count(*) n from public.research_queue group by status) x),
    'ai_calls_30d',        (select count(*) from public.ai_usage_logs where created_at > now() - interval '30 days'),
    'ai_errors_30d',       (select count(*) from public.ai_usage_logs
                             where not success and created_at > now() - interval '30 days'),
    'ai_cost_usd_30d',     (select coalesce(sum(cost_usd), 0) from public.ai_usage_logs
                             where created_at > now() - interval '30 days'),
    'ingestion_batches_30d', (select count(*) from public.ingestion_batches
                             where received_at > now() - interval '30 days'),
    'ingestion_rows_30d',  (select coalesce(sum(total), 0) from public.ingestion_batches
                             where received_at > now() - interval '30 days'),
    'system_errors_7d',    (select count(*) from public.system_errors where created_at > now() - interval '7 days')
  );
end $$;

revoke all on function public.admin_dashboard_stats() from public, anon;
grant execute on function public.admin_dashboard_stats() to authenticated, service_role;
