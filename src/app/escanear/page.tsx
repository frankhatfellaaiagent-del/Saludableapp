import type { Metadata } from "next";
import { ScanAndGo } from "./ScanAndGo";

export const metadata: Metadata = { title: "Escanear" };

export default function ScanPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Escanear producto</h1>
      <ScanAndGo />
    </div>
  );
}
