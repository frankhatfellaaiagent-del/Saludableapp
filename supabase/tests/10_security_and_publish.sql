-- Database behaviour tests. Run by scripts/db-test.sh as role
-- `authenticator` (the role PostgREST uses), switching to anon /
-- authenticated with JWT claims exactly like the Supabase API does.
\set ON_ERROR_STOP on
\set admin     '00000000-0000-0000-0000-00000000000a'
\set collector '00000000-0000-0000-0000-00000000000c'
\set consumer  '00000000-0000-0000-0000-00000000000d'

-- ---------- fixtures (as superuser) ----------------------------------
\c - postgres
insert into auth.users (id, email) values
  (:'admin', 'admin@test.local'), (:'collector', 'collector@test.local'), (:'consumer', 'consumer@test.local');
update public.profiles set role = 'admin' where id = :'admin';
update public.profiles set role = 'collector' where id = :'collector';

do $$ begin
  assert (select count(*) from public.profiles) = 3, 'profile trigger';
  assert public.is_valid_gtin('7441001600012'), 'valid gtin-13';
  assert not public.is_valid_gtin('7441001600013'), 'bad check digit';
  assert public.is_valid_gtin('036000291452'), 'valid upc-a';
  assert public.is_valid_gtin('96385074'), 'valid ean-8';
  assert not public.is_valid_gtin('12345'), 'bad length';
  assert not public.is_valid_gtin('74410016000ab'), 'non numeric';
  assert public.norm_text('  Galletas   MARÍA ') = 'galletas maria', 'norm_text';
end $$;

create or replace function pg_temp.noop() returns void language sql as 'select';

-- helper to become an API user
\c - authenticator

-- ---------- anon -----------------------------------------------------
set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
do $$ begin
  assert (select count(*) from public.countries) = 6, 'anon reads reference data';
  assert (select count(*) from public.products) = 0, 'no products yet';
  assert (select count(*) from public.scoring_methodology_versions) = 0, 'draft methodology hidden from public';
  begin
    perform 1 from public.submissions;
    raise exception 'anon must not read submissions';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.audit_logs;
    raise exception 'anon must not read audit_logs';
  exception when insufficient_privilege then null; end;
  begin
    perform public.publish_submission(gen_random_uuid());
    raise exception 'anon must not publish';
  exception when insufficient_privilege then null; end;
end $$;

-- ---------- consumer -------------------------------------------------
reset role; set role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000d"}', false);
do $$ begin
  begin
    insert into public.submissions (channel, status, gtin) values ('collector', 'uploaded', '7441001600012');
    raise exception 'consumer must not use collector channel';
  exception when insufficient_privilege then null; end;
  begin
    update public.profiles set role = 'admin' where id = auth.uid();
    raise exception 'self-promotion must fail';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.products (name) values ('hack');
    raise exception 'consumer must not write catalogue';
  exception when insufficient_privilege then null; end;
end $$;
insert into public.submissions (channel, status, gtin) values ('consumer', 'uploaded', '7441001600029');

-- ---------- collector ------------------------------------------------
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000c"}', false);
insert into public.submissions (id, channel, status, gtin, price, currency, retailer_id)
select '10000000-0000-0000-0000-000000000001', 'collector', 'uploaded', '7441001600012', 1250, 'CRC',
       (select id from public.retailers where name = 'Auto Mercado');

do $$ begin
  assert (select count(*) from public.submissions) = 1, 'collector sees only own submissions';
  assert (select submitted_by from public.submissions) = auth.uid(), 'submitted_by forced to caller';
  begin
    update public.submissions set status = 'approved';
    raise exception 'collector must not approve';
  exception when insufficient_privilege then null; end;
  begin
    perform public.publish_submission('10000000-0000-0000-0000-000000000001');
    raise exception 'collector must not publish';
  exception when insufficient_privilege then null; end;
end $$;

update public.submissions
   set status = 'needs_review',
       reviewed = '{
         "gtin": "7441001600012",
         "product": {"name": "Galletas de avena", "brand": "Marca Prueba", "manufacturer": "Fabricante Prueba S.A.", "category_slug": "panaderia"},
         "variant": {"net_quantity": 200, "net_quantity_unit": "g"},
         "ingredients_text": "Harina de trigo, avena, azúcar, aceite vegetal, sal.",
         "ingredients": [{"text": "Harina de trigo"}, {"text": "Avena"}, {"text": "Azúcar"}, {"text": "Aceite vegetal"}, {"text": "Sal"}],
         "nutrition": {"basis": "per_100g", "energy_kcal": 450, "fat_g": 18, "saturated_fat_g": 6, "trans_fat_g": 0,
                       "carbohydrates_g": 65, "sugars_g": 22, "fiber_g": 4, "protein_g": 7, "sodium_mg": 380},
         "allergens": {"contains": ["gluten"], "may_contain": ["milk", "unknown_code"]}
       }'::jsonb
 where id = '10000000-0000-0000-0000-000000000001';

-- ---------- admin ----------------------------------------------------
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a"}', false);
do $$
declare r jsonb;
begin
  assert (select count(*) from public.submissions) = 2, 'admin sees all submissions';
  assert (select count(*) from public.verification_queue where status = 'open') = 1, 'queue entry created';
  r := public.publish_submission('10000000-0000-0000-0000-000000000001', 4::smallint, 'ok');
  assert (r ->> 'new_product')::boolean and (r ->> 'new_formulation')::boolean, 'first publish creates product';
  assert (select count(*) from public.product_ingredients) = 5, 'ingredients stored';
  assert (select count(*) from public.formulation_allergens) = 2, 'known allergens only';
  assert (select count(*) from public.product_prices) = 1, 'price recorded';
  assert (select status from public.submissions where id = '10000000-0000-0000-0000-000000000001') = 'approved', 'approved';
  assert (select count(*) from public.verification_queue where status = 'open') = 0, 'queue resolved';
  assert (select count(*) from public.scoring_methodology_versions) = 1, 'staff see draft methodology';
  begin
    perform key_hash from public.api_clients;
    raise exception 'key_hash must not be selectable';
  exception when insufficient_privilege then null; end;
  begin
    perform public.publish_submission('10000000-0000-0000-0000-000000000001');
    raise exception 'double publish must fail';
  exception when raise_exception then
    if sqlerrm not like 'Submission already closed%' then raise; end if;
  end;
end $$;

-- Reformulation: same GTIN, different ingredients → version 2, history kept.
insert into public.submissions (id, channel, status, gtin, reviewed) values
  ('10000000-0000-0000-0000-000000000002', 'collector', 'needs_review', '7441001600012',
   '{"product": {"name": "IGNORED"}, "ingredients_text": "Harina de trigo, avena, jarabe de maíz, aceite vegetal, sal.",
     "ingredients": [{"text": "Harina de trigo"}, {"text": "Avena"}, {"text": "Jarabe de maíz"}],
     "nutrition": {"basis": "per_100g", "energy_kcal": 455}}'),
  -- Same recipe again but different nutrition → conflict, not overwrite.
  ('10000000-0000-0000-0000-000000000003', 'collector', 'needs_review', '7441001600012',
   '{"ingredients_text": "HARINA DE TRIGO,  avena, jarabe de maiz, aceite vegetal, sal.",
     "nutrition": {"basis": "per_100g", "energy_kcal": 999}}');
do $$
declare r jsonb;
begin
  r := public.publish_submission('10000000-0000-0000-0000-000000000002');
  assert not (r ->> 'new_product')::boolean and (r ->> 'new_formulation')::boolean, 'reformulation';
  assert (select count(*) from public.product_formulations) = 2, 'two versions';
  assert (select count(*) from public.product_formulations where is_current) = 1, 'one current';
  assert (select name from public.products) = 'Galletas de avena', 'existing product name untouched';

  r := public.publish_submission('10000000-0000-0000-0000-000000000003');
  assert not (r ->> 'new_formulation')::boolean, 'same recipe reused';
  assert (select count(*) from public.product_formulations) = 2, 'still two versions';
  assert (select energy_kcal from public.nutrition_facts n join public.product_formulations f on f.id = n.formulation_id
           where f.is_current) = 455, 'verified nutrition not overwritten';
  assert (select count(*) from public.verification_queue where entity_type = 'conflict' and status = 'open') = 1, 'conflict queued';

  perform public.reject_submission((select id from public.submissions where gtin = '7441001600029'), 'foto ilegible');
  assert (public.admin_dashboard_stats() ->> 'products_verified')::int = 1, 'dashboard stats';
  assert (select count(*) from public.audit_logs where table_name = 'products') >= 1, 'audit rows written';
  begin
    delete from public.audit_logs;
    raise exception 'audit must be append-only';
  exception when insufficient_privilege then null; end;
end $$;

-- ---------- anon sees verified data only ----------------------------
reset role; set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
do $$ begin
  assert (select count(*) from public.variant_summary where gtin = '7441001600012') = 1, 'public sees verified product';
  assert (select count(*) from public.product_formulations) = 1, 'public sees only current verified formulation';
  assert (select count(*) from public.search_products('galleta avena')) = 1, 'search by name';
  assert (select count(*) from public.search_products('marca prueba')) = 1, 'search by brand';
  assert (select count(*) from public.search_products('7441001600012')) = 1, 'search by gtin';
  assert (select count(*) from public.search_products('zzzz')) = 0, 'no false match';
  assert (select count(*) from public.product_ingredients) = 3, 'ingredients of visible formulation only';
end $$;

-- ---------- service role --------------------------------------------
reset role; set role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
do $$ begin
  assert public.check_rate_limit('t', 2, 60), 'rl 1';
  assert public.check_rate_limit('t', 2, 60), 'rl 2';
  assert not public.check_rate_limit('t', 2, 60), 'rl 3 blocked';
  insert into public.submissions (channel, status, gtin, raw_payload)
  values ('research_api', 'needs_review', '7441001600029', '{"product": {"name": "x"}}');
end $$;

\echo 'ALL DATABASE TESTS PASSED'
