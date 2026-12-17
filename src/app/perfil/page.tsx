import type { Metadata } from "next";
import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { signOut } from "../login/actions";

export const metadata: Metadata = { title: "Perfil" };

const ROLE_ES = { admin: "Administración", collector: "Recolección de datos", researcher: "Investigación", consumer: "Persona usuaria" };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireRole(["admin", "collector", "researcher", "consumer"], "/perfil");
  const denied = "sin-permiso" in (await searchParams);
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Tu perfil</h1>
      {denied && <p role="alert" className="rounded-lg bg-mango-soft p-3 text-sm">Tu cuenta no tiene permiso para esa sección.</p>}
      <div className="card space-y-1">
        <p className="font-semibold">{user.fullName ?? user.email}</p>
        <p className="text-sm text-muted">{user.email}</p>
        <span className="chip bg-leaf-soft text-leaf-dark">{ROLE_ES[user.role]}</span>
      </div>
      <div className="grid gap-3">
        {(user.role === "admin" || user.role === "collector") && (
          <Link href="/recolectar" className="btn btn-secondary">Recolección de productos</Link>
        )}
        {user.role === "admin" && <Link href="/admin" className="btn btn-secondary">Panel de administración</Link>}
        <Link href="/aportar" className="btn btn-secondary">Aportar un producto que falta</Link>
      </div>
      <p className="text-sm text-muted">Historial de escaneos y preferencias de ingredientes: próximamente.</p>
      <form action={signOut}><button className="btn btn-secondary w-full">Cerrar sesión</button></form>
    </div>
  );
}
