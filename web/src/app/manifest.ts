import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Archer 的資產日記",
    short_name: "WealthDiary",
    start_url: "/ledger",
    display: "standalone",
    theme_color: "#0f766e",
    background_color: "#f6f7f9",
    icons: [
      {
        src: "/icon.svg",
        type: "image/svg+xml",
        sizes: "any",
        purpose: "any",
      },
    ],
  };
}
