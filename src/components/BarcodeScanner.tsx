"use client";
import { useEffect, useRef, useState } from "react";
import { checkGtin, GTIN_ERROR_ES } from "@/lib/gtin";

type Props = { onDetected: (gtin: string) => void; autoStart?: boolean };

type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
declare global {
  interface Window {
    BarcodeDetector?: new (options: { formats: string[] }) => Detector;
  }
}

/**
 * Camera barcode reader with a typed-code fallback.
 * Uses the browser's BarcodeDetector where available (Android/Chrome) and
 * falls back to ZXing (iOS/Safari). Only codes with a valid GS1 check digit
 * are accepted, which filters out most misreads.
 */
export function BarcodeScanner({ onDetected, autoStart = true }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onDetectedRef = useRef(onDetected);
  const [active, setActive] = useState(autoStart);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);

  useEffect(() => { onDetectedRef.current = onDetected; }, [onDetected]);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let stopZxing: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const accept = (raw: string) => {
      const result = checkGtin(raw);
      if (!result.ok || stopped) return false;
      stopped = true;
      navigator.vibrate?.(60);
      setActive(false);
      onDetectedRef.current(result.gtin);
      return true;
    };

    (async () => {
      const video = videoRef.current;
      if (!video) return;
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("Este navegador no permite usar la cámara. Digitá el código.");
        return;
      }
      try {
        if (window.BarcodeDetector) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false,
          });
          if (stopped) return stream.getTracks().forEach((t) => t.stop());
          video.srcObject = stream;
          await video.play();
          const detector = new window.BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "itf"] });
          const tick = async () => {
            if (stopped) return;
            try {
              const codes = await detector.detect(video);
              if (codes.some((c) => accept(c.rawValue))) return;
            } catch { /* frame not ready */ }
            timer = setTimeout(tick, 150);
          };
          tick();
        } else {
          const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
            import("@zxing/browser"), import("@zxing/library"),
          ]);
          const hints = new Map();
          hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E]);
          const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 });
          const controls = await reader.decodeFromConstraints(
            { video: { facingMode: { ideal: "environment" } }, audio: false }, video,
            (result) => { if (result) accept(result.getText()); },
          );
          stopZxing = () => controls.stop();
          if (stopped) controls.stop();
        }
      } catch (e) {
        const name = e instanceof DOMException ? e.name : "";
        setError(name === "NotAllowedError"
          ? "No hay permiso para usar la cámara. Activalo en el navegador o digitá el código."
          : "No se pudo abrir la cámara. Digitá el código.");
      }
    })();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stopZxing?.();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [active]);

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const result = checkGtin(manual);
    if (!result.ok) return setManualError(GTIN_ERROR_ES[result.reason]);
    setManualError(null);
    setActive(false);
    onDetected(result.gtin);
  };

  return (
    <div className="space-y-3">
      <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-ink">
        <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
        {active && !error && (
          <div aria-hidden className="pointer-events-none absolute inset-x-8 top-1/2 h-24 -translate-y-1/2 rounded-lg border-2 border-mango shadow-[0_0_0_999px_rgba(0,0,0,0.35)]" />
        )}
        {!active && (
          <button type="button" onClick={() => { setError(null); setActive(true); }}
            className="absolute inset-0 flex items-center justify-center text-lg font-semibold text-white">
            Tocar para escanear
          </button>
        )}
        {error && <p role="alert" className="absolute inset-x-0 bottom-0 bg-achiote p-3 text-sm text-white">{error}</p>}
      </div>
      <p className="text-center text-sm text-muted" aria-live="polite">
        {active && !error ? "Apuntá al código de barras del empaque" : ""}
      </p>
      <form onSubmit={submitManual} className="flex gap-2">
        <label htmlFor="manual-gtin" className="sr-only">Código de barras</label>
        <input id="manual-gtin" inputMode="numeric" pattern="[0-9 \-]*" autoComplete="off" className="field"
          placeholder="o digitá el código" value={manual} onChange={(e) => setManual(e.target.value)} />
        <button className="btn btn-secondary shrink-0">Usar</button>
      </form>
      {manualError && <p role="alert" className="text-sm text-achiote">{manualError}</p>}
    </div>
  );
}
