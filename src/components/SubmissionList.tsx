import Link from "next/link";
import { STATUS_ES, currentData, type SubmissionRow } from "@/lib/submissions";
import { RetryExtraction } from "./RetryExtraction";

export function SubmissionList({ rows, hrefBase, empty }: { rows: SubmissionRow[]; hrefBase: string; empty: string }) {
  if (rows.length === 0) return <p className="card text-muted">{empty}</p>;
  return (
    <ul className="space-y-2">
      {rows.map((s) => {
        const d = currentData(s);
        const status = STATUS_ES[s.status] ?? STATUS_ES.draft;
        return (
          <li key={s.id} className="card space-y-2">
            <Link href={`${hrefBase}/${s.id}`} className="flex items-start justify-between gap-3">
              <span>
                <span className="block font-semibold">{d.product.name ?? (s.gtin ? `Código ${s.gtin}` : "Producto sin identificar")}</span>
                <span className="block text-sm text-muted">
                  {[d.product.brand, s.gtin, s.retailer?.name,
                    s.price !== null ? `${s.currency === "USD" ? "$" : "₡"}${Number(s.price).toLocaleString("es-CR")}` : null,
                    new Date(s.created_at).toLocaleString("es-CR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Costa_Rica" }),
                  ].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className={`chip shrink-0 ${status.tone}`}>{status.label}</span>
            </Link>
            {s.status === "error" && (
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-achiote">{s.ai_error ?? "No se pudo leer la etiqueta."}</span>
                <RetryExtraction id={s.id} />
              </div>
            )}
            {s.status === "rejected" && s.review_notes && <p className="text-sm text-achiote">Motivo: {s.review_notes}</p>}
          </li>
        );
      })}
    </ul>
  );
}
