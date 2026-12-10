const CACHE_NAME = "debt-management-shell-v1";
self.addEventListener("install", event => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
// لا نخزّن بيانات Firebase أو طلبات تسجيل الدخول.
