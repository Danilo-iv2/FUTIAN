// FUTIAN Service Worker — Native OS / Phone Notification Bar Support

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const updateId = data.updateId || null;
  const targetUrl =
    data.url ||
    (updateId ? `/?tab=update&updateId=${encodeURIComponent(updateId)}` : "/?tab=update");

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          client.focus();
          client.postMessage({ type: "FUTIAN_OPEN_UPDATES", updateId });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
