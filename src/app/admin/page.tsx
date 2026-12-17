import type { Metadata } from "next";
import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { STATUS_ES, currentData, type SubmissionRow } from "@/lib/submissions";

export const metadata: Metadata = { title: "Administración" };

type Stats = Record<string, number | string | Record<string, number> | null>;

export default async function AdminHome() {
  await requireRole(["admin"], "/admin");
  const supabase = await createClient();
  const [{ data: statsData, error }, { data: recent }, { data: errors }, { data: aiErrors }] = await Promise.all([
    supabase.rpc("admin_dashboard_stats"),
    supabase.from("submissions").select("*, retailer:retailers(name)").order("created_at", { ascending: false }).limit(8),
    supabase.from("system_errors").select("id, context, message, created_at").order("created_at", { ascending: false }).limit(5),
    supabase.from("ai_usage_logs").select("id, error, model, created_at").eq("success", false).order("created_at", { ascending: false }).limit(5),
  ]);
  const s = (statsData ?? {}) as Stats;
  const n = (k: string) => Number(s[k] ?? 0);
  const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
  const research = (s.research_by_status ?? {}) as Record<string, number>;

  const groups: [string, [string, string | number, string?][]][] = [
    ["Catálogo", [
      ["Productos", n("products_total")],
      ["Verificados", n("products_verified"), pct(n("products_verified"), n("products_total"))],
      ["Presentaciones (GTIN)", n("barcodes_total")],
      ["Fabricantes", n("manufacturers")],
      ["Marcas", n("brands")],
      ["Ingredientes catalogados", n("ingredients")],
    ]],
    ["Calidad de datos", [
      ["Completitud promedio", s.avg_completeness === null || s.avg_completeness === undefined ? "—" : `${Math.round(Number(s.avg_completeness) * 100)}%`],
      ["Sin tabla nutricional", n("missing_nutrition")],
      ["Sin ingredientes", n("missing_ingredients")],
      ["Ingredientes sin identificar", n("ingredient_lines_unmatched")],
      ["Posibles duplicados", n("duplicate_candidates")],
      ["Conflictos abiertos", n("conflicts_open")],
    ]],
    ["Flujo de trabajo", [
      ["Envíos pendientes", n("submissions_pending")],
      ["Cola de verificación", n("verification_open")],
      ["Investigación abierta", (research.open ?? 0) + (research.in_progress ?? 0)],
      ["Investigación entregada", (research.submitted ?? 0) + (research.done ?? 0)],
      ["Lotes de ingesta (30 d)", n("ingestion_batches_30d"), `${n("ingestion_rows_30d")} registros`],
    ]],
    ["Sistema (30 días)", [
      ["Llamadas a IA", n("ai_calls_30d")],
      ["Errores de extracción", n("ai_errors_30d")],
      ["Costo estimado de IA", `$${Number(s.ai_cost_usd_30d ?? 0).toFixed(2)}`],
      ["Errores del sistema (7 d)", n("system_errors_7d")],
    ]],
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Administración</h1>
        <Link href="/admin/claves" className="text-sm font-semibold text-leaf">Claves de API</Link>
      </div>
      {error && <p role="alert" className="rounded-lg bg-achiote-soft p-3 text-sm text-achiote">No se pudieron cargar las estadísticas.</p>}
      <Link href="/admin/revision" className="btn btn-primary w-full">Verificar envíos ({n("verification_open")})</Link>

      {groups.map(([title, items]) => (
        <section key={title} className="space-y-2">
          <h2 className="text-lg font-bold">{title}</h2>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {items.map(([label, value, sub]) => (
              <div key={label} className="card p-3">
                <dt className="text-xs font-medium text-muted">{label}</dt>
                <dd className="text-2xl font-bold tabular-nums">{value}</dd>
                {sub && <dd className="text-xs text-muted">{sub}</dd>}
              </div>
            ))}
          </dl>
        </section>
      ))}

      <section className="space-y-2">
        <h2 className="text-lg font-bold">Envíos recientes</h2>
        <ul className="space-y-2">
          {((recent ?? []) as SubmissionRow[]).map((r) => {
            const st = STATUS_ES[r.status] ?? STATUS_ES.draft;
            return (
              <li key={r.id}>
                <Link href={`/admin/revision/${r.id}`} className="card flex items-center justify-between gap-3 p-3">
                  <span className="text-sm"><span className="font-semibold">{currentData(r).product.name ?? r.gtin ?? "Sin identificar"}</span>
                    <span className="block text-muted">{r.channel} · {new Date(r.created_at).toLocaleString("es-CR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Costa_Rica" })}</span></span>
                  <span className={`chip shrink-0 ${st.tone}`}>{st.label}</span>
                </Link>
              </li>
            );
          })}
          {!recent?.length && <li className="card text-muted">Aún no hay envíos.</li>}
        </ul>
      </section>

      {(errors?.length || aiErrors?.length) ? (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Errores recientes</h2>
          <ul className="card space-y-2 text-sm">
            {aiErrors?.map((e) => <li key={`ai${e.id}`}><span className="chip bg-mango-soft">IA</span> {e.error} <span className="text-muted">· {e.model}</span></li>)}
            {errors?.map((e) => <li key={`sys${e.id}`}><span className="chip bg-achiote-soft text-achiote">{e.context}</span> {e.message}</li>)}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
