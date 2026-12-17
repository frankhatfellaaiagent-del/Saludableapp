-- Preliminary publishing (migration …06). Fixtures are fictitious.
reset role; set role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);

insert into public.submissions (id, channel, status, gtin, research_task_id, known_limitations, raw_payload) values
  ('20000000-0000-0000-0000-000000000001', 'csv_import', 'needs_review', '7441001600999', 'TST-2026-001', 'community data',
   '{"product": {"name": "Bebida ficticia de prueba", "brand": "Marca Comunitaria"},
     "nutrition": {"basis": "per_100ml", "energy_kcal": 40, "sugars_g": 9},
     "source": {"type": "other", "title": "Fuente comunitaria de prueba", "url": "https://example.test/p/1",
                "retrieved_at": "2026-12-16", "license": "ODbL"}}'),
  -- carries a plausibility warning: the bulk publish must leave it in review
  ('20000000-0000-0000-0000-000000000002', 'csv_import', 'needs_review', '7441001600982', 'TST-2026-001',
   'community data | nutrition: sugars_g exceeds carbohydrates_g',
   '{"product": {"name": "Producto ficticio dudoso"}, "nutrition": {"basis": "per_100g", "sugars_g": 50, "carbohydrates_g": 10}}'),
  -- GTIN already verified in the catalogue (published in test 10)
  ('20000000-0000-0000-0000-000000000003', 'csv_import', 'needs_review', '7441001600012', 'TST-2026-001', null,
   '{"product": {"name": "Otro nombre"}, "ingredients_text": "agua, azúcar"}');

do $$
declare r jsonb;
begin
  begin
    perform public.publish_submission('20000000-0000-0000-0000-000000000001', null, null, 'rejected');
    raise exception 'only verified/preliminary may be published';
  exception when raise_exception then
    if sqlerrm not like 'Publish status must be%' then raise; end if;
  end;

  r := public.publish_task_as_preliminary('TST-2026-001');
  assert (r ->> 'published')::int = 1 and (r ->> 'failed')::int = 1, 'one published, one refused: ' || r::text;
  assert (select status from public.submissions where id = '20000000-0000-0000-0000-000000000002') = 'needs_review', 'warned row stays in review';
  assert (select status from public.submissions where id = '20000000-0000-0000-0000-000000000003') = 'needs_review', 'existing product untouched';
  assert (select review_notes from public.submissions where id = '20000000-0000-0000-0000-000000000003') like '%already in the catalogue%', 'failure recorded';
  assert (select count(*) from public.product_formulations f join public.barcodes b on b.variant_id = f.variant_id
           where b.gtin = '7441001600012' and f.verification_status = 'preliminary') = 0, 'verified product got no preliminary data';
  assert (select verification_status from public.barcodes where gtin = '7441001600999') = 'preliminary', 'stored as preliminary';
end $$;

reset role; set role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000c"}', false);
do $$ begin
  begin
    perform public.publish_task_as_preliminary('TST-2026-001');
    raise exception 'bulk publish must not be callable by signed-in users';
  exception when insufficient_privilege then null; end;
end $$;

reset role; set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
do $$ begin
  assert (select verification_status from public.variant_summary where gtin = '7441001600999') = 'preliminary', 'public sees preliminary product, labelled';
  assert (select count(*) from public.nutrition_facts n join public.product_formulations f on f.id = n.formulation_id
           join public.barcodes b on b.variant_id = f.variant_id where b.gtin = '7441001600999') = 1, 'public sees its nutrition';
  assert (select count(*) from public.variant_summary where gtin = '7441001600982') = 0, 'unpublished row hidden';
end $$;
reset role;
