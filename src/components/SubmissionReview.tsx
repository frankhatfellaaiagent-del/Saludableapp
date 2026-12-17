import Link from "next/link";
import { STATUS_ES, currentData, unreadableFields, isExtractionRunning, type SubmissionRow } from "@/lib/submissions";
import { PhotoStrip } from "./PhotoStrip";
import { ProductDataForm } from "./ProductDataForm";
import { RetryExtraction } from "./RetryExtraction";
import { AutoRefresh } from "./AutoRefresh";
import { submitReview, deleteSubmission } from "@/app/recolectar/actions";

/** Owner's view of one submission: photos, extraction status and the correction form. */
export function SubmissionReview({ s, photos, backTo }: { s: SubmissionRow; photos: { kind: string; url: string }[]; backTo: "/recolectar" | "/aportar" }) {
  const status = STATUS_ES[s.status] ?? STATUS_ES.draft;
  const closed = ["approved", "rejected", "duplicate"].includes(s.status);
  const working = isExtractionRunning(s);
  const stalled = !working && (s.status === "uploaded" || s.status === "extracting");
  const data = currentData(s);
  const save = submitReview.bind(null, s.id, backTo);

  return (
    <div className="space-y-5">
      <AutoRefresh active={working} />
      <Link href={backTo} className="text-sm font-semibold text-leaf">‹ Volver</Link>
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-2xl font-bold">{data.product.name ?? "Revisar producto"}</h1>
        <span className={`chip shrink-0 ${status.tone}`}>{status.label}</span>
      </div>
      <PhotoStrip photos={photos} />

      {working && <p role="status" className="card text-muted">Estamos leyendo la etiqueta. Esta pantalla se actualiza sola.</p>}
      {stalled && (
        <div className="card flex items-center justify-between gap-3 text-sm">
          <span>La etiqueta todavía no se ha leído. Podés intentarlo de nuevo o digitar los datos abajo.</span>
          <RetryExtraction id={s.id} label="Leer con IA" />
        </div>
      )}
      {s.status === "error" && (
        <div className="card flex items-center justify-between gap-3 text-sm">
          <span className="text-achiote">{s.ai_error ?? "No se pudo leer la etiqueta."} Podés reintentar o digitar los datos abajo.</span>
          <RetryExtraction id={s.id} />
        </div>
      )}
      {s.known_limitations && !s.reviewed && <p className="rounded-lg bg-mango-soft p-3 text-sm"><strong>Para revisar:</strong> {s.known_limitations}</p>}
      {s.status === "rejected" && <p className="rounded-lg bg-achiote-soft p-3 text-sm text-achiote">Rechazado: {s.review_notes}</p>}
      {s.status === "approved" && s.gtin && <Link className="btn btn-secondary" href={`/producto/${s.gtin}`}>Ver producto publicado</Link>}

      {!closed && !working && (
        <>
          <p className="text-sm text-muted">
            {s.extracted ? "Estos datos los leyó la IA desde tus fotos. Comparalos con la etiqueta y corregí lo que haga falta." : "Completá los datos tal como aparecen en la etiqueta."}
          </p>
          <ProductDataForm key={s.status + (s.ai_model ?? "")} initial={data} unreadable={unreadableFields(s)}
            submitLabel={s.status === "needs_review" ? "Guardar cambios" : "Confirmar y enviar a verificación"}
            onSubmit={save} />
          {["uploaded", "extracting", "error", "extracted", "draft"].includes(s.status) && (
            <form action={deleteSubmission}>
              <input type="hidden" name="id" value={s.id} />
              <button className="w-full text-sm font-semibold text-achiote underline">Descartar este envío</button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
