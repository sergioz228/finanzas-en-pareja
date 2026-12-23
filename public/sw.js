/**
 * Service Worker — Finanzas en Pareja (Checho y Nati)
 * - Precaché del app shell
 * - Intercepta Web Share Target (POST /share-target) en Android
 * - Network-first para HTML/JS/CSS (actualizaciones rápidas)
 * - Bypass total para /api/*
 */

const SHELL_CACHE = "finanzas-shell-v1";
const SHARE_CACHE = "finanzas-share-v1";

const APP_SHELL = [
  "/",
  "/index.html",
  "/css/styles.css",
  "/js/app.js",
  "/js/api.js",
  "/js/format.js",
  "/js/ui.js",
  "/manifest.webmanifest",
  "/icons/icon-192.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== SHARE_CACHE)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

async function handleShareTarget(request) {
  try {
    const formData = await request.formData();
    const media = formData.get("media");
    const title = String(formData.get("title") || "").trim();
    const text = String(formData.get("text") || "").trim();
    const url = String(formData.get("url") || "").trim();

    const cache = await caches.open(SHARE_CACHE);

    if (media && typeof media === "object" && typeof media.arrayBuffer === "function" && media.size > 0) {
      const buf = await media.arrayBuffer();
      const mime = media.type || "image/jpeg";
      await cache.put(
        "/__shared_file__",
        new Response(buf, {
          headers: {
            "Content-Type": mime,
            "X-Shared-Name": encodeURIComponent(media.name || "comprobante.jpg")
          }
        })
      );
    } else {
      await cache.delete("/__shared_file__");
    }

    const combinedText = [title, text, url].filter(Boolean).join("\n").trim();
    if (combinedText) {
      await cache.put(
        "/__shared_meta__",
        new Response(JSON.stringify({ text: combinedText, ts: Date.now() }), {
          headers: { "Content-Type": "application/json" }
        })
      );
    } else {
      await cache.delete("/__shared_meta__");
    }

    return Response.redirect("/?shared=1", 303);
  } catch {
    return Response.redirect("/?share_fallback=1", 303);
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // 1. Interceptar Android Share Target
  if (url.origin === self.location.origin && url.pathname === "/share-target" && request.method === "POST") {
    event.respondWith(handleShareTarget(request));
    return;
  }

  // 2. Ignorar APIs, peticiones no-GET y orígenes externos
  if (url.origin !== self.location.origin || request.method !== "GET" || url.pathname.startsWith("/api/")) {
    return;
  }

  // 3. No interceptar claves internas del cache de share
  if (url.pathname.startsWith("/__shared_")) {
    return;
  }

  // 4. Network-first con respaldo en caché
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok && response.type === "basic") {
          const clone = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, clone)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === "navigate") {
          return caches.match("/index.html");
        }
        return new Response("Sin conexión", { status: 503 });
      })
  );
});
