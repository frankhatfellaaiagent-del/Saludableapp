-- Preliminary publishing.
--
-- Decision 20 (docs/DECISION_LOG.md): research/community data may be shown
-- publicly before a human checks it against the label, as long as it is
-- stored and displayed as `preliminary`. It still goes through
-- publish_submission(); nothing else writes the catalogue.

-- 1. The public can read preliminary catalogue rows (manufacturers stay
--    verified-only, decision 15).
do $$
declare t text;
begin
  foreach t in array array['products', 'product_variants', 'barcodes', 'product_formulations', 'nutrition_facts'] loop
    execute format('drop policy "read verified" on public.%I', t);
    execute format($p$create policy "read published" on public.%I for select
      using (verification_status in ('verified', 'preliminary') or (select public.is_staff()))$p$, t);
  end loop;
end $$;

-- 2. publish_submission() takes the status to publish with.
drop function public.publish_submission(uuid, smallint, text);

create or replace function public.publish_submission(
  p_submission_id uuid,
  p_nova_group    smallint default null,
  p_notes         text default null,
  p_status        public.verification_status default 'verified'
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
  if p_status not in ('verified', 'preliminary') then
    raise exception 'Publish status must be verified or preliminary';
  end if;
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
  -- Unreviewed data never touches a product that is already in the catalogue.
  if v_variant_id is not null and p_status = 'preliminary' then
    raise exception 'GTIN % is already in the catalogue; preliminary data cannot change it', v_gtin;
  end if;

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
    values (v_brand_id, v_category_id, v_name, nullif(d #>> '{product,description}', ''), p_status, s.submitted_by)
    returning id into v_product_id;

    insert into public.product_variants (product_id, market_country_code, variant_name, net_quantity,
                                         net_quantity_unit, packaging_type, verification_status)
    values (v_product_id, s.country_code,
            nullif(d #>> '{variant,variant_name}', ''),
            (d #>> '{variant,net_quantity}')::numeric,
            nullif(d #>> '{variant,net_quantity_unit}', ''),
            nullif(d #>> '{variant,packaging_type}', ''),
            p_status)
    returning id into v_variant_id;

    insert into public.barcodes (variant_id, gtin, source_id, verification_status)
    values (v_variant_id, v_gtin, v_source_id, p_status);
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
            p_nova_group, v_source_id, s.collected_at, p_status, p_notes)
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
      v_source_id, s.collected_at, p_status)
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

revoke all on function public.publish_submission(uuid, smallint, text, public.verification_status) from public, anon;
grant execute on function public.publish_submission(uuid, smallint, text, public.verification_status) to authenticated, service_role;

-- 3. Bulk preliminary publish of one research task. Rows that fail (or carry
--    a plausibility warning) stay in the review queue.
create function public.publish_task_as_preliminary(p_task_id text, p_limit int default 500)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r        record;
  v_ok     int := 0;
  v_failed int := 0;
begin
  if not (public.is_admin() or public.is_service()) then
    raise exception 'Only an admin can publish' using errcode = '42501';
  end if;
  for r in
    select id from public.submissions
     where research_task_id = p_task_id and status = 'needs_review'
       and coalesce(known_limitations, '') not like '%| nutrition:%'
       and review_notes is null
     order by created_at, id
     limit greatest(p_limit, 1)
  loop
    begin
      perform public.publish_submission(r.id, null, 'Publicado como preliminar, sin verificar contra la etiqueta', 'preliminary');
      v_ok := v_ok + 1;
    exception when others then
      update public.submissions set review_notes = 'Publicación preliminar falló: ' || sqlerrm where id = r.id;
      v_failed := v_failed + 1;
    end;
  end loop;
  return jsonb_build_object('published', v_ok, 'failed', v_failed);
end $$;

revoke all on function public.publish_task_as_preliminary(text, int) from public, anon, authenticated;
grant execute on function public.publish_task_as_preliminary(text, int) to service_role;
