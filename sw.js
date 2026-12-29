/* Service worker — uygulama kabuğu + pdf.js CDN dosyaları precache edilir,
   fontlar ilk kullanımda cache'lenir; sonrasında her şey çevrimdışı çalışır. */
"use strict";

const CACHE_NAME = "kutuphane-v20";

const PRECACHE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./styles/tokens.css",
  "./styles/base.css",
  "./styles/library.css",
  "./styles/detail.css",
  "./styles/reader.css",
  "./styles/overlays.css",
  "./styles/listen.css",
  "./styles/profiles.css",
  "./styles/admin.css",
  "./scripts/theme.js",
  "./scripts/db.js",
  "./scripts/pdf.js",
  "./scripts/backup.js",
  "./scripts/ui.js",
  "./scripts/reader.js",
  "./scripts/library.js",
  "./scripts/server.js",
  "./scripts/listen.js",
  "./scripts/progress.js",
  "./scripts/voice.js",
  "./scripts/admin.js",
  "./scripts/shelf.js",
  "./scripts/cloud.js",
  "./scripts/avatars.js",
  "./scripts/pin.js",
  "./scripts/profiles.js",
  "./scripts/app.js",
  "./assets/icons/favicon.svg",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/icon-maskable-512.png",
  "./assets/icons/apple-touch-icon.png",
  "./assets/art/bookshelf.svg",
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js",
  "https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..700&display=swap",
];

// runtime'da cache'lenmesine izin verilen dış kaynaklar (font dosyaları vb.)
const RUNTIME_HOSTS = [
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "cdnjs.cloudflare.com",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE.map((url) =>
            cache.add(new Request(url, { cache: "reload" })).catch((err) => {
              console.warn("Precache başarısız:", url, err);
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !RUNTIME_HOSTS.includes(url.hostname)) return;

  if (sameOrigin) {
    // kendi dosyalarımız: network-first — güncellemeler hemen gelsin,
    // çevrimdışıyken cache'e düşülsün
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          caches
            .match(req, { ignoreSearch: req.mode === "navigate" })
            .then((cached) => {
              if (cached) return cached;
              if (req.mode === "navigate") return caches.match("./index.html");
              return Response.error();
            })
        )
    );
    return;
  }

  // CDN dosyaları sürümlü/değişmez: cache-first
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && (res.ok || res.type === "opaque")) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
