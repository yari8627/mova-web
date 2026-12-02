const CACHE = "nami-static-v3-light-icons"; const OFFLINE = "/offline.html";
// Pilot payload and navigation are fixed; never execute or navigate payload URLs.
self.addEventListener("message", event => { if (event.data === "NAMI_PUSH_PILOT_READY") event.ports[0]?.postMessage("NAMI_PUSH_PILOT_READY"); });
self.addEventListener("push", event => {
  event.waitUntil(self.registration.showNotification("NAMI Travel", { body: "Ciao da NAMI! 🎈", icon: "/icons/nami-app-icon-light-192.png", tag: "nami-iphone-pilot" }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const target = new URL("/", self.location.origin).href;
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) { await existing.navigate(target); return existing.focus(); }
    return self.clients.openWindow(target);
  })());
});
self.addEventListener("install", (event) => { event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([OFFLINE, "/icons/nami-app-icon-light-192.png", "/icons/nami-app-icon-light-512.png"]))); self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))); self.clients.claim(); });
self.addEventListener("fetch", (event) => { const request = event.request; if (request.method !== "GET") return; const url = new URL(request.url); if (request.mode === "navigate") { event.respondWith(fetch(request).catch(() => caches.match(OFFLINE))); return; } if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || !["script", "style", "font", "image"].includes(request.destination)) return; event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => { if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone())); return response; }))); });
