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

// Konfigurasi dibaca saat request (bukan di-prerender saat build).
export const dynamic = "force-dynamic";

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
        // Pesan ber-payload "notification" (yang dikirim push.service) SUDAH ditampilkan otomatis oleh SDK
        // (ikon & link dari webpush.notification / fcmOptions.link). Menampilkannya lagi di sini = notifikasi ganda,
        // jadi handler ini hanya untuk pesan data-only.
        `messaging.onBackgroundMessage(function (payload) {`,
        `  if (payload.notification) return;`,
        `  const d = payload.data || {};`,
        `  if (!d.title) return;`,
        `  self.registration.showNotification(d.title, { body: d.body || "", data: d, icon: d.icon || "/icon-192.png", badge: "/icon-192.png" });`,
        `});`,
        // Klik notifikasi buatan SDK (data.FCM_MSG) ditangani SDK sendiri -> jangan buka jendela kedua.
        `self.addEventListener("notificationclick", function (event) {`,
        `  const data = event.notification.data || {};`,
        `  if (data.FCM_MSG) return;`,
        `  event.notification.close();`,
        `  const link = data.link || "/notifications";`,
        `  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {`,
        `    for (const c of list) { if (c.url === link && "focus" in c) return c.focus(); }`,
        `    return clients.openWindow(link);`,
        `  }));`,
        `});`,
      ].join("\n")
    : `// Firebase belum dikonfigurasi (NEXT_PUBLIC_FIREBASE_*). Service worker tidak melakukan apa pun.\nself.addEventListener("install", function () { self.skipWaiting(); });`;
  return new Response(body, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "no-cache",
      "service-worker-allowed": "/",
      // Catatan: header dari next.config.ts menimpa header ini; CSP efektifnya adalah `swCsp` di next.config.ts.
      "content-security-policy": "default-src 'self'; script-src 'self' https://www.gstatic.com; connect-src 'self' https://*.googleapis.com",
    },
  });
}
