import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "FOCUS OS",
    short_name: "Focus OS",
    description: "現在可以開始的一件工作",
    start_url: "/focus",
    scope: "/",
    display: "standalone",
    background_color: "#f5f4ef",
    theme_color: "#245c46",
    icons: [
      {
        src: "/icons/focus-os-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/focus-os-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/focus-os-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
