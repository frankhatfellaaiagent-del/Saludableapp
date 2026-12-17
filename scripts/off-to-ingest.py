#!/usr/bin/env python3
"""Convert an Open Food Facts CSV export into ingest records (docs/API_SPEC.md).

Usage: python3 -I scripts/off-to-ingest.py <off-export.csv> <out.json>

Nothing is invented: a value that is missing or cannot be read unambiguously
stays null. OFF-computed scores (NOVA, Nutri-Score) are deliberately ignored.
The output still has to pass the normal ingest validation and human review.
"""
import csv, json, re, sys, collections

csv.field_size_limit(10**9)

NUTRIENTS = {  # ours -> (OFF column, multiplier)
    "energy_kcal": ("energy-kcal_100g", 1), "energy_kj": ("energy-kj_100g", 1),
    "fat_g": ("fat_100g", 1), "saturated_fat_g": ("saturated-fat_100g", 1),
    "trans_fat_g": ("trans-fat_100g", 1), "cholesterol_mg": ("cholesterol_100g", 1000),
    "carbohydrates_g": ("carbohydrates_100g", 1), "sugars_g": ("sugars_100g", 1),
    "added_sugars_g": ("added-sugars_100g", 1), "fiber_g": ("fiber_100g", 1),
    "protein_g": ("proteins_100g", 1), "sodium_mg": ("sodium_100g", 1000),
}
ALLERGENS = {
    "en:gluten": "gluten", "en:crustaceans": "crustaceans", "en:eggs": "eggs", "en:fish": "fish",
    "en:peanuts": "peanuts", "en:soybeans": "soy", "en:milk": "milk", "en:nuts": "tree_nuts",
    "en:sesame-seeds": "sesame", "en:sulphur-dioxide-and-sulphites": "sulfites",
}
# First match wins; checked against the most specific OFF category tags first.
CATEGORY_RULES = [
    ("infantil", ("baby-",)),
    ("bebidas", ("beverage", "drinks", "waters", "juices", "sodas", "teas", "coffees", "beers", "wines")),
    ("lacteos", ("dairies", "milks", "yogurt", "cheese", "butters", "creams")),
    ("carnes-embutidos", ("meats", "sausages", "hams", "poultr")),
    ("congelados", ("frozen", "ice-creams")),
    ("enlatados", ("canned", "tunas", "sardines")),
    ("salsas", ("sauces", "mayonnaise", "ketchup", "mustards", "condiments", "dressings")),
    ("aceites-grasas", ("oils", "margarines", "fats")),
    ("panaderia", ("breads", "biscuits", "cookies", "cakes", "pastries", "crackers", "tortillas")),
    ("cereales", ("breakfast-cereals", "cereal-bars", "mueslis", "oat-flakes", "extruded-cereals")),
    ("dulces", ("chocolates", "candies", "confectioner", "chewing-gum", "sweet-spreads", "honeys", "jams", "sugars", "syrups")),
    ("snacks", ("snacks", "crisps", "chips", "popcorn", "nuts")),
    ("granos-pastas", ("pastas", "rices", "legumes", "beans", "lentils", "flours", "noodles", "cereals-and-their-products")),
]
NON_FOOD = ("open-beauty-facts", "non-food", "open-products-facts", "open-pet-food-facts", "pet-food")
LIMITATION = ("Open Food Facts community data, not independently verified against the label. "
              "Nutrition is as reported by OFF per 100 g/ml; g vs ml basis inferred from the package quantity.")


def num(v, mult=1):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    if x != x or x < 0 or x in (float("inf"),):
        return None
    return round(x * mult, 3)


def quantity(text):
    m = re.fullmatch(r"\s*(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|l)\s*", text or "", re.I)
    if not m:
        return None, None
    q, u = float(m.group(1).replace(",", ".")), m.group(2).lower()
    if q <= 0:
        return None, None
    if u == "cl":
        q, u = q * 10, "ml"
    return round(q, 3), u


def serving(text):
    found = re.findall(r"(\d+(?:[.,]\d+)?)\s*(g|ml)\b", text or "", re.I)
    if len(found) != 1:  # ambiguous or absent -> leave empty
        return None, None
    return round(float(found[0][0].replace(",", ".")), 3), found[0][1].lower()


def category(tags):
    for tag in reversed([t.split(":", 1)[-1] for t in tags]):
        for slug, needles in CATEGORY_RULES:
            if any(n in tag for n in needles):
                return slug
    return None


def allergen_codes(raw):
    tags = [t.strip() for t in (raw or "").split(",") if t.strip()]
    mapped = sorted({ALLERGENS[t] for t in tags if t in ALLERGENS})
    return mapped, [t for t in tags if t not in ALLERGENS]


def main(src, out):
    stats, records, seen = collections.Counter(), [], set()
    for row in csv.DictReader(open(src, encoding="utf-8-sig", newline="")):
        stats["rows"] += 1
        code = (row.get("code") or "").strip()
        name = " ".join((row.get("product_name") or "").split())
        tags = [t for t in (row.get("categories_tags") or "").split(",") if t]
        if any(n in t for t in tags for n in NON_FOOD):
            stats["skipped_non_food_category"] += 1; continue
        if len(name) < 2:
            stats["skipped_no_name"] += 1; continue
        if code in seen:
            stats["skipped_duplicate_code"] += 1; continue
        seen.add(code)

        nutrition = {k: num(row.get(col), mult) for k, (col, mult) in NUTRIENTS.items()}
        has_nutrition = any(v is not None for v in nutrition.values())
        ingredients = (row.get("ingredients_text") or "").strip() or None
        notes = [LIMITATION]
        if ingredients and len(ingredients) > 6000:
            ingredients = None; notes.append("Ingredient text over 6000 characters was left out.")
        if not has_nutrition and not ingredients:
            stats["skipped_no_nutrition_or_ingredients"] += 1; continue

        qty, unit = quantity(row.get("quantity"))
        s_size, s_unit = serving(row.get("serving_size"))
        contains, unknown_c = allergen_codes(row.get("allergens"))
        may, unknown_m = allergen_codes(row.get("traces_tags"))
        if unknown_c or unknown_m:
            notes.append("Unmapped OFF allergen/trace tags: " + ", ".join(unknown_c + unknown_m))
        brand = (row.get("brands") or "").split(",")[0].strip()[:120] or None

        records.append({
            "gtin": code, "market": "CR",
            "product": {"name": name[:200], "brand": brand, "category_slug": category(tags)},
            "variant": {"net_quantity": qty, "net_quantity_unit": unit},
            "ingredients_text": ingredients,
            "nutrition": ({"basis": "per_100ml" if unit in ("ml", "l") else "per_100g",
                           "serving_size": s_size, "serving_unit": s_unit, **nutrition} if has_nutrition else None),
            "allergens": {"contains": contains, "may_contain": [a for a in may if a not in contains]},
            "source": {"type": "other", "title": "Open Food Facts", "url": row.get("url") or None,
                       "publisher": "Open Food Facts contributors",
                       "retrieved_at": row.get("source_snapshot_date") or None,
                       "license": "ODbL 1.0 (database) / DbCL 1.0 (contents)",
                       "usage_permission": "Attribution and share-alike required (ODbL)"},
            "verification_status": "unverified",
            "known_limitations": " ".join(notes)[:1000],
        })
    stats["converted"] = len(records)
    json.dump(records, open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print(json.dumps(stats, indent=1))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
