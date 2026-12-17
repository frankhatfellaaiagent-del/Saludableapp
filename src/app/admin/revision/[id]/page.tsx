import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { STATUS_ES, currentData, signedPhotoUrls, unreadableFields, type SubmissionRow } from "@/lib/submissions";
import { formatQuantity, type VariantSummary } from "@/lib/catalog";
import { PhotoStrip } from "@/components/PhotoStrip";
import { ProductDataForm } from "@/components/ProductDataForm";
import { approveSubmission, rejectSubmission } from "../../actions";

export const metadata: Metadata = { title: "Verificar envío" };

export default async function AdminReview({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await params;
  await requireRole(["admin"], `/admin/revision/${id}`);
  if (!z.uuid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const { data: row } = await supabase.from("submissions").select("*, retailer:retailers(name)").eq("id", id).maybeSingle();
  if (!row) notFound();
  const s = row as SubmissionRow;
  const data = currentData(s);
  const status = STATUS_ES[s.status] ?? STATUS_ES.draft;
  const closed = ["approved", "rejected", "duplicate"].includes(s.status);

  const [photos, existing, similar, audit] = await Promise.all([
    signedPhotoUrls(supabase, id),
    s.gtin ? supabase.from("variant_summary").select("*").eq("gtin", s.gtin).maybeSingle<VariantSummary>() : null,
    data.product.name ? supabase.rpc("search_products", { q: data.product.name, max_results: 5 }) : null,
    supabase.from("audit_logs").select("id, at, action, actor_role").eq("table_name", "submissions").eq("row_id", id).order("at", { ascending: false }).limit(10),
  ]);
  const similarRows = ((similar?.data ?? []) as VariantSummary[]).filter((v) => v.gtin !== s.gtin);
  const source = (s.raw_payload as { source?: { title?: string; url?: string; retrieved_at?: string; license?: string; usage_permission?: string } } | null)?.source;
  const { error } = await searchParams;

  return (
    <div className="space-y-5">
      <Link href="/admin/revision" className="text-sm font-semibold text-leaf">‹ Verificación</Link>
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-2xl font-bold">{data.product.name ?? "Envío sin nombre"}</h1>
        <span className={`chip shrink-0 ${status.tone}`}>{status.label}</span>
      </div>
      <p className="text-sm text-muted">
        Canal: {s.channel}{s.research_task_id && ` · Tarea ${s.research_task_id}`}{s.retailer && ` · ${s.retailer.name}`}{s.store_location && ` (${s.store_location})`}
        {s.price !== null && ` · ${s.currency} ${Number(s.price).toLocaleString("es-CR")}`}
        {s.completeness !== null && ` · Completitud ${Math.round(Number(s.completeness) * 100)}%`}
        {s.ai_model && ` · IA: ${s.ai_model}`}
      </p>
      {error && <p role="alert" className="rounded-lg bg-achiote-soft p-3 text-sm text-achiote">{error === "motivo" ? "Indicá el motivo del rechazo (mínimo 3 caracteres)." : "No se pudo rechazar el envío."}</p>}

      <PhotoStrip photos={photos} />

      {source && (
        <div className="card text-sm">
          <p className="font-semibold">Fuente declarada por investigación</p>
          <p>{source.url ? <a className="text-leaf underline" href={source.url} target="_blank" rel="noopener noreferrer nofollow">{source.title}</a> : source.title}</p>
          <p className="text-muted">Consultada: {source.retrieved_at ?? "—"} · Licencia: {source.license ?? "no indicada"} · Permiso de uso: {source.usage_permission ?? "no indicado"}</p>
        </div>
      )}
      {s.known_limitations && <p className="rounded-lg bg-mango-soft p-3 text-sm"><strong>Limitaciones conocidas:</strong> {s.known_limitations}</p>}

      {existing?.data && (
        <div className="card border-mango text-sm">
          <p className="font-semibold">Este código ya existe en el catálogo</p>
          <p>{existing.data.product_name} {existing.data.brand_name && `· ${existing.data.brand_name}`} {formatQuantity(existing.data) && `· ${formatQuantity(existing.data)}`} — <Link className="text-leaf underline" href={`/producto/${s.gtin}`}>ver</Link></p>
          <p className="text-muted">Al publicar: si los ingredientes cambiaron se crea una nueva versión de la formulación (se conserva la anterior); el nombre y la marca existentes no se modifican; el precio se agrega al historial.</p>
        </div>
      )}
      {similarRows.length > 0 && (
        <div className="card text-sm">
          <p className="font-semibold">Productos parecidos (verificá que no sea un duplicado u otra presentación)</p>
          <ul className="mt-1 space-y-1">
            {similarRows.map((v) => (
              <li key={v.variant_id}><Link className="text-leaf underline" href={`/producto/${v.gtin}`}>{v.product_name}</Link> <span className="text-muted">{[v.brand_name, formatQuantity(v), v.gtin].filter(Boolean).join(" · ")}</span></li>
            ))}
          </ul>
        </div>
      )}

      {closed ? (
        <div className="card text-sm">
          <p>Este envío está cerrado{s.review_notes && `: ${s.review_notes}`}.</p>
          {s.status === "approved" && s.gtin && <Link className="text-leaf underline" href={`/producto/${s.gtin}`}>Ver producto publicado</Link>}
        </div>
      ) : (
        <>
          <ProductDataForm initial={data} unreadable={unreadableFields(s)} adminControls
            submitLabel="Verificar y publicar" onSubmit={approveSubmission.bind(null, s.id)} />
          <form action={rejectSubmission} className="card space-y-3">
            <input type="hidden" name="id" value={s.id} />
            <label className="label" htmlFor="reason">Rechazar envío</label>
            <input id="reason" name="reason" className="field" placeholder="Motivo (lo verá quien lo envió)" minLength={3} maxLength={500} required />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="duplicate" value="1" className="h-5 w-5" /> Es un duplicado</label>
            <button className="btn btn-danger w-full">Rechazar</button>
          </form>
        </>
      )}

      <details className="text-sm text-muted">
        <summary className="cursor-pointer font-semibold">Historial de cambios</summary>
        <ul className="mt-2 space-y-1">
          {audit.data?.map((a) => (
            <li key={a.id}>{new Date(a.at).toLocaleString("es-CR", { timeZone: "America/Costa_Rica" })} · {a.action} · {a.actor_role}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
