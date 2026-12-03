import type { MetadataRoute } from "next";

/**
 * Manifeste de l'application installable (PWA).
 *
 * C'est lui qui fait qu'« Ajouter à l'écran d'accueil » installe une vraie
 * application plein écran (display: standalone) au lieu d'un simple favori
 * qui rouvre un onglet du navigateur. Les couleurs reprennent la crème du
 * thème : barre d'état et écran de lancement sans flash blanc.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "LudoTool",
    short_name: "LudoTool",
    description: "L'outil de l'équipe de la ludothèque : inventaire, atelier, agenda, bureau…",
    lang: "fr",
    dir: "ltr",
    start_url: "/?source=app",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    orientation: "any",
    background_color: "#f5f0e6",
    theme_color: "#f5f0e6",
    categories: ["productivity", "business"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Appui long sur l'icône (Android, et macOS/Windows une fois installée).
    shortcuts: [
      { name: "Inventaire", url: "/inventaire", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Agenda", url: "/agenda", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Atelier", url: "/atelier", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Bureau", url: "/reunion", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
