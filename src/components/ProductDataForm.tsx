"use client";
import { useState, useTransition } from "react";
import {
  ALLERGEN_CODES, CATEGORY_SLUGS, NUTRIENT_KEYS, type NutrientKey, type ProductData,
} from "@/lib/schemas/product-data";

const NUTRIENT_LABELS: Record<NutrientKey, string> = {
  energy_kcal: "Energía (kcal)", energy_kj: "Energía (kJ)", fat_g: "Grasas totales (g)",
  saturated_fat_g: "Grasas saturadas (g)", trans_fat_g: "Grasas trans (g)", cholesterol_mg: "Colesterol (mg)",
  carbohydrates_g: "Carbohidratos (g)", sugars_g: "Azúcares (g)", added_sugars_g: "Azúcares añadidos (g)",
  fiber_g: "Fibra (g)", protein_g: "Proteína (g)", sodium_mg: "Sodio (mg)",
};
const ALLERGEN_LABELS: Record<(typeof ALLERGEN_CODES)[number], string> = {
  gluten: "Gluten", crustaceans: "Crustáceos", eggs: "Huevo", fish: "Pescado", peanuts: "Maní",
  soy: "Soya", milk: "Leche", tree_nuts: "Nueces", sesame: "Ajonjolí", sulfites: "Sulfitos",
};
const CATEGORY_LABELS: Record<(typeof CATEGORY_SLUGS)[number], string> = {
  bebidas: "Bebidas", lacteos: "Lácteos y sustitutos", snacks: "Snacks", cereales: "Cereales y granolas",
  panaderia: "Panadería y galletas", dulces: "Dulces y chocolates", enlatados: "Enlatados y conservas",
  salsas: "Salsas, aderezos y untables", "granos-pastas": "Granos, arroz y pastas",
  "carnes-embutidos": "Carnes y embutidos", congelados: "Congelados", "aceites-grasas": "Aceites y grasas",
  infantil: "Alimentos infantiles", otros: "Otros",
};

export type FormResult = { ok: true } | { ok: false; error: string };
type Extra = { novaGroup: number | null; notes: string };

/**
 * Editable view of a submission's data, used by collectors (to correct the
 * AI extraction) and by admins (to verify before publishing).
 * Empty input = "not on the label" = null. Nothing is defaulted.
 */
export function ProductDataForm({ initial, unreadable = [], submitLabel, onSubmit, adminControls = false, children }: {
  initial: ProductData;
  unreadable?: string[];
  submitLabel: string;
  onSubmit: (data: ProductData, extra: Extra) => Promise<FormResult>;
  adminControls?: boolean;
  children?: React.ReactNode;
}) {
  const [d, setD] = useState<ProductData>(initial);
  // Numbers are edited as text so partial input like "12." is not destroyed.
  const [num, setNum] = useState<Record<string, string>>(() => ({
    net_quantity: initial.variant.net_quantity?.toString() ?? "",
    serving_size: initial.nutrition?.serving_size?.toString() ?? "",
    servings_per_container: initial.nutrition?.servings_per_container?.toString() ?? "",
    ...Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, initial.nutrition?.[k]?.toString() ?? ""])),
  }));
  const [basis, setBasis] = useState(initial.nutrition?.basis ?? "per_100g");
  const [servingUnit, setServingUnit] = useState(initial.nutrition?.serving_unit ?? "");
  const [nova, setNova] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const flag = (name: string) => unreadable.some((u) => u.includes(name));
  const text = (v: string) => (v.trim() === "" ? null : v.trim());
  const product = (k: keyof ProductData["product"], v: string) => setD({ ...d, product: { ...d.product, [k]: text(v) } });
  const variant = (k: keyof ProductData["variant"], v: string) => setD({ ...d, variant: { ...d.variant, [k]: text(v) } });

  const toggleAllergen = (list: "contains" | "may_contain", code: (typeof ALLERGEN_CODES)[number]) => {
    const has = d.allergens[list].includes(code);
    setD({ ...d, allergens: { ...d.allergens, [list]: has ? d.allergens[list].filter((c) => c !== code) : [...d.allergens[list], code] } });
  };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parse = (key: string): number | null | "bad" => {
      const raw = (num[key] ?? "").trim().replace(",", ".");
      if (raw === "") return null;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : "bad";
    };
    const values = Object.fromEntries(Object.keys(num).map((k) => [k, parse(k)]));
    const bad = Object.entries(values).find(([, v]) => v === "bad");
    if (bad) return setError(`Revisá el valor de “${NUTRIENT_LABELS[bad[0] as NutrientKey] ?? bad[0]}”: debe ser un número.`);
    const v = values as Record<string, number | null>;
    const hasNutrition = NUTRIENT_KEYS.some((k) => v[k] !== null);

    const data: ProductData = {
      ...d,
      variant: { ...d.variant, net_quantity: v.net_quantity || null },
      // The structured list is re-derived on the server from the verbatim text.
      ingredients: [],
      nutrition: hasNutrition ? {
        basis, serving_size: v.serving_size, serving_unit: text(servingUnit), servings_per_container: v.servings_per_container,
        ...(Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, v[k]])) as Record<NutrientKey, number | null>),
      } : null,
    };
    start(async () => {
      const result = await onSubmit(data, { novaGroup: nova ? Number(nova) : null, notes });
      if (!result.ok) setError(result.error);
    });
  }

  const input = (id: string, label: string, value: string, onChange: (v: string) => void, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label className="label" htmlFor={id}>{label}{flag(id) && <span className="chip ml-2 bg-mango-soft text-ink">revisar</span>}</label>
      <input id={id} className={`field ${flag(id) ? "border-mango" : ""}`} value={value} onChange={(e) => onChange(e.target.value)} {...props} />
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-6">
      <fieldset className="card space-y-3">
        <legend className="px-1 font-bold">Producto</legend>
        {input("gtin", "Código de barras", d.gtin ?? "", (v) => setD({ ...d, gtin: text(v) }), { inputMode: "numeric" })}
        {input("name", "Nombre del producto", d.product.name ?? "", (v) => product("name", v), { maxLength: 200 })}
        <div className="grid grid-cols-2 gap-3">
          {input("brand", "Marca", d.product.brand ?? "", (v) => product("brand", v), { maxLength: 120 })}
          {input("manufacturer", "Fabricante", d.product.manufacturer ?? "", (v) => product("manufacturer", v), { maxLength: 200 })}
        </div>
        <div>
          <label className="label" htmlFor="category">Categoría</label>
          <select id="category" className="field" value={d.product.category_slug ?? ""}
            onChange={(e) => setD({ ...d, product: { ...d.product, category_slug: (e.target.value || null) as ProductData["product"]["category_slug"] } })}>
            <option value="">Sin categoría</option>
            {CATEGORY_SLUGS.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {input("net_quantity", "Contenido neto", num.net_quantity, (v) => setNum({ ...num, net_quantity: v }), { inputMode: "decimal" })}
          <div>
            <label className="label" htmlFor="unit">Unidad</label>
            <select id="unit" className="field" value={d.variant.net_quantity_unit ?? ""}
              onChange={(e) => setD({ ...d, variant: { ...d.variant, net_quantity_unit: (e.target.value || null) as ProductData["variant"]["net_quantity_unit"] } })}>
              <option value="">—</option><option>g</option><option>kg</option><option>ml</option><option value="l">L</option><option value="unit">unidades</option>
            </select>
          </div>
          {input("variant_name", "Variante", d.variant.variant_name ?? "", (v) => variant("variant_name", v), { placeholder: "Ej.: 6 pack", maxLength: 120 })}
        </div>
      </fieldset>

      <fieldset className="card space-y-3">
        <legend className="px-1 font-bold">Ingredientes</legend>
        <label className="label" htmlFor="ingredients_text">Texto tal como aparece en la etiqueta{flag("ingredients") && <span className="chip ml-2 bg-mango-soft text-ink">revisar</span>}</label>
        <textarea id="ingredients_text" rows={5} className={`field py-2 ${flag("ingredients") ? "border-mango" : ""}`} maxLength={6000}
          value={d.ingredients_text ?? ""} onChange={(e) => setD({ ...d, ingredients_text: e.target.value === "" ? null : e.target.value })} />
        <p className="text-xs text-muted">Copiá el texto exacto. Si no se lee, dejalo vacío: no lo completés de memoria.</p>
      </fieldset>

      <fieldset className="card space-y-3">
        <legend className="px-1 font-bold">Información nutricional</legend>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="label" htmlFor="basis">Los valores están expresados</label>
            <select id="basis" className="field" value={basis} onChange={(e) => setBasis(e.target.value as typeof basis)}>
              <option value="per_100g">por 100 g</option><option value="per_100ml">por 100 ml</option><option value="per_serving">por porción</option>
            </select>
          </div>
          {input("serving_size", "Tamaño de porción", num.serving_size, (v) => setNum({ ...num, serving_size: v }), { inputMode: "decimal" })}
          {input("serving_unit", "Unidad de porción", servingUnit, setServingUnit, { placeholder: "g, ml, taza…", maxLength: 20 })}
          {input("servings_per_container", "Porciones por envase", num.servings_per_container, (v) => setNum({ ...num, servings_per_container: v }), { inputMode: "decimal" })}
          <span />
          {NUTRIENT_KEYS.map((k) => (
            <div key={k}>{input(k, NUTRIENT_LABELS[k], num[k], (v) => setNum({ ...num, [k]: v }), { inputMode: "decimal" })}</div>
          ))}
        </div>
        <p className="text-xs text-muted">Dejá vacío lo que la etiqueta no declara. “0” significa que la etiqueta dice cero.</p>
      </fieldset>

      <fieldset className="card space-y-3">
        <legend className="px-1 font-bold">Alérgenos declarados</legend>
        {(["contains", "may_contain"] as const).map((list) => (
          <div key={list}>
            <p className="label">{list === "contains" ? "Contiene" : "Puede contener"}</p>
            <div className="flex flex-wrap gap-2">
              {ALLERGEN_CODES.map((code) => {
                const on = d.allergens[list].includes(code);
                return (
                  <button key={code} type="button" aria-pressed={on} onClick={() => toggleAllergen(list, code)}
                    className={`min-h-10 rounded-full border px-3 text-sm font-semibold ${on ? "border-leaf bg-leaf text-white" : "border-line bg-card"}`}>
                    {ALLERGEN_LABELS[code]}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </fieldset>

      {adminControls && (
        <fieldset className="card space-y-3">
          <legend className="px-1 font-bold">Verificación</legend>
          <div>
            <label className="label" htmlFor="nova">Nivel de procesamiento (NOVA), si fue evaluado</label>
            <select id="nova" className="field" value={nova} onChange={(e) => setNova(e.target.value)}>
              <option value="">Sin clasificar</option>
              <option value="1">1 · Sin procesar o mínimamente procesado</option>
              <option value="2">2 · Ingrediente culinario procesado</option>
              <option value="3">3 · Procesado</option>
              <option value="4">4 · Ultraprocesado</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="notes">Notas de revisión</label>
            <textarea id="notes" rows={2} className="field py-2" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          </div>
        </fieldset>
      )}

      {error && <p role="alert" className="rounded-lg bg-achiote-soft p-3 text-sm text-achiote">{error}</p>}
      <div className="flex flex-col gap-2">
        <button className="btn btn-primary w-full" disabled={pending}>{pending ? "Guardando…" : submitLabel}</button>
        {children}
      </div>
    </form>
  );
}
