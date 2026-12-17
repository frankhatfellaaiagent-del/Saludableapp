import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { checkGtin } from "@/lib/gtin";
import type { SubmissionRow } from "@/lib/submissions";
import { CollectWizard } from "@/components/CollectWizard";
import { SubmissionList } from "@/components/SubmissionList";
import { AutoRefresh } from "@/components/AutoRefresh";
import { isExtractionRunning } from "@/lib/submissions";

export const metadata: Metadata = { title: "Aportar producto" };

export default async function ContributePage({ searchParams }: { searchParams: Promise<{ gtin?: string; enviado?: string; revisado?: string }> }) {
  const sp = await searchParams;
  const gtin = checkGtin(sp.gtin);
  const user = await requireRole(["admin", "collector", "researcher", "consumer"], `/aportar${gtin.ok ? `?gtin=${gtin.gtin}` : ""}`);
  const supabase = await createClient();
  const { data } = await supabase.from("submissions").select("*, retailer:retailers(name)")
    .eq("submitted_by", user.id).eq("channel", "consumer").order("created_at", { ascending: false }).limit(20);
  const rows = (data ?? []) as SubmissionRow[];
  const justSent = sp.enviado || sp.revisado;

  return (
    <div className="space-y-6">
      <AutoRefresh active={rows.some((r) => isExtractionRunning(r))} />
      <h1 className="text-2xl font-bold">Aportar un producto</h1>
      {justSent ? (
        <p role="status" className="rounded-lg bg-leaf-soft p-3 text-sm text-leaf-dark">
          ¡Gracias! {sp.enviado ? "Cuando terminemos de leer la etiqueta, revisá que los datos estén bien." : "Lo verificamos antes de publicarlo."}
        </p>
      ) : (
        <>
          <p className="text-muted">Tomá fotos claras del empaque. Revisamos todo antes de publicarlo.</p>
          <CollectWizard channel="consumer" retailers={[]} initialGtin={gtin.ok ? gtin.gtin : null} doneHref="/aportar" />
        </>
      )}
      {rows.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Tus aportes</h2>
          <SubmissionList rows={rows} hrefBase="/aportar" empty="" />
        </section>
      )}
    </div>
  );
}
