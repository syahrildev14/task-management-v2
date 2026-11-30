/**
 * ==========================================================
 * MODUL       : src/server/services/notification.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Notifikasi in-app (MySQL = sumber utama) + antrian push FCM (notification_deliveries).
 * DIPANGGIL   : seluruh service yang memicu notifikasi (task, approval, automation, AI), halaman /notifications
 * MEMANGGIL   : db, push.service (via worker/after)
 * RISIKO      : Notifikasi dibuat di dalam transaksi pemanggil -> bila FCM gagal, data tetap aman
 *               (push diproses terpisah dan di-retry). Dedupe key mencegah notifikasi ganda.
 * ==========================================================
 */
import { db, type DbOrTx } from "@/server/db";
import type { AuthContext } from "@/server/auth/context";
import { notFound } from "@/server/errors";

export const NOTIFICATION_TYPES = {
  TASK_ASSIGNED: "Task ditugaskan",
  TASK_UNASSIGNED: "Task dilepas dari Anda",
  TASK_STATUS_CHANGED: "Status task berubah",
  TASK_DEADLINE_APPROACHING: "Deadline mendekat",
  TASK_OVERDUE: "Task overdue",
  TASK_SUBMITTED: "Task menunggu review",
  TASK_APPROVED: "Task disetujui",
  TASK_REJECTED: "Task ditolak",
  EXTENSION_REQUESTED: "Permintaan perpanjangan deadline",
  EXTENSION_DECIDED: "Keputusan perpanjangan deadline",
  TASK_PROPOSAL: "Pengajuan task",
  WORKLOAD_ADJUSTMENT: "Penyesuaian beban kerja",
  AI_RESULT: "Hasil aksi AI Assistant",
  COMMENT_MENTION: "Disebut dalam komentar",
  AUTOMATION_FAILURE: "Masalah automation",
} as const;
export type NotificationType = keyof typeof NOTIFICATION_TYPES;

export type NotifyInput = {
  orgId: string;
  recipientIds: string[];
  /** Pelaku aksi. ATURAN: pelaku tidak menerima notifikasi atas aksinya sendiri. */
  actorId?: string | null;
  type: NotificationType;
  title: string;
  body?: string;
  link?: string;
  entityType?: string;
  entityId?: string;
  /** Bila diisi, notifikasi kedua dengan kunci sama (per penerima) diabaikan. */
  dedupeKey?: string;
};

/**
 * Buat notifikasi DB (+ antrian push bila preferensi push aktif).
 * SIDE EFFECT: insert notifications & notification_deliveries memakai `client` (tx pemanggil).
 * @returns jumlah notifikasi yang benar-benar dibuat.
 */
export async function notify(client: DbOrTx, n: NotifyInput): Promise<number> {
  const recipients = [...new Set(n.recipientIds)].filter((id) => id && id !== n.actorId);
  if (!recipients.length) return 0;
  const prefs = await client.notificationPreference.findMany({ where: { userId: { in: recipients }, type: n.type } });
  const pref = new Map(prefs.map((p) => [p.userId, p]));
  // Hanya user aktif organisasi yang sama (mencegah notifikasi lintas organisasi akibat id salah).
  const valid = await client.user.findMany({
    where: { id: { in: recipients }, organizationId: n.orgId, isActive: true, deletedAt: null },
    select: { id: true },
  });
  let created = 0;
  for (const { id: userId } of valid) {
    const p = pref.get(userId);
    if (p && !p.inApp && !p.push) continue;
    const dedupeKey = n.dedupeKey ? `${n.dedupeKey}:${userId}`.slice(0, 191) : null;
    if (dedupeKey && (await client.notification.findUnique({ where: { dedupeKey }, select: { id: true } }))) continue;
    await client.notification.create({
      data: {
        organizationId: n.orgId,
        userId,
        type: n.type,
        title: n.title.slice(0, 200),
        body: n.body,
        link: n.link,
        entityType: n.entityType,
        entityId: n.entityId,
        dedupeKey,
        // Preferensi in-app dimatikan tapi push aktif: tetap disimpan (riwayat) namun ditandai terbaca.
        readAt: p && !p.inApp ? new Date() : null,
        deliveries: p && !p.push ? undefined : { create: {} },
      },
    });
    created++;
  }
  return created;
}

export async function listNotifications(ctx: AuthContext, opts: { unreadOnly?: boolean; take?: number; cursor?: string } = {}) {
  const take = Math.min(opts.take ?? 30, 100);
  const items = await db.notification.findMany({
    where: { userId: ctx.userId, organizationId: ctx.orgId, ...(opts.unreadOnly ? { readAt: null } : {}) },
    orderBy: { createdAt: "desc" },
    take: take + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  return { items: items.slice(0, take), nextCursor: items.length > take ? items[take - 1].id : null };
}

export async function unreadCount(ctx: AuthContext) {
  return db.notification.count({ where: { userId: ctx.userId, readAt: null } });
}

export async function markRead(ctx: AuthContext, id: string) {
  // GUARD IDOR: where menyertakan userId — user tidak bisa menandai notifikasi orang lain.
  const r = await db.notification.updateMany({ where: { id, userId: ctx.userId, readAt: null }, data: { readAt: new Date() } });
  if (!r.count) {
    const exists = await db.notification.findFirst({ where: { id, userId: ctx.userId } });
    if (!exists) throw notFound();
  }
}

export async function markAllRead(ctx: AuthContext) {
  const r = await db.notification.updateMany({ where: { userId: ctx.userId, readAt: null }, data: { readAt: new Date() } });
  return r.count;
}

export async function getPreferences(ctx: AuthContext) {
  const rows = await db.notificationPreference.findMany({ where: { userId: ctx.userId } });
  const map = new Map(rows.map((r) => [r.type, r]));
  return (Object.keys(NOTIFICATION_TYPES) as NotificationType[]).map((type) => ({
    type,
    label: NOTIFICATION_TYPES[type],
    inApp: map.get(type)?.inApp ?? true,
    push: map.get(type)?.push ?? true,
  }));
}

export async function updatePreferences(ctx: AuthContext, prefs: { type: string; inApp: boolean; push: boolean }[]) {
  const valid = prefs.filter((p) => p.type in NOTIFICATION_TYPES);
  await db.$transaction(
    valid.map((p) =>
      db.notificationPreference.upsert({
        where: { userId_type: { userId: ctx.userId, type: p.type } },
        create: { userId: ctx.userId, type: p.type, inApp: p.inApp, push: p.push },
        update: { inApp: p.inApp, push: p.push },
      }),
    ),
  );
}
