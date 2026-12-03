const CACHE = "nami-static-v3-light-icons"; const OFFLINE = "/offline.html";
// Pilot payload and navigation are fixed; never execute or navigate payload URLs.
self.addEventListener("message", event => { if (event.data === "NAMI_PUSH_PILOT_READY") event.ports[0]?.postMessage("NAMI_PUSH_PILOT_READY"); });
self.addEventListener("install", (event) => { event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([OFFLINE, "/icons/nami-app-icon-light-192.png", "/icons/nami-app-icon-light-512.png"]))); self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))); self.clients.claim(); });
self.addEventListener("fetch", (event) => { const request = event.request; if (request.method !== "GET") return; const url = new URL(request.url); if (request.mode === "navigate") { event.respondWith(fetch(request).catch(() => caches.match(OFFLINE))); return; } if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || !["script", "style", "font", "image"].includes(request.destination)) return; event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => { if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone())); return response; }))); });

function pushDestination(value) {
  try {
    const url = new URL(typeof value === "string" ? value : "/settings/profile", self.location.origin);
    if (url.origin !== self.location.origin || url.username || url.password || url.href.length > 1024) throw Error();
    if (url.pathname !== "/" && url.pathname !== "/settings/profile" && !/^\/trips\/[A-Za-z0-9_-]+(?:\/overview|\/bookings)?$/.test(url.pathname)) throw Error();
    if ([...url.searchParams.keys()].some(key => key !== "booking")) throw Error();
    return url.href;
  } catch { return new URL("/settings/profile", self.location.origin).href; }
}
self.addEventListener("push", event => {
  let payload;
  try { payload = event.data && event.data.json(); } catch { /* Still display a visible, safe fallback. */ }
  const valid = payload && typeof payload === "object" && typeof payload.body === "string" && payload.body.length > 0 && payload.body.length <= 500;
  event.waitUntil(self.registration.showNotification("NAMI Travel", {
    body: valid ? payload.body : "Hai un aggiornamento in NAMI. Apri l'app per consultarlo.",
    icon: "/icons/nami-app-icon-light-192.png", badge: "/icons/nami-app-icon-light-192.png",
    tag: valid && /^[A-Za-z0-9_-]{1,64}$/.test(payload.tag || "") ? payload.tag : "nami-update",
    data: { url: pushDestination(valid ? payload.url : null) },
  }).catch(() => undefined));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = pushDestination(event.notification.data && event.notification.data.url);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      try { const target = existing.url === url ? existing : await existing.navigate(url); if (target) { await target.focus(); return; } } catch { /* Fall back to a new NAMI window. */ }
    }
    await self.clients.openWindow(url);
  })().catch(() => undefined));
});
self.addEventListener("pushsubscriptionchange", event => {
  // Requires an authenticated page to rebind; never subscribe silently as another account.
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(clients => clients.forEach(client => client.postMessage({ type: "nami-push-subscription-changed" }))).catch(() => undefined));
});
