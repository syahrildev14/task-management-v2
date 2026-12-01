/**
 * ==========================================================
 * MODUL       : src/server/services/push.service.ts
 * KLASIFIKASI : API
 * TUJUAN      : Worker antrian push FCM (Firebase Admin SDK) dengan retry + registrasi token perangkat.
 * DIPANGGIL   : /api/cron/push, scripts/worker.ts, src/actions/* (kick setelah commit via after())
 * MEMANGGIL   : firebase-admin/messaging, db
 * DATA MASUK  : FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY (server only)
 * RISIKO      : Firebase belum dikonfigurasi -> delivery ditandai SKIPPED; notifikasi DB tetap ada.
 * ==========================================================
 */
import { db } from "@/server/db";
import { sha256 } from "@/server/crypto";
import type { AuthContext } from "@/server/auth/context";
import { validation } from "@/server/errors";
import { getBranding } from "@/server/services/branding.service";

// Backoff retry: 1, 5, 15, 60 menit lalu berhenti (FAILED). 4 percobaan cukup untuk gangguan sementara FCM.
const RETRY_DELAYS_MIN = [1, 5, 15, 60];

export function isFirebaseAdminConfigured() {
  return !!(process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY);
}

type Messaging = { sendEachForMulticast: (m: unknown) => Promise<{ responses: { success: boolean; error?: { code?: string; message?: string } }[] }> };
let messagingPromise: Promise<Messaging> | null = null;

async function getMessaging(): Promise<Messaging> {
  if (!messagingPromise) {
    messagingPromise = (async () => {
      const { initializeApp, getApps, cert } = await import("firebase-admin/app");
      const { getMessaging: gm } = await import("firebase-admin/messaging");
      const app = getApps()[0] ?? initializeApp({
        credential: cert({
          projectId: process.env.FIREBASE_PROJECT_ID,
          clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
          // Private key di .env ditulis dengan "\n" literal -> ubah ke newline asli.
          privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n"),
        }),
      });
      return gm(app) as unknown as Messaging;
    })();
  }
  return messagingPromise;
}

/**
 * Path ikon push = logo sistem organisasi milik user (versi persegi 192 px), atau null bila tanpa logo.
 * GUARD: gagal baca branding tidak boleh menggagalkan pengiriman → null (ikon bawaan).
 * Cache per organisasi selama satu putaran antrian (banyak notifikasi, satu query branding).
 */
async function pushIconPath(userId: string, cache: Map<string, string | null>): Promise<string | null> {
  try {
    const user = await db.user.findUnique({ where: { id: userId }, select: { organizationId: true } });
    if (!user) return null;
    if (!cache.has(user.organizationId)) {
      const { logoUrl } = await getBranding(user.organizationId);
      cache.set(user.organizationId, logoUrl ? `${logoUrl}&size=192` : null);
    }
    return cache.get(user.organizationId) ?? null;
  } catch {
    return null;
  }
}

/**
 * Proses antrian push. Aman dijalankan paralel/berulang: setiap delivery di-"klaim" dengan
 * UPDATE bersyarat (status PENDING -> PROCESSING); hanya satu worker yang berhasil mengklaim.
 * @returns ringkasan {sent, failed, skipped}
 */
export async function processPushQueue(limit = 50) {
  const now = new Date();
  const due = await db.notificationDelivery.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
    select: { id: true },
  });
  const stats = { sent: 0, failed: 0, skipped: 0, retried: 0 };
  // Recovery: PROCESSING lebih dari 10 menit = worker mati di tengah jalan -> kembalikan ke PENDING.
  await db.notificationDelivery.updateMany({
    where: { status: "PROCESSING", nextAttemptAt: { lt: new Date(now.getTime() - 10 * 60000) } },
    data: { status: "PENDING" },
  });

  const iconCache = new Map<string, string | null>();
  for (const { id } of due) {
    const claimed = await db.notificationDelivery.updateMany({ where: { id, status: "PENDING" }, data: { status: "PROCESSING", nextAttemptAt: now } });
    if (!claimed.count) continue;
    const d = await db.notificationDelivery.findUniqueOrThrow({ where: { id }, include: { notification: true } });

    if (!isFirebaseAdminConfigured()) {
      await db.notificationDelivery.update({ where: { id }, data: { status: "SKIPPED", lastError: "Firebase Admin belum dikonfigurasi" } });
      stats.skipped++;
      continue;
    }
    const tokens = await db.fcmToken.findMany({ where: { userId: d.notification.userId } });
    if (!tokens.length) {
      await db.notificationDelivery.update({ where: { id }, data: { status: "SKIPPED", lastError: "User belum mendaftarkan perangkat" } });
      stats.skipped++;
      continue;
    }
    try {
      const messaging = await getMessaging();
      const base = process.env.APP_URL ?? "http://localhost:3000";
      // Tanpa link, klik notifikasi (yang ditampilkan SDK saat website ditutup) tidak membuka apa pun → default /notifications.
      const link = new URL(d.notification.link || "/notifications", base).toString();
      // Ikon = logo sistem organisasi penerima (bila ada); badge (siluet monokrom di Android) tetap ikon bawaan.
      const badge = new URL("/icon-192.png", base).toString();
      const icon = new URL((await pushIconPath(d.notification.userId, iconCache)) ?? "/icon-192.png", base).toString();
      const res = await messaging.sendEachForMulticast({
        tokens: tokens.map((t) => t.token),
        notification: { title: d.notification.title, body: d.notification.body ?? "" },
        data: { notificationId: d.notification.id, link, icon },
        // fcmOptions.link wajib HTTPS (APP_URL production); ikon & badge dipakai notifikasi background.
        webpush: { notification: { icon, badge }, ...(link.startsWith("https://") ? { fcmOptions: { link } } : {}) },
      });
      // Token yang sudah tidak valid dihapus agar tidak dicoba terus.
      const dead = res.responses
        .map((r, i) => (!r.success && /registration-token-not-registered|invalid-registration-token|invalid-argument/.test(r.error?.code ?? "") ? tokens[i].id : null))
        .filter(Boolean) as string[];
      if (dead.length) await db.fcmToken.deleteMany({ where: { id: { in: dead } } });
      if (res.responses.some((r) => r.success)) {
        await db.notificationDelivery.update({ where: { id }, data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 } } });
        stats.sent++;
      } else throw new Error(res.responses.map((r) => r.error?.message).filter(Boolean).join("; ") || "Semua token gagal");
    } catch (e) {
      const attempts = d.attempts + 1;
      const delay = RETRY_DELAYS_MIN[attempts - 1];
      await db.notificationDelivery.update({
        where: { id },
        data: {
          attempts,
          lastError: String((e as Error).message ?? e).slice(0, 2000),
          status: delay ? "PENDING" : "FAILED",
          nextAttemptAt: delay ? new Date(Date.now() + delay * 60000) : new Date(),
        },
      });
      if (delay) stats.retried++;
      else stats.failed++;
    }
  }
  return stats;
}

/** Daftarkan token FCM perangkat milik user yang sedang login. */
export async function registerFcmToken(ctx: AuthContext, token: string, userAgent?: string | null) {
  // Token FCM ~150-300 karakter; batas 512 sesuai kolom DB.
  if (!token || token.length < 20 || token.length > 512) throw validation("Token perangkat tidak valid.");
  const tokenHash = sha256(token);
  await db.fcmToken.upsert({
    where: { tokenHash },
    // Token yang sama berpindah user (login akun lain di browser sama) -> pindahkan kepemilikan.
    create: { userId: ctx.userId, token, tokenHash, userAgent: userAgent?.slice(0, 255) },
    update: { userId: ctx.userId, lastSeenAt: new Date(), userAgent: userAgent?.slice(0, 255) },
  });
}

export async function unregisterFcmToken(ctx: AuthContext, token: string) {
  await db.fcmToken.deleteMany({ where: { userId: ctx.userId, tokenHash: sha256(token) } });
}

/** Jalankan antrian tanpa menunggu (dipanggil setelah respons dikirim). Error ditelan agar tidak memengaruhi UI. */
export function kickPushQueue() {
  if (!isFirebaseAdminConfigured()) return;
  processPushQueue(20).catch((e) => console.error("[push] queue error", e));
}
