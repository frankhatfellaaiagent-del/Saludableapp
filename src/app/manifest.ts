import type { MetadataRoute } from "next";
import { APP_NAME } from "@/lib/brand";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    description: "Información clara sobre los alimentos que comprás en Costa Rica.",
    lang: "es-CR",
    start_url: "/",
    display: "standalone",
    background_color: "#faf6ee",
    theme_color: "#0e5a46",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icon-maskable.svg", sizes: "any", type: "image/svg+xml", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Escanear", url: "/escanear" },
      { name: "Recolectar producto", url: "/recolectar/nuevo" },
    ],
  };
}
