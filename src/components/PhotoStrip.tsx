const KIND_ES: Record<string, string> = { front: "Frente", barcode: "Código", ingredients: "Ingredientes", nutrition: "Tabla nutricional", other: "Otra" };

export function PhotoStrip({ photos }: { photos: { kind: string; url: string }[] }) {
  if (photos.length === 0) return <p className="text-sm text-muted">Este envío no tiene fotos.</p>;
  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {photos.map((p) => (
        <a key={p.kind} href={p.url} target="_blank" rel="noopener noreferrer" className="shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.url} alt={`Foto: ${KIND_ES[p.kind] ?? p.kind}`} className="h-40 w-40 rounded-lg border border-line object-cover" />
          <span className="mt-1 block text-center text-xs font-semibold text-muted">{KIND_ES[p.kind] ?? p.kind} · ampliar</span>
        </a>
      ))}
    </div>
  );
}
