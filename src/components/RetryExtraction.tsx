"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export function RetryExtraction({ id, label = "Reintentar" }: { id: string; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex shrink-0 items-center gap-2">
      {error && <span role="alert" className="text-xs text-achiote">{error}</span>}
      <button type="button" disabled={busy} className="font-semibold text-leaf underline disabled:opacity-50"
        onClick={async () => {
          setBusy(true); setError(null);
          const res = await fetch(`/api/submissions/${id}/extract`, { method: "POST" }).catch(() => null);
          if (!res?.ok) {
            const body = await res?.json().catch(() => null);
            setError(body?.error === "extraction_not_configured" ? "La lectura con IA no está configurada." : body?.message ?? "No se pudo leer.");
          }
          setBusy(false);
          router.refresh();
        }}>
        {busy ? "Leyendo…" : label}
      </button>
    </span>
  );
}
