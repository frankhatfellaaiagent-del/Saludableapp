import type { Metadata } from "next";
import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { setApiClientActive } from "../actions";
import { NewKeyForm } from "./NewKeyForm";

export const metadata: Metadata = { title: "Claves de API" };

export default async function ApiClients() {
  await requireRole(["admin"], "/admin/claves");
  const supabase = await createClient();
  const { data } = await supabase.from("api_clients")
    .select("id, name, key_prefix, is_active, rate_limit_per_minute, created_at, last_used_at").order("created_at", { ascending: false });
  return (
    <div className="space-y-5">
      <Link href="/admin" className="text-sm font-semibold text-leaf">‹ Administración</Link>
      <h1 className="text-2xl font-bold">Claves de ingesta</h1>
      <p className="text-sm text-muted">Cada flujo de investigación usa su propia clave. Solo pueden enviar datos al área de preparación; nunca escriben en el catálogo verificado.</p>
      <NewKeyForm />
      <ul className="space-y-2">
        {data?.map((c) => (
          <li key={c.id} className="card flex items-center justify-between gap-3">
            <span>
              <span className="block font-semibold">{c.name}</span>
              <span className="block text-sm text-muted">
                <code>fi_{c.key_prefix}_…</code> · {c.rate_limit_per_minute}/min · último uso: {c.last_used_at ? new Date(c.last_used_at).toLocaleDateString("es-CR") : "nunca"}
              </span>
            </span>
            <form action={setApiClientActive}>
              <input type="hidden" name="id" value={c.id} />
              <input type="hidden" name="active" value={c.is_active ? "0" : "1"} />
              <button className={`btn min-h-10 ${c.is_active ? "btn-secondary" : "btn-primary"}`}>{c.is_active ? "Revocar" : "Reactivar"}</button>
            </form>
          </li>
        ))}
        {!data?.length && <li className="card text-muted">No hay claves creadas.</li>}
      </ul>
    </div>
  );
}
