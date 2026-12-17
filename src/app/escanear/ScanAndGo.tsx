"use client";
import { useRouter } from "next/navigation";
import { BarcodeScanner } from "@/components/BarcodeScanner";

export function ScanAndGo() {
  const router = useRouter();
  return <BarcodeScanner onDetected={(gtin) => router.push(`/producto/${gtin}`)} />;
}
