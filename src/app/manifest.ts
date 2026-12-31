import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "791 Soluções - Admin",
    short_name: "791 Admin",
    description: "Painel Administrativo 791 Holding",
    start_url: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#3b597b",
    orientation: "any",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
