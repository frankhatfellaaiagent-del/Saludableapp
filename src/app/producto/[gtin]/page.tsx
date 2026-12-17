import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { checkGtin } from "@/lib/gtin";
import { formatQuantity, getProductByGtin } from "@/lib/catalog";
import { per100, type CriterionResult } from "@/lib/scoring";
import type { Nutrition } from "@/lib/schemas/product-data";

type Params = { params: Promise<{ gtin: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  return { title: `Producto ${(await params).gtin}` };
}

const NUTRIENT_ROWS: [keyof Nutrition, string, string][] = [
  ["energy_kcal", "Energía", "kcal"], ["fat_g", "Grasas totales", "g"], ["saturated_fat_g", "  Grasas saturadas", "g"],
  ["trans_fat_g", "  Grasas trans", "g"], ["carbohydrates_g", "Carbohidratos", "g"], ["sugars_g", "  Azúcares", "g"],
  ["added_sugars_g", "  Azúcares añadidos", "g"], ["fiber_g", "Fibra", "g"], ["protein_g", "Proteína", "g"], ["sodium_mg", "Sodio", "mg"],
];
const BASIS_ES = { per_100g: "por 100 g", per_100ml: "por 100 ml", per_serving: "por porción", derived_from_serving: "por 100 g/ml (calculado)" };
const SOURCE_ES: Record<string, string> = {
  field_collection: "Etiqueta fotografiada en tienda", consumer_submission: "Aporte de la comunidad",
  manufacturer_website: "Sitio del fabricante", manufacturer_catalog: "Catálogo del fabricante",
  manufacturer_direct: "Datos entregados por el fabricante", retailer_catalog: "Catálogo de supermercado",
  gs1: "GS1", government: "Fuente gubernamental", scientific_publication: "Publicación científica", other: "Otra fuente",
};

export default async function ProductPage({ params }: Params) {
  const check = checkGtin((await params).gtin);
  if (!check.ok) notFound();
  if (!isSupabaseConfigured()) notFound();

  const supabase = await createClient();
  const product = await getProductByGtin(supabase, check.gtin);

  const { data: { user } } = await supabase.auth.getUser();
  if (user) {
    // Best-effort scan history; failures must not affect the page.
    await supabase.from("scan_history").insert({ user_id: user.id, gtin: check.gtin, variant_id: product?.summary.variant_id ?? null });
  }

  if (!product) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Todavía no lo tenemos</h1>
        <p className="text-muted">El código <span className="font-mono">{check.gtin}</span> no está en nuestra base de datos verificada.</p>
        <div className="card space-y-3">
          <p className="font-semibold">¿Nos ayudás a agregarlo?</p>
          <p className="text-sm text-muted">Tomale cuatro fotos (frente, código, ingredientes y tabla nutricional). Lo revisamos antes de publicarlo.</p>
          <Link href={`/aportar?gtin=${check.gtin}`} className="btn btn-primary">Aportar este producto</Link>
        </div>
      </div>
    );
  }

  const { summary: s, assessment: a, formulation } = product;
  const table = per100(product.nutrition);
  const shown = table.values ?? product.nutrition[0] ?? null;
  const shownBasis = table.basis ?? (shown ? "per_serving" : null);
  const preliminary = product.methodologyStatus !== "approved" || !a.data_quality.verified;
  const excess = a.nutrition.criteria.filter((c) => c.status === "excess");

  return (
    <article className="space-y-5">
      <header>
        <p className="text-sm font-semibold text-muted">{[s.brand_name, s.category_name].filter(Boolean).join(" · ")}</p>
        <h1 className="text-2xl font-bold leading-tight">{s.product_name}</h1>
        <p className="text-sm text-muted">{[s.variant_name, formatQuantity(s), `Código ${s.gtin}`].filter(Boolean).join(" · ")}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {a.data_quality.verified
            ? <span className="chip bg-leaf-soft text-leaf-dark">✓ Datos verificados</span>
            : <span className="chip bg-mango-soft text-ink">Datos preliminares</span>}
          <span className="chip bg-paper text-muted ring-1 ring-line">Mercado: {s.market_country_code}</span>
        </div>
      </header>

      {!a.data_quality.verified && (
        <p className="rounded-xl border border-mango bg-mango-soft p-3 text-sm">
          <strong>Datos sin verificar.</strong> Esta información viene de una fuente externa y todavía no la comparamos con la etiqueta. Puede tener errores: revisá siempre el empaque.
        </p>
      )}
      {preliminary && (
        <p className="rounded-lg bg-mango-soft p-3 text-sm">
          <strong>Evaluación preliminar.</strong> {a.disclaimer_es}
        </p>
      )}

      <section className="card space-y-3" aria-labelledby="h-nutri">
        <h2 id="h-nutri" className="text-lg font-bold">Calidad nutricional</h2>
        {a.nutrition.status === "insufficient_data" ? (
          <p className="text-muted">No hay suficiente información nutricional para evaluar este producto.</p>
        ) : (
          <>
            <p className={`text-xl font-bold ${excess.length === 0 ? "text-leaf" : excess.length === 1 ? "text-mango" : "text-achiote"}`}>
              {a.nutrition.level?.label_es ?? "Evaluación parcial"}
            </p>
            <ul className="space-y-2">
              {a.nutrition.criteria.map((c) => <CriterionRow key={c.key} c={c} />)}
            </ul>
          </>
        )}
      </section>

      {a.nutrition.positives.length > 0 && (
        <section className="card" aria-labelledby="h-pos">
          <h2 id="h-pos" className="text-lg font-bold">Aspectos positivos</h2>
          <ul className="mt-2 space-y-1">
            {a.nutrition.positives.map((p) => (
              <li key={p.key} className="flex items-center gap-2"><span className="text-leaf">●</span>{p.label_es}
                <span className="text-sm text-muted">({p.value} g por 100 {shownBasis === "per_100ml" ? "ml" : "g"})</span></li>
            ))}
          </ul>
        </section>
      )}

      {(excess.length > 0 || product.allergens.length > 0 || a.nutrition.limitations_es.length > 0) && (
        <section className="card space-y-2" aria-labelledby="h-cons">
          <h2 id="h-cons" className="text-lg font-bold">Aspectos a considerar</h2>
          <ul className="space-y-1">
            {excess.map((c) => <li key={c.key} className="flex gap-2"><span className="text-achiote">●</span>{c.label_es}</li>)}
            {product.allergens.filter((x) => x.presence === "contains").length > 0 && (
              <li className="flex gap-2"><span className="text-mango">●</span>Contiene: {product.allergens.filter((x) => x.presence === "contains").map((x) => x.name_es).join(", ")}</li>
            )}
            {product.allergens.filter((x) => x.presence === "may_contain").length > 0 && (
              <li className="flex gap-2"><span className="text-mango">●</span>Puede contener: {product.allergens.filter((x) => x.presence === "may_contain").map((x) => x.name_es).join(", ")}</li>
            )}
          </ul>
          {a.nutrition.limitations_es.length > 0 && (
            <details className="text-sm text-muted">
              <summary className="cursor-pointer font-semibold">Limitaciones de esta evaluación</summary>
              <ul className="mt-1 list-disc space-y-1 pl-5">{a.nutrition.limitations_es.map((l) => <li key={l}>{l}</li>)}</ul>
            </details>
          )}
        </section>
      )}

      <section className="card space-y-2" aria-labelledby="h-proc">
        <h2 id="h-proc" className="text-lg font-bold">Nivel de procesamiento</h2>
        {a.processing.basis === "reviewed" ? (
          <p><span className="font-semibold">NOVA {a.processing.nova_group}:</span> {a.processing.label_es}</p>
        ) : (
          <p className="text-muted">{a.processing.note_es}</p>
        )}
        {a.processing.markers.length > 0 && <p className="text-sm text-muted">Ingredientes marcadores: {a.processing.markers.join(", ")}</p>}
        <details className="text-sm text-muted">
          <summary className="cursor-pointer font-semibold">¿Qué significa?</summary>
          <p className="mt-1">La clasificación NOVA agrupa los alimentos según cuánto y cómo fueron procesados. Que un alimento sea procesado no lo hace automáticamente dañino; es un dato más para decidir.</p>
        </details>
      </section>

      <section className="card space-y-2" aria-labelledby="h-ing">
        <h2 id="h-ing" className="text-lg font-bold">Ingredientes</h2>
        {product.ingredients.length > 0 ? (
          <ol className="list-decimal space-y-1 pl-5">
            {product.ingredients.map((i) => (
              <li key={i.position}>
                {i.raw_text}{i.percentage !== null && <span className="text-muted"> ({Number(i.percentage)}%)</span>}
                {i.ingredient?.is_added_sugar && <span className="chip ml-2 bg-mango-soft">azúcar añadido</span>}
                {i.ingredient?.is_sweetener && <span className="chip ml-2 bg-mango-soft">edulcorante</span>}
                {i.ingredient?.additive_id && <span className="chip ml-2 bg-paper ring-1 ring-line">aditivo</span>}
              </li>
            ))}
          </ol>
        ) : formulation?.ingredients_text ? <p>{formulation.ingredients_text}</p>
          : <p className="text-muted">Aún no tenemos la lista de ingredientes.</p>}
        <p className="text-xs text-muted">Los ingredientes se listan de mayor a menor cantidad, como en la etiqueta.
          {product.formulationCount > 1 && ` Esta es la versión ${formulation?.version} de la receta; el fabricante la ha cambiado ${product.formulationCount - 1} vez/veces.`}</p>
      </section>

      <section className="card" aria-labelledby="h-tab">
        <h2 id="h-tab" className="text-lg font-bold">Información nutricional</h2>
        {shown && shownBasis ? (
          <table className="mt-2 w-full text-sm">
            <caption className="mb-1 text-left text-muted">Valores {BASIS_ES[shownBasis]}</caption>
            <tbody>
              {NUTRIENT_ROWS.filter(([k]) => shown[k] !== null).map(([k, label, unit]) => (
                <tr key={k} className="border-t border-line">
                  <th scope="row" className={`py-1.5 text-left font-normal ${label.startsWith("  ") ? "pl-4 text-muted" : "font-semibold"}`}>{label.trim()}</th>
                  <td className="py-1.5 text-right tabular-nums">{Number(shown[k])} {unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="mt-1 text-muted">Aún no tenemos la tabla nutricional.</p>}
      </section>

      <section className="card space-y-2" aria-labelledby="h-src">
        <h2 id="h-src" className="text-lg font-bold">Fuentes de información</h2>
        <ul className="space-y-1 text-sm">
          {product.sources.map((src, i) => (
            <li key={i}>
              {SOURCE_ES[src.source_type] ?? src.source_type}: {src.url ? <a className="text-leaf underline" href={src.url} rel="noopener noreferrer nofollow" target="_blank">{src.title}</a> : src.title}
              {src.license && <span className="text-muted"> · licencia {src.license}</span>}
              <span className="text-muted"> · consultado el {new Date(src.retrieved_at).toLocaleDateString("es-CR", { timeZone: "America/Costa_Rica" })}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">
          Completitud de los datos: {Math.round(a.data_quality.completeness * 100)}% · Confianza: {a.data_quality.confidence} · Metodología {a.methodology_version}
        </p>
      </section>

      <p className="text-sm text-muted">Comparación de productos y alternativas: próximamente.</p>
    </article>
  );
}

function CriterionRow({ c }: { c: CriterionResult }) {
  const pct = c.unit === "energy_share" && c.value !== null ? `${Math.round(c.value * 100)}% de la energía (límite ${Math.round((c.threshold ?? 0) * 100)}%)`
    : c.unit === "mg_per_kcal" && c.value !== null ? `${c.value.toFixed(2)} mg por kcal (límite ${c.threshold})` : null;
  const style = c.status === "excess" ? "bg-achiote-soft text-achiote" : c.status === "ok" ? "bg-leaf-soft text-leaf-dark" : "bg-paper text-muted ring-1 ring-line";
  const text = c.status === "excess" ? (c.unit === "presence" ? "Sí" : "En exceso") : c.status === "ok" ? (c.unit === "presence" ? "No" : "Dentro del límite") : "Sin datos";
  return (
    <li className="flex items-start justify-between gap-3">
      <span>
        <span className="block font-medium">{c.label_es.replace(/^Exceso de /, "").replace(/^./, (m) => m.toUpperCase())}</span>
        {(pct || c.note_es) && <span className="block text-xs text-muted">{[pct, c.note_es].filter(Boolean).join(" · ")}</span>}
      </span>
      <span className={`chip shrink-0 ${style}`}>{text}</span>
    </li>
  );
}
