-- =====================================================================
-- 0001 · Core schema
-- Food intelligence platform (Costa Rica first, Central America next).
--
-- Principles encoded here:
--   * Every factual record carries source, retrieval date, market,
--     verification status and the formulation version it applies to.
--   * Formulations are versioned and never overwritten.
--   * A GTIN identifies exactly one variant (pack size / market).
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- ---------- enums ----------------------------------------------------
create type public.app_role as enum ('admin', 'collector', 'researcher', 'consumer');

create type public.verification_status as enum (
  'unverified',   -- received, nobody looked at it
  'preliminary',  -- AI- or research-derived, not human-verified
  'verified',     -- human-verified against a source
  'rejected',
  'superseded'    -- replaced by a newer record
);

create type public.submission_status as enum (
  'draft', 'uploaded', 'extracting', 'extracted',
  'needs_review', 'approved', 'rejected', 'duplicate', 'error'
);

create type public.submission_channel as enum (
  'collector', 'consumer', 'research_api', 'csv_import'
);

create type public.source_type as enum (
  'manufacturer_website', 'manufacturer_catalog', 'manufacturer_direct',
  'retailer_catalog', 'gs1', 'government', 'field_collection',
  'consumer_submission', 'scientific_publication', 'other'
);

create type public.photo_kind as enum ('front', 'barcode', 'ingredients', 'nutrition', 'other');
create type public.nutrition_basis as enum ('per_100g', 'per_100ml', 'per_serving');
create type public.allergen_presence as enum ('contains', 'may_contain', 'free_from_claim');
create type public.methodology_status as enum ('draft', 'under_review', 'approved', 'retired');
create type public.queue_status as enum ('open', 'in_progress', 'submitted', 'done', 'rejected');

-- ---------- helpers --------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- GS1 check-digit validation for GTIN-8/12/13/14.
create or replace function public.is_valid_gtin(code text) returns boolean
language plpgsql immutable as $$
declare
  n int; i int; total int := 0; digit int;
begin
  if code is null or code !~ '^[0-9]+$' then return false; end if;
  n := length(code);
  if n not in (8, 12, 13, 14) then return false; end if;
  for i in 1 .. n - 1 loop
    digit := substr(code, n - i, 1)::int;
    total := total + digit * (case when i % 2 = 1 then 3 else 1 end);
  end loop;
  return ((10 - (total % 10)) % 10) = substr(code, n, 1)::int;
end $$;

-- Accent/case-insensitive normalisation used for matching names.
create or replace function public.norm_text(t text) returns text
language sql immutable as $$
  select trim(regexp_replace(lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(t, ''))), '\s+', ' ', 'g'))
$$;

-- ---------- reference data -------------------------------------------
create table public.countries (
  code          char(2) primary key,
  name_es       text not null,
  name_en       text not null,
  currency_code char(3) not null,
  is_active     boolean not null default false
);

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  full_name    text,
  role         public.app_role not null default 'consumer',
  country_code char(2) references public.countries (code) default 'CR',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Where a fact came from. Licence/permission is tracked per source.
create table public.sources (
  id               uuid primary key default gen_random_uuid(),
  source_type      public.source_type not null,
  title            text not null,
  url              text,
  publisher        text,
  retrieved_at     timestamptz not null default now(),
  license          text,
  usage_permission text,          -- e.g. 'public', 'written permission 2026-12-01', 'unknown'
  research_task_id text,
  notes            text,
  created_by       uuid references auth.users (id),
  created_at       timestamptz not null default now()
);
create index sources_task_idx on public.sources (research_task_id);

create table public.manufacturers (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,
  legal_name          text,
  country_code        char(2) references public.countries (code),
  website             text,
  notes               text,
  source_id           uuid references public.sources (id),
  verification_status public.verification_status not null default 'unverified',
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create unique index manufacturers_name_uq on public.manufacturers (public.norm_text(name));

create table public.brands (
  id              uuid primary key default gen_random_uuid(),
  manufacturer_id uuid references public.manufacturers (id),
  name            text not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index brands_name_uq on public.brands (public.norm_text(name));

create table public.product_categories (
  id          uuid primary key default gen_random_uuid(),
  parent_id   uuid references public.product_categories (id),
  slug        text not null unique,
  name_es     text not null,
  name_en     text,
  is_beverage boolean not null default false
);

create table public.retailers (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  country_code char(2) not null references public.countries (code),
  website      text,
  is_active    boolean not null default true,
  unique (country_code, name)
);

create table public.allergens (
  id      uuid primary key default gen_random_uuid(),
  code    text not null unique,
  name_es text not null,
  name_en text not null
);

create table public.additives (
  id                 uuid primary key default gen_random_uuid(),
  ins_number         text unique,           -- Codex INS number, e.g. '330'
  name_es            text not null,
  name_en            text,
  functional_classes text[] not null default '{}',
  notes              text,
  source_id          uuid references public.sources (id)
);

create table public.ingredients (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null unique,
  name_es        text not null,
  name_en        text,
  description_es text,
  additive_id    uuid references public.additives (id),
  allergen_id    uuid references public.allergens (id),
  -- Marker commonly used to identify ultra-processed formulations (NOVA).
  -- Set only by reviewed data; never inferred by AI.
  is_upf_marker  boolean not null default false,
  is_added_sugar boolean not null default false,
  is_sweetener   boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table public.ingredient_synonyms (
  id            uuid primary key default gen_random_uuid(),
  ingredient_id uuid not null references public.ingredients (id) on delete cascade,
  synonym       text not null,
  language      char(2) not null default 'es'
);
create unique index ingredient_synonyms_uq on public.ingredient_synonyms (public.norm_text(synonym));

-- ---------- products -------------------------------------------------
create table public.products (
  id                  uuid primary key default gen_random_uuid(),
  brand_id            uuid references public.brands (id),
  category_id         uuid references public.product_categories (id),
  name                text not null,
  description         text,
  verification_status public.verification_status not null default 'unverified',
  created_by          uuid references auth.users (id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index products_name_trgm on public.products using gin (public.norm_text(name) extensions.gin_trgm_ops);
create index products_brand_idx on public.products (brand_id);
create index products_category_idx on public.products (category_id);

-- A variant = one sellable pack in one market. Different sizes or
-- regional versions of "the same" product are different variants.
create table public.product_variants (
  id                  uuid primary key default gen_random_uuid(),
  product_id          uuid not null references public.products (id) on delete cascade,
  market_country_code char(2) not null references public.countries (code) default 'CR',
  variant_name        text,
  net_quantity        numeric(10, 3) check (net_quantity > 0),
  net_quantity_unit   text check (net_quantity_unit in ('g', 'kg', 'ml', 'l', 'unit')),
  packaging_type      text,
  verification_status public.verification_status not null default 'unverified',
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index product_variants_product_idx on public.product_variants (product_id);

create table public.barcodes (
  id                  uuid primary key default gen_random_uuid(),
  variant_id          uuid not null references public.product_variants (id) on delete cascade,
  gtin                text not null unique check (public.is_valid_gtin(gtin)),
  is_primary          boolean not null default true,
  source_id           uuid references public.sources (id),
  verification_status public.verification_status not null default 'unverified',
  created_at          timestamptz not null default now()
);
create index barcodes_variant_idx on public.barcodes (variant_id);

-- Versioned recipe of a variant. Old versions are kept for history.
create table public.product_formulations (
  id                  uuid primary key default gen_random_uuid(),
  variant_id          uuid not null references public.product_variants (id) on delete cascade,
  version             int not null,
  market_country_code char(2) not null references public.countries (code),
  ingredients_text    text,                 -- label text, verbatim
  nova_group          smallint check (nova_group between 1 and 4), -- human-assigned only
  is_current          boolean not null default true,
  valid_from          date not null default current_date,
  valid_to            date,
  source_id           uuid not null references public.sources (id),
  retrieved_at        timestamptz not null,
  verification_status public.verification_status not null default 'unverified',
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (variant_id, version)
);
create unique index formulations_one_current on public.product_formulations (variant_id) where is_current;

create table public.product_ingredients (
  id             uuid primary key default gen_random_uuid(),
  formulation_id uuid not null references public.product_formulations (id) on delete cascade,
  position       int not null,
  raw_text       text not null,             -- as printed on the label
  ingredient_id  uuid references public.ingredients (id),  -- null until matched
  percentage     numeric(6, 3) check (percentage >= 0 and percentage <= 100),
  parent_id      uuid references public.product_ingredients (id) on delete cascade,
  unique (formulation_id, position)
);
create index product_ingredients_ingredient_idx on public.product_ingredients (ingredient_id);

create table public.nutrition_facts (
  id                     uuid primary key default gen_random_uuid(),
  formulation_id         uuid not null references public.product_formulations (id) on delete cascade,
  basis                  public.nutrition_basis not null,
  serving_size           numeric(10, 3),
  serving_unit           text,
  servings_per_container numeric(8, 2),
  energy_kcal            numeric(8, 2) check (energy_kcal >= 0),
  energy_kj              numeric(9, 2) check (energy_kj >= 0),
  fat_g                  numeric(8, 3) check (fat_g >= 0),
  saturated_fat_g        numeric(8, 3) check (saturated_fat_g >= 0),
  trans_fat_g            numeric(8, 3) check (trans_fat_g >= 0),
  cholesterol_mg         numeric(9, 3) check (cholesterol_mg >= 0),
  carbohydrates_g        numeric(8, 3) check (carbohydrates_g >= 0),
  sugars_g               numeric(8, 3) check (sugars_g >= 0),
  added_sugars_g         numeric(8, 3) check (added_sugars_g >= 0),
  fiber_g                numeric(8, 3) check (fiber_g >= 0),
  protein_g              numeric(8, 3) check (protein_g >= 0),
  sodium_mg              numeric(10, 3) check (sodium_mg >= 0),
  extra                  jsonb not null default '{}',   -- vitamins, minerals, etc.
  source_id              uuid not null references public.sources (id),
  retrieved_at           timestamptz not null,
  verification_status    public.verification_status not null default 'unverified',
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (formulation_id, basis)
);

create table public.formulation_allergens (
  formulation_id uuid not null references public.product_formulations (id) on delete cascade,
  allergen_id    uuid not null references public.allergens (id),
  presence       public.allergen_presence not null,
  source_id      uuid references public.sources (id),
  primary key (formulation_id, allergen_id, presence)
);

-- Extra evidence attached to a product / variant / formulation.
create table public.product_sources (
  id             uuid primary key default gen_random_uuid(),
  source_id      uuid not null references public.sources (id) on delete cascade,
  product_id     uuid references public.products (id) on delete cascade,
  variant_id     uuid references public.product_variants (id) on delete cascade,
  formulation_id uuid references public.product_formulations (id) on delete cascade,
  note           text,
  created_at     timestamptz not null default now(),
  check (num_nonnulls(product_id, variant_id, formulation_id) >= 1)
);

-- ---------- science & scoring ---------------------------------------
create table public.scientific_evidence (
  id             uuid primary key default gen_random_uuid(),
  subject_type   text not null check (subject_type in ('ingredient', 'additive', 'nutrient', 'processing', 'general')),
  ingredient_id  uuid references public.ingredients (id) on delete cascade,
  additive_id    uuid references public.additives (id) on delete cascade,
  nutrient_key   text,
  title          text not null,
  summary_es     text not null,
  citation       text not null,
  url            text,
  publisher      text,
  published_year int,
  evidence_level text,
  reviewed_by    text,           -- qualified reviewer name + credential
  reviewed_at    date,
  status         public.verification_status not null default 'unverified',
  created_at     timestamptz not null default now()
);

create table public.regulatory_references (
  id             uuid primary key default gen_random_uuid(),
  country_code   char(2) references public.countries (code),  -- null = international (Codex, WHO, PAHO)
  authority      text not null,
  code           text,
  title          text not null,
  url            text,
  effective_date date,
  summary_es     text,
  status         public.verification_status not null default 'unverified',
  created_at     timestamptz not null default now()
);

-- Scoring rules live in data, not in code. The engine reads `rules`.
create table public.scoring_methodology_versions (
  id             uuid primary key default gen_random_uuid(),
  version        text not null unique,
  name           text not null,
  status         public.methodology_status not null default 'draft',
  rules          jsonb not null,
  reviewed_by    text,
  reviewed_at    date,
  approved_by    uuid references auth.users (id),
  effective_from date,
  notes          text,
  created_at     timestamptz not null default now(),
  -- Public release requires a named scientific reviewer.
  check (status <> 'approved' or (reviewed_by is not null and reviewed_at is not null))
);

create table public.product_scores (
  id                     uuid primary key default gen_random_uuid(),
  formulation_id         uuid not null references public.product_formulations (id) on delete cascade,
  methodology_version_id uuid not null references public.scoring_methodology_versions (id),
  nutrition              jsonb not null,   -- evidence-based nutritional quality
  processing             jsonb not null,   -- degree of processing
  ingredients            jsonb not null,   -- ingredient-specific considerations
  data_quality           jsonb not null,   -- completeness & confidence
  computed_at            timestamptz not null default now(),
  unique (formulation_id, methodology_version_id)
);

-- ---------- staging: submissions ------------------------------------
-- Everything enters here first (field collection, consumers, research
-- API, CSV). Nothing reaches the verified catalogue without review.
create table public.submissions (
  id                       uuid primary key default gen_random_uuid(),
  channel                  public.submission_channel not null,
  status                   public.submission_status not null default 'draft',
  submitted_by             uuid references auth.users (id),
  api_client_id            uuid,
  ingestion_batch_id       uuid,
  research_task_id         text,
  gtin                     text,
  gtin_valid               boolean generated always as (public.is_valid_gtin(gtin)) stored,
  country_code             char(2) not null references public.countries (code) default 'CR',
  retailer_id              uuid references public.retailers (id),
  store_location           text,
  price                    numeric(12, 2) check (price >= 0),
  currency                 char(3),
  collected_at             timestamptz not null default now(),
  raw_payload              jsonb,          -- as received from research/CSV
  extracted                jsonb,          -- AI extraction output (never edited)
  reviewed                 jsonb,          -- human-corrected data; wins over extracted
  ai_model                 text,
  ai_error                 text,
  confidence               numeric(4, 3) check (confidence between 0 and 1),
  completeness             numeric(4, 3) check (completeness between 0 and 1),
  known_limitations        text,
  source_id                uuid references public.sources (id),
  duplicate_of_variant_id  uuid references public.product_variants (id),
  published_variant_id     uuid references public.product_variants (id),
  published_formulation_id uuid references public.product_formulations (id),
  reviewer_id              uuid references auth.users (id),
  reviewed_at              timestamptz,
  review_notes             text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
create index submissions_status_idx on public.submissions (status, created_at desc);
create index submissions_gtin_idx on public.submissions (gtin);
create index submissions_user_idx on public.submissions (submitted_by, created_at desc);

create table public.product_photos (
  id            uuid primary key default gen_random_uuid(),
  submission_id uuid references public.submissions (id) on delete cascade,
  variant_id    uuid references public.product_variants (id) on delete set null,
  kind          public.photo_kind not null,
  storage_path  text not null unique,
  uploaded_by   uuid references auth.users (id),
  created_at    timestamptz not null default now()
);
create index product_photos_submission_idx on public.product_photos (submission_id);
create index product_photos_variant_idx on public.product_photos (variant_id);

create table public.product_prices (
  id             uuid primary key default gen_random_uuid(),
  variant_id     uuid not null references public.product_variants (id) on delete cascade,
  retailer_id    uuid references public.retailers (id),
  store_location text,
  price          numeric(12, 2) not null check (price >= 0),
  currency       char(3) not null,
  is_promo       boolean not null default false,
  observed_at    timestamptz not null,
  submission_id  uuid references public.submissions (id) on delete set null,
  source_id      uuid references public.sources (id),
  created_at     timestamptz not null default now()
);
create index product_prices_variant_idx on public.product_prices (variant_id, observed_at desc);

-- ---------- users ----------------------------------------------------
create table public.user_preferences (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  language   char(2) not null default 'es',
  settings   jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table public.user_ingredient_preferences (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  ingredient_id uuid references public.ingredients (id) on delete cascade,
  allergen_id   uuid references public.allergens (id) on delete cascade,
  additive_id   uuid references public.additives (id) on delete cascade,
  preference    text not null check (preference in ('avoid', 'limit', 'prefer')),
  created_at    timestamptz not null default now(),
  check (num_nonnulls(ingredient_id, allergen_id, additive_id) = 1)
);
create index user_ingredient_preferences_user_idx on public.user_ingredient_preferences (user_id);

create table public.scan_history (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  gtin       text not null,
  variant_id uuid references public.product_variants (id) on delete set null,
  scanned_at timestamptz not null default now()
);
create index scan_history_user_idx on public.scan_history (user_id, scanned_at desc);

-- ---------- queues ---------------------------------------------------
create table public.research_queue (
  id               uuid primary key default gen_random_uuid(),
  task_id          text not null unique,     -- e.g. RH-2026-0001, mirrors the GitHub issue
  title            text not null,
  kind             text not null default 'manufacturer_catalog',
  manufacturer_id  uuid references public.manufacturers (id),
  status           public.queue_status not null default 'open',
  github_issue_url text,
  assigned_to      text,
  details          jsonb not null default '{}',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table public.verification_queue (
  id            uuid primary key default gen_random_uuid(),
  entity_type   text not null check (entity_type in ('submission', 'conflict', 'duplicate', 'reformulation')),
  submission_id uuid references public.submissions (id) on delete cascade,
  variant_id    uuid references public.product_variants (id) on delete cascade,
  reason        text not null,
  priority      smallint not null default 3 check (priority between 1 and 5),
  status        public.queue_status not null default 'open',
  assigned_to   uuid references auth.users (id),
  created_at    timestamptz not null default now(),
  resolved_at   timestamptz
);
create index verification_queue_open_idx on public.verification_queue (status, priority, created_at);

-- ---------- operations ----------------------------------------------
create table public.api_clients (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null,
  key_prefix            text not null unique,
  key_hash              text not null,         -- sha256 hex of the full key; the key itself is never stored
  scopes                text[] not null default '{ingest:write}',
  rate_limit_per_minute int not null default 30,
  is_active             boolean not null default true,
  created_by            uuid references auth.users (id),
  created_at            timestamptz not null default now(),
  last_used_at          timestamptz
);

create table public.ingestion_batches (
  id            uuid primary key default gen_random_uuid(),
  api_client_id uuid references public.api_clients (id),
  format        text not null check (format in ('json', 'csv')),
  task_id       text,
  total         int not null default 0,
  accepted      int not null default 0,
  rejected      int not null default 0,
  duplicates    int not null default 0,
  errors        jsonb not null default '[]',
  received_at   timestamptz not null default now()
);

alter table public.submissions
  add constraint submissions_api_client_fk foreign key (api_client_id) references public.api_clients (id),
  add constraint submissions_batch_fk foreign key (ingestion_batch_id) references public.ingestion_batches (id);

create table public.ai_usage_logs (
  id            bigint generated always as identity primary key,
  submission_id uuid references public.submissions (id) on delete set null,
  purpose       text not null,
  model         text not null,
  input_tokens  int not null default 0,
  output_tokens int not null default 0,
  cost_usd      numeric(10, 5) not null default 0,
  duration_ms   int,
  success       boolean not null,
  error         text,
  created_at    timestamptz not null default now()
);
create index ai_usage_logs_created_idx on public.ai_usage_logs (created_at desc);

create table public.system_errors (
  id         bigint generated always as identity primary key,
  context    text not null,
  message    text not null,
  details    jsonb,
  created_at timestamptz not null default now()
);

create table public.audit_logs (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor_id   uuid,
  actor_role text,
  action     text not null,          -- INSERT / UPDATE / DELETE / custom
  table_name text not null,
  row_id     text,
  old_data   jsonb,
  new_data   jsonb
);
create index audit_logs_row_idx on public.audit_logs (table_name, row_id, at desc);
create index audit_logs_at_idx on public.audit_logs (at desc);

create table public.rate_limits (
  key          text not null,
  window_start timestamptz not null,
  count        int not null default 1,
  primary key (key, window_start)
);

-- ---------- updated_at triggers -------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'manufacturers', 'brands', 'ingredients', 'products',
    'product_variants', 'product_formulations', 'nutrition_facts',
    'submissions', 'research_queue', 'user_preferences'
  ] loop
    execute format(
      'create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t);
  end loop;
end $$;
