"use strict";
const OFFLINE_CACHE = "app-offline-v1";
const OFFLINE_URL = "/pwa/offline.html";

self.addEventListener("install", event => {
  event.waitUntil(
    (async () => {
      const response = await fetch(OFFLINE_URL, { cache: "reload", credentials: "omit" });
      if (!response.ok || response.redirected || !response.headers.get("content-type")?.includes("text/html")) {
        throw new Error("Offline page is unavailable");
      }
      const cache = await caches.open(OFFLINE_CACHE);
      await cache.put(OFFLINE_URL, response);
    })()
  );
});
self.addEventListener("activate", event => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("app-offline-") && key !== OFFLINE_CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })()
  );
});
self.addEventListener("fetch", event => {
  const request = event.request;
  // Never cache API, AJAX, account pages, credentials or personalized responses.
  if (request.method !== "GET" || request.mode !== "navigate" || new URL(request.url).origin !== self.location.origin)
    return;
  event.respondWith(
    (async () => {
      try {
        return await fetch(request);
      } catch {
        const cache = await caches.open(OFFLINE_CACHE);
        return (
          (await cache.match(OFFLINE_URL)) ||
          new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } })
        );
      }
    })()
  );
});

self.addEventListener("message", event => {
  if (event.data?.type === "ACTIVATE_PUSH") event.waitUntil(self.skipWaiting());
});
const PUSH_LOCALE_CACHE = "app-push-locale-v1";
const PUSH_LOCALE_URL = "/__push-locale";
self.addEventListener("message", event => {
  if (event.data?.type !== "I18N_PUSH") return;
  const messages = event.data.messages;
  if (typeof messages?.title !== "string" || typeof messages?.body !== "string") return;
  event.waitUntil(
    caches.open(PUSH_LOCALE_CACHE).then(cache =>
      cache.put(
        PUSH_LOCALE_URL,
        new Response(
          JSON.stringify({
            title: messages.title.slice(0, 100),
            body: messages.body.slice(0, 200)
          }),
          { headers: { "Content-Type": "application/json" } }
        )
      )
    )
  );
});
async function pushTranslations() {
  try {
    const response = await fetch("/api/system/translations?scope=push", {
      credentials: "same-origin",
      cache: "no-store"
    });
    if (response.ok) {
      const payload = await response.json();
      const messages = (payload.data || payload).messages;
      return {
        title: messages["frontend.notifications.new_notification"],
        body: messages["frontend.notifications.open_app_to_read"]
      };
    }
  } catch {}
  const cache = await caches.open(PUSH_LOCALE_CACHE);
  const cached = await cache.match(PUSH_LOCALE_URL);
  return cached ? cached.json() : { title: new URL(self.registration.scope).hostname, body: "" };
}
self.addEventListener("push", event => {
  let data = {};
  try {
    data = event.data?.json() || {};
  } catch {}
  event.waitUntil(
    (async () => {
      const fallback = typeof data.title === "string" && typeof data.body === "string" ? {} : await pushTranslations();
      return self.registration.showNotification(
        typeof data.title === "string" ? data.title.slice(0, 160) : fallback.title,
        {
          body: typeof data.body === "string" ? data.body.slice(0, 2000) : fallback.body,
          icon: "/pwa/icon-192.png",
          tag: "app-inbox",
          data: { url: "/profile?notifications=1" }
        }
      );
    })()
  );
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  // Fixed same-origin destination: push payloads cannot navigate to arbitrary sites.
  event.waitUntil(self.clients.openWindow(new URL("/profile?notifications=1", self.location.origin).href));
});
