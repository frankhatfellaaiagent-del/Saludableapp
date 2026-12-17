-- =====================================================================
-- 0004 · Reference data (safe to re-run)
-- Markets, Costa Rican retailers, top-level categories, allergens and
-- the DRAFT scoring methodology. Items marked "seed" still need
-- confirmation through the research protocol.
-- =====================================================================

insert into public.countries (code, name_es, name_en, currency_code, is_active) values
  ('CR', 'Costa Rica',  'Costa Rica',  'CRC', true),
  ('GT', 'Guatemala',   'Guatemala',   'GTQ', false),
  ('SV', 'El Salvador', 'El Salvador', 'USD', false),
  ('HN', 'Honduras',    'Honduras',    'HNL', false),
  ('NI', 'Nicaragua',   'Nicaragua',   'NIO', false),
  ('PA', 'Panamá',      'Panama',      'PAB', false)
on conflict (code) do nothing;

insert into public.retailers (name, country_code) values
  ('Walmart', 'CR'), ('Masxmenos', 'CR'), ('Maxi Palí', 'CR'), ('Palí', 'CR'),
  ('Auto Mercado', 'CR'), ('Fresh Market', 'CR'), ('PriceSmart', 'CR'),
  ('MegaSuper', 'CR'), ('Perimercados', 'CR'), ('Super Compro', 'CR'),
  ('AM PM', 'CR'), ('Vindi', 'CR'), ('Otro', 'CR')
on conflict (country_code, name) do nothing;

insert into public.product_categories (slug, name_es, name_en, is_beverage) values
  ('bebidas',            'Bebidas',                     'Beverages',              true),
  ('lacteos',            'Lácteos y sustitutos',        'Dairy & alternatives',   false),
  ('snacks',             'Snacks y bocadillos',         'Snacks',                 false),
  ('cereales',           'Cereales y granolas',         'Cereals & granola',      false),
  ('panaderia',          'Panadería y galletas',        'Bakery & cookies',       false),
  ('dulces',             'Dulces y chocolates',         'Sweets & chocolate',     false),
  ('enlatados',          'Enlatados y conservas',       'Canned goods',           false),
  ('salsas',             'Salsas, aderezos y untables', 'Sauces & spreads',       false),
  ('granos-pastas',      'Granos, arroz y pastas',      'Grains, rice & pasta',   false),
  ('carnes-embutidos',   'Carnes y embutidos',          'Meat & deli',            false),
  ('congelados',         'Congelados',                  'Frozen',                 false),
  ('aceites-grasas',     'Aceites y grasas',            'Oils & fats',            false),
  ('infantil',           'Alimentos infantiles',        'Baby & toddler food',    false),
  ('otros',              'Otros',                       'Other',                  false)
on conflict (slug) do nothing;

-- seed: aligned with the Codex general labelling standard list; confirm
-- against current RTCA / Costa Rican labelling regulation.
insert into public.allergens (code, name_es, name_en) values
  ('gluten',      'Cereales con gluten',   'Cereals containing gluten'),
  ('crustaceans', 'Crustáceos',            'Crustaceans'),
  ('eggs',        'Huevo',                 'Eggs'),
  ('fish',        'Pescado',               'Fish'),
  ('peanuts',     'Maní',                  'Peanuts'),
  ('soy',         'Soya',                  'Soy'),
  ('milk',        'Leche',                 'Milk'),
  ('tree_nuts',   'Nueces de árbol',       'Tree nuts'),
  ('sesame',      'Ajonjolí (sésamo)',     'Sesame'),
  ('sulfites',    'Sulfitos',              'Sulphites')
on conflict (code) do nothing;

insert into public.scoring_methodology_versions (version, name, status, rules, notes)
values (
  '0.1.0-draft',
  'Borrador inicial (OPS 2016 + NOVA)',
  'draft',
  $rules${
  "version": "0.1.0-draft",
  "name": "Borrador inicial basado en el Modelo de Perfil de Nutrientes de la OPS (2016)",
  "disclaimer_es": "Metodología en borrador, pendiente de revisión científica calificada. No constituye consejo médico.",
  "nutrition": {
    "model": "paho_npm_2016",
    "scope_note_es": "El modelo de la OPS se diseñó para productos procesados y ultraprocesados. Si el nivel de procesamiento no ha sido verificado, el resultado se muestra como preliminar.",
    "applies_to_nova_groups": [
      3,
      4
    ],
    "criteria": [
      {
        "key": "sugars",
        "label_es": "Exceso de azúcares libres",
        "type": "energy_share",
        "nutrient": "added_sugars_g",
        "fallback_nutrient": "sugars_g",
        "fallback_note_es": "La etiqueta no declara azúcares añadidos; se usaron los azúcares totales como aproximación, lo que puede sobreestimar el resultado.",
        "kcal_per_g": 4,
        "threshold": 0.1
      },
      {
        "key": "total_fat",
        "label_es": "Exceso de grasas totales",
        "type": "energy_share",
        "nutrient": "fat_g",
        "kcal_per_g": 9,
        "threshold": 0.3
      },
      {
        "key": "saturated_fat",
        "label_es": "Exceso de grasas saturadas",
        "type": "energy_share",
        "nutrient": "saturated_fat_g",
        "kcal_per_g": 9,
        "threshold": 0.1
      },
      {
        "key": "trans_fat",
        "label_es": "Exceso de grasas trans",
        "type": "energy_share",
        "nutrient": "trans_fat_g",
        "kcal_per_g": 9,
        "threshold": 0.01
      },
      {
        "key": "sodium",
        "label_es": "Exceso de sodio",
        "type": "per_kcal",
        "nutrient": "sodium_mg",
        "threshold": 1
      },
      {
        "key": "sweeteners",
        "label_es": "Contiene edulcorantes",
        "type": "ingredient_flag",
        "flag": "is_sweetener"
      }
    ],
    "positives": [
      {
        "key": "fiber_high",
        "label_es": "Alto contenido de fibra",
        "nutrient": "fiber_g",
        "basis": "per_100g",
        "min": 6,
        "supersedes": "fiber_source"
      },
      {
        "key": "fiber_source",
        "label_es": "Fuente de fibra",
        "nutrient": "fiber_g",
        "basis": "per_100g",
        "min": 3
      },
      {
        "key": "protein_high",
        "label_es": "Alto contenido de proteína",
        "nutrient": "protein_g",
        "basis": "per_100g",
        "min": 10,
        "supersedes": "protein_source"
      },
      {
        "key": "protein_source",
        "label_es": "Fuente de proteína",
        "nutrient": "protein_g",
        "basis": "per_100g",
        "min": 5
      }
    ],
    "levels": [
      {
        "key": "sin_excesos",
        "max_excess": 0,
        "label_es": "Sin excesos detectados"
      },
      {
        "key": "un_exceso",
        "max_excess": 1,
        "label_es": "Un nutriente crítico en exceso"
      },
      {
        "key": "varios_excesos",
        "max_excess": 99,
        "label_es": "Varios nutrientes críticos en exceso"
      }
    ]
  },
  "processing": {
    "classification": "nova",
    "labels_es": {
      "1": "Sin procesar o mínimamente procesado",
      "2": "Ingrediente culinario procesado",
      "3": "Procesado",
      "4": "Ultraprocesado"
    },
    "marker_note_es": "Indicio basado en ingredientes marcadores; no es una clasificación verificada.",
    "min_markers_for_hint": 1
  },
  "data_quality": {
    "weights": {
      "gtin": 0.1,
      "product_name": 0.1,
      "brand": 0.05,
      "net_quantity": 0.05,
      "ingredients": 0.3,
      "nutrition_core": 0.3,
      "nutrition_detail": 0.1
    },
    "nutrition_core": [
      "energy_kcal",
      "fat_g",
      "carbohydrates_g",
      "protein_g",
      "sodium_mg"
    ],
    "nutrition_detail": [
      "saturated_fat_g",
      "trans_fat_g",
      "sugars_g",
      "fiber_g"
    ]
  },
  "references": [
    {
      "key": "paho_npm_2016",
      "citation": "Organización Panamericana de la Salud. Modelo de perfil de nutrientes de la OPS. Washington, DC: OPS; 2016.",
      "status": "pendiente de verificación por investigación"
    },
    {
      "key": "nova",
      "citation": "Monteiro CA et al. Clasificación NOVA de alimentos según el grado de procesamiento.",
      "status": "pendiente de verificación por investigación"
    },
    {
      "key": "codex_cac_gl_23",
      "citation": "Codex Alimentarius. Directrices para el uso de declaraciones nutricionales y saludables (CAC/GL 23-1997).",
      "status": "pendiente de verificación por investigación"
    }
  ]
}$rules$::jsonb,
  'Generated from src/lib/scoring/rules/v0.1.0-draft.json. Not for public release until scientifically reviewed.'
)
on conflict (version) do nothing;
