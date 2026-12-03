/*
 * Service worker de LudoTool.
 *
 * Volontairement minimal : l'application vit de données en direct (agenda,
 * messagerie, inventaire), on ne sert donc JAMAIS une page ou une réponse
 * d'API en cache à la place du réseau. Il ne fait que trois choses :
 *  1. rendre l'application installable (Chrome/Android exigent un SW) ;
 *  2. garder les fichiers /_next/static (immuables, versionnés) pour
 *     accélérer les ouvertures suivantes ;
 *  3. afficher une page « hors ligne » propre plutôt que l'erreur du
 *     navigateur quand le réseau manque à l'ouverture de l'app.
 */
const VERSION = "ludotool-v1";
const CACHE_STATIQUE = `${VERSION}-statique`;
const PAGE_HORS_LIGNE = "/hors-ligne.html";
const PRECACHE = [PAGE_HORS_LIGNE, "/icons/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_STATIQUE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((cles) => Promise.all(cles.filter((c) => !c.startsWith(VERSION)).map((c) => caches.delete(c))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Navigation : toujours le réseau ; la page hors ligne seulement en secours.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() => caches.match(PAGE_HORS_LIGNE).then((r) => r || Response.error()))
    );
    return;
  }

  // Fichiers de build versionnés : cache d'abord, ils ne changent jamais.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(CACHE_STATIQUE).then(async (cache) => {
        const enCache = await cache.match(req);
        if (enCache) return enCache;
        const rep = await fetch(req);
        if (rep.ok) cache.put(req, rep.clone());
        return rep;
      })
    );
  }
  // Tout le reste (API, images, WebSocket…) passe directement au réseau.
});
