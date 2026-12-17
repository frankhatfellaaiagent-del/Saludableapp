"use client";
import { useActionState } from "react";
import { createApiClient, type KeyState } from "../actions";

export function NewKeyForm() {
  const [state, action, pending] = useActionState<KeyState, FormData>(createApiClient, {});
  return (
    <form action={action} className="card space-y-3">
      <label className="label" htmlFor="name">Nueva clave</label>
      <div className="flex gap-2">
        <input id="name" name="name" className="field" placeholder="Ej.: ChatGPT investigación fabricantes" required minLength={3} maxLength={80} />
        <button className="btn btn-primary shrink-0" disabled={pending}>Crear</button>
      </div>
      {state.error && <p role="alert" className="text-sm text-achiote">{state.error}</p>}
      {state.key && (
        <div role="status" className="rounded-lg bg-mango-soft p-3 text-sm">
          <p className="font-semibold">Copiá esta clave ahora. No se volverá a mostrar.</p>
          <code className="mt-1 block break-all rounded bg-card p-2">{state.key}</code>
        </div>
      )}
    </form>
  );
}
