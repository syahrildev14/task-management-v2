/**
 * ==========================================================
 * MODUL       : src/app/firebase-messaging-sw.js/route.ts
 * KLASIFIKASI : API
 * TUJUAN      : Service worker FCM di root domain (/firebase-messaging-sw.js), dibangkitkan dari
 *               konfigurasi Firebase WEB publik (NEXT_PUBLIC_*). Secret Admin SDK TIDAK pernah disertakan.
 * ==========================================================
 */
// Versi compat SDK untuk importScripts di service worker (SDK modular tidak bisa di-importScripts).
const FIREBASE_SDK = "10.14.1";

export function GET() {
  const cfg = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
  };
  const configured = !!(cfg.apiKey && cfg.projectId && cfg.messagingSenderId && cfg.appId);
  const body = configured
    ? [
        `importScripts("https://www.gstatic.com/firebasejs/${FIREBASE_SDK}/firebase-app-compat.js");`,
        `importScripts("https://www.gstatic.com/firebasejs/${FIREBASE_SDK}/firebase-messaging-compat.js");`,
        `firebase.initializeApp(${JSON.stringify(cfg)});`,
        `const messaging = firebase.messaging();`,
        `messaging.onBackgroundMessage(function (payload) {`,
        `  const n = payload.notification || {};`,
        `  self.registration.showNotification(n.title || "Notifikasi", { body: n.body || "", data: payload.data || {}, icon: "/favicon.ico" });`,
        `});`,
        `self.addEventListener("notificationclick", function (event) {`,
        `  event.notification.close();`,
        `  const link = (event.notification.data && event.notification.data.link) || "/notifications";`,
        `  event.waitUntil(clients.openWindow(link));`,
        `});`,
      ].join("\n")
    : `// Firebase belum dikonfigurasi (NEXT_PUBLIC_FIREBASE_*). Service worker tidak melakukan apa pun.\nself.addEventListener("install", function () { self.skipWaiting(); });`;
  return new Response(body, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "no-cache",
      "service-worker-allowed": "/",
      "content-security-policy": "default-src 'self'; script-src 'self' https://www.gstatic.com; connect-src 'self' https://*.googleapis.com",
    },
  });
}
