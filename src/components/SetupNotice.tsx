export function SetupNotice() {
  return (
    <div role="alert" className="card border-mango bg-mango-soft text-sm">
      <p className="font-semibold">Falta conectar la base de datos</p>
      <p>Configurá <code>NEXT_PUBLIC_SUPABASE_URL</code> y <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> (ver <code>README.md</code>).</p>
    </div>
  );
}
