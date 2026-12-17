import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { checkGtin } from "@/lib/gtin";
import { formatQuantity, type VariantSummary } from "@/lib/catalog";
import { SetupNotice } from "@/components/SetupNotice";

export const metadata: Metadata = { title: "Buscar" };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = ((await searchParams).q ?? "").trim().slice(0, 100);
  let results: VariantSummary[] = [];
  if (q.length >= 2 && isSupabaseConfigured()) {
    const supabase = await createClient();
    const { data } = await supabase.rpc("search_products", { q, max_results: 30 });
    results = (data ?? []) as VariantSummary[];
  }
  const asGtin = checkGtin(q);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Buscar</h1>
      {!isSupabaseConfigured() && <SetupNotice />}
      <form className="flex gap-2" role="search">
        <label htmlFor="q" className="sr-only">Buscar producto o marca</label>
        <input id="q" name="q" defaultValue={q} className="field" placeholder="Producto, marca o código de barras" enterKeyHint="search" autoFocus={!q} />
        <button className="btn btn-primary shrink-0">Buscar</button>
      </form>

      {q.length >= 2 && results.length === 0 && (
        <div className="card space-y-3">
          <p className="font-semibold">No encontramos “{q}”.</p>
          <p className="text-sm text-muted">Nuestra base de datos está creciendo. Podés ayudarnos a agregarlo.</p>
          <Link href={asGtin.ok ? `/aportar?gtin=${asGtin.gtin}` : "/aportar"} className="btn btn-primary">Aportar este producto</Link>
        </div>
      )}

      <ul className="space-y-2">
        {results.map((r) => (
          <li key={r.variant_id}>
            <Link href={`/producto/${r.gtin}`} className="card flex items-center justify-between gap-3 hover:border-leaf">
              <span>
                <span className="block font-semibold">{r.product_name}</span>
                <span className="block text-sm text-muted">
                  {[r.brand_name, r.variant_name, formatQuantity(r)].filter(Boolean).join(" · ")}
                </span>
              </span>
              {r.verification_status !== "verified" && <span className="chip shrink-0 bg-mango-soft text-ink">Sin verificar</span>}
              <span aria-hidden className="text-leaf">›</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
