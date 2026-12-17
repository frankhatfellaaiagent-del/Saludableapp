import type { Metadata } from "next";
import Link from "next/link";
import { requireRole, STAFF_COLLECT } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { SubmissionRow } from "@/lib/submissions";
import { SubmissionList } from "@/components/SubmissionList";
import { AutoRefresh } from "@/components/AutoRefresh";
import { isExtractionRunning } from "@/lib/submissions";

export const metadata: Metadata = { title: "Recolección" };

const OPEN = ["uploaded", "extracting", "extracted", "error", "draft"];

export default async function CollectHome({ searchParams }: { searchParams: Promise<{ enviado?: string; revisado?: string }> }) {
  const user = await requireRole(STAFF_COLLECT, "/recolectar");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.from("submissions")
    .select("*, retailer:retailers(name)")
    .eq("submitted_by", user.id).eq("channel", "collector")
    .order("created_at", { ascending: false }).limit(100);
  const rows = (data ?? []) as SubmissionRow[];
  const pending = rows.filter((r) => OPEN.includes(r.status));
  const sent = rows.filter((r) => !OPEN.includes(r.status));
  const today = rows.filter((r) => new Date(r.created_at).toDateString() === new Date().toDateString()).length;

  return (
    <div className="space-y-6">
      <AutoRefresh active={rows.some((r) => isExtractionRunning(r))} />
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-bold">Recolección</h1>
          <p className="text-sm text-muted">{today} producto{today === 1 ? "" : "s"} hoy · {rows.length} recientes</p>
        </div>
      </div>
      <Link href="/recolectar/nuevo" className="btn btn-primary w-full text-lg">＋ Nuevo producto</Link>
      {sp.enviado && <p role="status" className="rounded-lg bg-leaf-soft p-3 text-sm text-leaf-dark">Enviado. Estamos leyendo la etiqueta; podés seguir con el siguiente producto.</p>}
      {sp.revisado && <p role="status" className="rounded-lg bg-leaf-soft p-3 text-sm text-leaf-dark">Listo, quedó en verificación.</p>}

      <section className="space-y-2">
        <h2 className="text-lg font-bold">Pendientes de tu revisión ({pending.length})</h2>
        <SubmissionList rows={pending} hrefBase="/recolectar" empty="No tenés pendientes. ¡Buen trabajo!" />
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-bold">Enviados ({sent.length})</h2>
        <SubmissionList rows={sent} hrefBase="/recolectar" empty="Todavía no has enviado productos a verificación." />
      </section>
    </div>
  );
}
