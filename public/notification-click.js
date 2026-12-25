// Part of the service worker: vite.config.ts adds this file to it. When the driver taps a notification, the open app comes
// to the front and gets the data of the notification, see openFromNotification in services/pushNotificationService.ts.
// Without an open app, the address in the data opens one.
const openApp = async (data) => {
  const [app] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (!app) return self.clients.openWindow(data.url ?? '/');
  app.postMessage({ type: 'alert-tapped', data });
  return app.focus();
};

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openApp(event.notification.data ?? {}));
});
