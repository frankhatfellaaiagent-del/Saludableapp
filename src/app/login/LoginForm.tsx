"use client";
import { useActionState, useState } from "react";
import { signIn, signUp, type AuthState } from "./actions";

export function LoginForm({ next }: { next: string }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [inState, inAction, inPending] = useActionState<AuthState, FormData>(signIn, {});
  const [upState, upAction, upPending] = useActionState<AuthState, FormData>(signUp, {});
  const state = mode === "in" ? inState : upState;
  const pending = inPending || upPending;

  return (
    <form action={mode === "in" ? inAction : upAction} className="card space-y-4">
      <input type="hidden" name="next" value={next} />
      <div>
        <label className="label" htmlFor="email">Correo electrónico</label>
        <input id="email" name="email" type="email" autoComplete="email" required className="field" />
      </div>
      <div>
        <label className="label" htmlFor="password">Contraseña</label>
        <input id="password" name="password" type="password" required minLength={8}
          autoComplete={mode === "in" ? "current-password" : "new-password"} className="field" />
      </div>
      {state.error && <p role="alert" className="rounded-lg bg-achiote-soft p-3 text-sm text-achiote">{state.error}</p>}
      {state.message && <p role="status" className="rounded-lg bg-leaf-soft p-3 text-sm text-leaf-dark">{state.message}</p>}
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Un momento…" : mode === "in" ? "Ingresar" : "Crear cuenta"}
      </button>
      <button type="button" className="w-full text-sm font-semibold text-leaf" onClick={() => setMode(mode === "in" ? "up" : "in")}>
        {mode === "in" ? "¿No tenés cuenta? Creá una" : "Ya tengo cuenta"}
      </button>
    </form>
  );
}
