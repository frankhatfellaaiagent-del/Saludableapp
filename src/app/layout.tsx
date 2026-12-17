import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Inter } from "next/font/google";
import "./globals.css";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";
import { getSessionUser } from "@/lib/auth";
import { BottomNav } from "@/components/BottomNav";
import Link from "next/link";

const body = Inter({ variable: "--font-body-face", subsets: ["latin"] });
const display = Bricolage_Grotesque({ variable: "--font-display-face", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: `${APP_NAME} — ${APP_TAGLINE}`, template: `%s · ${APP_NAME}` },
  description: "Escaneá un producto y entendé su información nutricional, ingredientes y nivel de procesamiento. Hecho para Costa Rica.",
  applicationName: APP_NAME,
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#0e5a46",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  return (
    <html lang="es-CR" className={`${body.variable} ${display.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <header className="sticky top-0 z-20 border-b border-line bg-paper/90 backdrop-blur">
          <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between px-4">
            <Link href="/" className="flex items-center gap-2 font-display text-xl font-bold text-leaf">
              <Logo />
              {APP_NAME}
            </Link>
            <nav className="flex items-center gap-3 text-sm font-semibold">
              {user && (user.role === "admin" || user.role === "collector") && (
                <Link href="/recolectar" className="text-leaf">Recolectar</Link>
              )}
              {user?.role === "admin" && <Link href="/admin" className="text-leaf">Admin</Link>}
              {!user && <Link href="/login" className="text-leaf">Ingresar</Link>}
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-28 pt-5">{children}</main>
        <BottomNav />
      </body>
    </html>
  );
}

function Logo() {
  // A leaf that doubles as a scan frame.
  return (
    <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#0e5a46" />
      <path d="M9 21c0-7 5-11 14-12-1 9-5 14-12 14" fill="none" stroke="#f2a41c" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M9 23l8-8" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
