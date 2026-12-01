"use client";
/**
 * ==========================================================
 * MODUL       : src/lib/firebase-client.ts
 * KLASIFIKASI : API
 * TUJUAN      : Firebase Web SDK (browser): minta izin notifikasi, ambil token FCM, kirim ke server,
 *               tampilkan push saat tab aktif (foreground).
 * DIPANGGIL   : push-registrar.tsx, halaman /notifications
 * DATA MASUK  : NEXT_PUBLIC_FIREBASE_* (konfigurasi web publik — BUKAN secret; Admin SDK key tidak pernah di sini)
 * RISIKO      : Service worker /firebase-messaging-sw.js wajib tersedia di root domain (route handler).
 * ==========================================================
 */
import { registerFcmTokenAction } from "@/actions/management";

const cfg = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};
const VAPID = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;

export function isFirebaseWebConfigured() {
  return !!(cfg.apiKey && cfg.projectId && cfg.messagingSenderId && cfg.appId && VAPID);
}

let foregroundBound = false;

/**
 * @returns "enabled" | "denied" | "unsupported" | "not-configured"
 */
export async function enablePush({ requestPermission = true } = {}): Promise<"enabled" | "denied" | "unsupported" | "not-configured"> {
  if (!isFirebaseWebConfigured()) return "not-configured";
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || typeof Notification === "undefined") return "unsupported";
  const { isSupported, getMessaging, getToken, onMessage } = await import("firebase/messaging");
  if (!(await isSupported())) return "unsupported";
  const perm = requestPermission ? await Notification.requestPermission() : Notification.permission;
  if (perm !== "granted") return "denied";
  const { initializeApp, getApps } = await import("firebase/app");
  const app = getApps()[0] ?? initializeApp(cfg);
  const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js");
  const messaging = getMessaging(app);
  const token = await getToken(messaging, { vapidKey: VAPID, serviceWorkerRegistration: registration });
  if (token) await registerFcmTokenAction(token);
  if (!foregroundBound) {
    foregroundBound = true;
    onMessage(messaging, (payload) => {
      const title = payload.notification?.title ?? payload.data?.title ?? "Notifikasi";
      // Tab aktif: tampilkan notifikasi sistem agar konsisten dengan background push.
      // Lewat service worker, BUKAN `new Notification()` (konstruktor itu melempar error di Chrome Android).
      // Klik ditangani handler "notificationclick" di /firebase-messaging-sw.js (membuka data.link).
      registration
        .showNotification(title, {
          body: payload.notification?.body ?? payload.data?.body ?? "",
          data: payload.data ?? {},
          // Ikon dari server (logo sistem bila ada — push.service mengirimnya di data.icon).
          icon: payload.data?.icon || payload.notification?.icon || "/icon-192.png",
          badge: "/icon-192.png",
        })
        .catch(() => undefined);
    });
  }
  return "enabled";
}
