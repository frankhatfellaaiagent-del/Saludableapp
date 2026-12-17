import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Ingresar" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next = "/" } = await searchParams;
  if (await getSessionUser()) redirect("/perfil");
  return (
    <div className="mx-auto max-w-sm space-y-5">
      <h1 className="text-2xl font-bold">Ingresar</h1>
      <p className="text-muted">Con tu cuenta podés guardar tu historial, tus preferencias y aportar productos que falten.</p>
      <LoginForm next={next} />
    </div>
  );
}
