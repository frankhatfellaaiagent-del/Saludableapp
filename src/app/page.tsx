import Link from "next/link";
import { APP_TAGLINE } from "@/lib/brand";
import { isSupabaseConfigured } from "@/lib/env";
import { SetupNotice } from "@/components/SetupNotice";

export default function Home() {
  return (
    <div className="space-y-8">
      {!isSupabaseConfigured() && <SetupNotice />}
      <section className="rounded-xl bg-leaf p-6 text-white">
        <p className="text-sm font-semibold uppercase tracking-wide text-mango">Hecho para Costa Rica</p>
        <h1 className="mt-1 text-3xl font-bold leading-tight">{APP_TAGLINE}</h1>
        <p className="mt-2 text-white/85">
          Escaneá el código de barras y entendé, en palabras sencillas, qué trae el producto: nutrientes, ingredientes y nivel de procesamiento.
        </p>
        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <Link href="/escanear" className="btn bg-mango text-ink">Escanear un producto</Link>
          <Link href="/buscar" className="btn border border-white/40 text-white">Buscar por nombre</Link>
        </div>
      </section>

      <form action="/buscar" className="flex gap-2" role="search">
        <label htmlFor="q" className="sr-only">Buscar producto o marca</label>
        <input id="q" name="q" className="field" placeholder="Producto, marca o código de barras" enterKeyHint="search" />
        <button className="btn btn-primary shrink-0">Buscar</button>
      </form>

      <section className="grid gap-3 sm:grid-cols-3">
        {[
          ["Información con fuente", "Cada dato indica de dónde salió y cuándo se verificó."],
          ["Sin alarmismo", "Explicamos qué significa cada cosa. No todo aditivo ni todo procesado es malo."],
          ["Crece con vos", "Si un producto no está, tomale fotos y lo agregamos."],
        ].map(([title, text]) => (
          <div key={title} className="card">
            <h2 className="font-bold text-leaf">{title}</h2>
            <p className="mt-1 text-sm text-muted">{text}</p>
          </div>
        ))}
      </section>

      <p className="text-xs text-muted">
        Las evaluaciones son informativas y no sustituyen el consejo de profesionales en salud o nutrición.
      </p>
    </div>
  );
}
