import type { Metadata } from "next";
import Link from "next/link";
import { requireRole, STAFF_COLLECT } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { CollectWizard } from "@/components/CollectWizard";
import { DEFAULT_COUNTRY } from "@/lib/brand";

export const metadata: Metadata = { title: "Nuevo producto" };

export default async function NewCollection() {
  await requireRole(STAFF_COLLECT, "/recolectar/nuevo");
  const supabase = await createClient();
  const { data: retailers } = await supabase.from("retailers").select("id, name")
    .eq("country_code", DEFAULT_COUNTRY).eq("is_active", true).order("name");
  return (
    <div className="space-y-4">
      <Link href="/recolectar" className="text-sm font-semibold text-leaf">‹ Volver</Link>
      <h1 className="text-2xl font-bold">Nuevo producto</h1>
      <CollectWizard channel="collector" retailers={retailers ?? []} initialGtin={null} doneHref="/recolectar" />
    </div>
  );
}
