"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BarcodeScanner } from "./BarcodeScanner";
import { createClient } from "@/lib/supabase/client";
import { compressImage } from "@/lib/image";
import { DEFAULT_CURRENCY } from "@/lib/brand";
import { emptyProductData } from "@/lib/schemas/product-data";

type PhotoKind = "front" | "barcode" | "ingredients" | "nutrition";
type Retailer = { id: string; name: string };
type Existing = { product_name: string; brand_name: string | null } | null;

const PHOTOS: { kind: PhotoKind; label: string; hint: string; required: boolean }[] = [
  { kind: "front", label: "Frente", hint: "Nombre y marca visibles", required: true },
  { kind: "ingredients", label: "Ingredientes", hint: "Lista completa, sin reflejos", required: true },
  { kind: "nutrition", label: "Tabla nutricional", hint: "Toda la tabla, de frente", required: true },
  { kind: "barcode", label: "Código de barras", hint: "Con los números legibles", required: false },
];

/**
 * One-screen capture flow: barcode → photos → store & price → send.
 * `channel` is "collector" for staff field work and "consumer" for
 * community submissions (which skip store and price).
 */
export function CollectWizard({ channel, retailers, initialGtin, doneHref }: {
  channel: "collector" | "consumer"; retailers: Retailer[]; initialGtin: string | null; doneHref: string;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [gtin, setGtin] = useState<string | null>(initialGtin);
  const [lookup, setLookup] = useState<{ gtin: string; data: Existing } | null>(null);
  const existing = lookup && lookup.gtin === gtin ? lookup.data : null;
  const [photos, setPhotos] = useState<Partial<Record<PhotoKind, { file: File; url: string }>>>({});
  const [retailerId, setRetailerId] = useState("");
  const [storeLocation, setStoreLocation] = useState("");
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState(DEFAULT_CURRENCY);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Remember the store between products: Fabian collects many per visit.
  useEffect(() => {
    if (channel !== "collector") return;
    // Read after mount (not in the initial state) so server and client markup match.
    /* eslint-disable react-hooks/set-state-in-effect */
    setRetailerId(localStorage.getItem("collect.retailer") ?? "");
    setStoreLocation(localStorage.getItem("collect.location") ?? "");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [channel]);

  useEffect(() => {
    if (!gtin) return;
    let cancelled = false;
    supabase.from("variant_summary").select("product_name, brand_name").eq("gtin", gtin).maybeSingle()
      .then(({ data }) => { if (!cancelled) setLookup({ gtin, data }); });
    return () => { cancelled = true; };
  }, [gtin, supabase]);

  const setPhoto = (kind: PhotoKind, file: File | undefined) => {
    if (!file) return;
    setPhotos((p) => {
      if (p[kind]) URL.revokeObjectURL(p[kind]!.url);
      return { ...p, [kind]: { file, url: URL.createObjectURL(file) } };
    });
  };

  const missing = PHOTOS.filter((p) => p.required && !photos[p.kind]).map((p) => p.label);
  const priceNumber = price.trim() === "" ? null : Number(price.replace(",", "."));
  const priceInvalid = priceNumber !== null && (!Number.isFinite(priceNumber) || priceNumber < 0);
  const priceOnly = channel === "collector" && !!existing && Object.keys(photos).length === 0 && priceNumber !== null;
  const canSend = !busy && !priceInvalid && (priceOnly || (missing.length === 0 && (gtin || photos.barcode)));

  async function send() {
    setError(null);
    try {
      setBusy("Guardando…");
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Tu sesión venció. Ingresá de nuevo.");

      const { data: submission, error: insertError } = await supabase.from("submissions").insert({
        channel, status: "uploaded", gtin, submitted_by: user.id,
        retailer_id: retailerId || null, store_location: storeLocation.trim() || null,
        price: priceNumber, currency: priceNumber !== null ? currency : null,
      }).select("id").single();
      if (insertError) throw new Error("No se pudo guardar el envío.");

      const entries = Object.entries(photos) as [PhotoKind, { file: File }][];
      let done = 0;
      await Promise.all(entries.map(async ([kind, { file }]) => {
        const blob = await compressImage(file);
        const path = `${user.id}/${submission.id}/${kind}.jpg`;
        const { error: uploadError } = await supabase.storage.from("product-photos").upload(path, blob, { contentType: "image/jpeg", upsert: true });
        if (uploadError) throw new Error(`No se pudo subir la foto: ${PHOTOS.find((p) => p.kind === kind)?.label}.`);
        const { error: rowError } = await supabase.from("product_photos").insert({ submission_id: submission.id, kind, storage_path: path, uploaded_by: user.id });
        if (rowError) throw new Error("No se pudo registrar la foto.");
        setBusy(`Subiendo fotos ${++done}/${entries.length}…`);
      }));

      if (channel === "collector") {
        localStorage.setItem("collect.retailer", retailerId);
        localStorage.setItem("collect.location", storeLocation);
      }

      if (priceOnly) {
        await supabase.from("submissions").update({ reviewed: emptyProductData(gtin), status: "needs_review" }).eq("id", submission.id);
      } else {
        // Extraction continues in the background; the list shows its progress.
        fetch(`/api/submissions/${submission.id}/extract`, { method: "POST", keepalive: true }).catch(() => {});
      }
      router.push(`${doneHref}?enviado=${submission.id}`);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ocurrió un error. Intentá de nuevo.");
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="text-lg font-bold">1. Código de barras</h2>
        {gtin ? (
          <div className="card flex items-center justify-between gap-3">
            <div>
              <p className="font-mono text-lg">{gtin}</p>
              {existing
                ? <p className="text-sm text-leaf-dark">Ya está en la base: <strong>{existing.product_name}</strong>{existing.brand_name ? ` (${existing.brand_name})` : ""}. {channel === "collector" ? "Podés registrar solo el precio, o tomar fotos si la etiqueta cambió." : "Si la etiqueta cambió, mandanos fotos nuevas."}</p>
                : <p className="text-sm text-muted">Producto nuevo para la base de datos.</p>}
            </div>
            <button type="button" className="btn btn-secondary shrink-0" onClick={() => setGtin(null)}>Cambiar</button>
          </div>
        ) : (
          <>
            <BarcodeScanner onDetected={setGtin} />
            <p className="text-sm text-muted">Si no se puede escanear, tomá la foto del código más abajo y lo leemos de ahí.</p>
          </>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">2. Fotos</h2>
        <div className="grid grid-cols-2 gap-3">
          {PHOTOS.map((p) => (
            <label key={p.kind} className={`relative flex aspect-square cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed text-center ${photos[p.kind] ? "border-leaf" : "border-line bg-card"}`}>
              {photos[p.kind] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photos[p.kind]!.url} alt={`Foto: ${p.label}`} className="absolute inset-0 h-full w-full object-cover" />
              ) : (
                <span className="px-2">
                  <span aria-hidden className="block text-3xl text-leaf">＋</span>
                  <span className="block font-semibold">{p.label}{!p.required && " (opcional)"}</span>
                  <span className="block text-xs text-muted">{p.hint}</span>
                </span>
              )}
              {photos[p.kind] && <span className="absolute inset-x-0 bottom-0 bg-leaf/90 py-1 text-xs font-semibold text-white">✓ {p.label} · tocar para repetir</span>}
              <input type="file" accept="image/*" capture="environment" className="sr-only"
                onChange={(e) => { setPhoto(p.kind, e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          ))}
        </div>
      </section>

      {channel === "collector" && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">3. Tienda y precio</h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="retailer">Supermercado</label>
              <select id="retailer" className="field" value={retailerId} onChange={(e) => setRetailerId(e.target.value)}>
                <option value="">Sin indicar</option>
                {retailers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="location">Sucursal</label>
              <input id="location" className="field" placeholder="Ej.: Escazú" value={storeLocation} onChange={(e) => setStoreLocation(e.target.value)} maxLength={120} />
            </div>
            <div>
              <label className="label" htmlFor="price">Precio</label>
              <input id="price" className="field" inputMode="decimal" placeholder="0" value={price} onChange={(e) => setPrice(e.target.value)} aria-invalid={priceInvalid} />
            </div>
            <div>
              <label className="label" htmlFor="currency">Moneda</label>
              <select id="currency" className="field" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                <option value="CRC">₡ Colones</option>
                <option value="USD">$ Dólares</option>
              </select>
            </div>
          </div>
          <p className="text-xs text-muted">La fecha y hora de recolección se guardan automáticamente.</p>
        </section>
      )}

      {error && <p role="alert" className="rounded-lg bg-achiote-soft p-3 text-sm text-achiote">{error}</p>}
      <div className="sticky bottom-20 space-y-2">
        {!canSend && !busy && !priceOnly && (missing.length > 0 || !(gtin || photos.barcode)) && (
          <p className="text-center text-sm text-muted">
            Falta: {[...missing, ...(!gtin && !photos.barcode ? ["código (escaneado o foto)"] : [])].join(", ")}
          </p>
        )}
        <button type="button" className="btn btn-primary w-full shadow-lg" disabled={!canSend} onClick={send}>
          {busy ?? (priceOnly ? "Registrar precio" : "Enviar producto")}
        </button>
      </div>
    </div>
  );
}
