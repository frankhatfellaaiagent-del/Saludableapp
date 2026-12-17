import type { Metadata } from "next";
import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { SubmissionRow } from "@/lib/submissions";
import { SubmissionList } from "@/components/SubmissionList";

export const metadata: Metadata = { title: "Verificación" };

export default async function ReviewQueue({ searchParams }: { searchParams: Promise<{ publicado?: string; rechazado?: string; ver?: string }> }) {
  await requireRole(["admin"], "/admin/revision");
  const sp = await searchParams;
  const all = sp.ver === "todos";
  const supabase = await createClient();
  let query = supabase.from("submissions").select("*, retailer:retailers(name)").order("created_at", { ascending: true }).limit(100);
  query = all ? query : query.eq("status", "needs_review");
  const [{ data }, { data: conflicts }] = await Promise.all([
    query,
    supabase.from("verification_queue").select("id, reason, entity_type, submission_id, created_at")
      .in("entity_type", ["conflict", "duplicate"]).eq("status", "open").order("priority").limit(20),
  ]);

  return (
    <div className="space-y-5">
      <Link href="/admin" className="text-sm font-semibold text-leaf">‹ Administración</Link>
      <div className="flex items-end justify-between">
        <h1 className="text-2xl font-bold">Verificación</h1>
        <Link href={all ? "/admin/revision" : "/admin/revision?ver=todos"} className="text-sm font-semibold text-leaf">
          {all ? "Solo pendientes" : "Ver todos"}
        </Link>
      </div>
      {sp.publicado && <p role="status" className="rounded-lg bg-leaf-soft p-3 text-sm text-leaf-dark">Publicado. <Link className="underline" href={`/producto/${sp.publicado}`}>Ver producto</Link></p>}
      {sp.rechazado && <p role="status" className="rounded-lg bg-mango-soft p-3 text-sm">Envío rechazado.</p>}

      {!!conflicts?.length && (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Conflictos de información</h2>
          <ul className="space-y-2">
            {conflicts.map((c) => (
              <li key={c.id}><Link href={`/admin/revision/${c.submission_id}`} className="card block border-mango text-sm">{c.reason}</Link></li>
            ))}
          </ul>
        </section>
      )}
      <SubmissionList rows={(data ?? []) as SubmissionRow[]} hrefBase="/admin/revision" empty="No hay envíos pendientes de verificación." />
    </div>
  );
}
