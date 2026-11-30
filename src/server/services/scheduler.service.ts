/**
 * ==========================================================
 * MODUL       : src/server/services/scheduler.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Pekerjaan terjadwal non-automation: pengingat deadline, notifikasi overdue, bersih-bersih sesi/draft AI.
 * DIPANGGIL   : /api/cron/tick, scripts/worker.ts
 * MEMANGGIL   : db, notification.service, settings.service, auth.service
 * RISIKO      : Notifikasi ganda tiap run -> dedupeKey per task per tanggal deadline per user.
 * CATATAN     : Sengaja TIDAK ada scheduler per menit untuk counter waktu — waktu kerja dihitung dari
 *               timestamp segmen saat dibutuhkan (calculated, bukan stateful).
 * ==========================================================
 */
import { db } from "@/server/db";
import { notify } from "@/server/services/notification.service";
import { getSettings } from "@/server/services/settings.service";
import { purgeExpiredSessions } from "@/server/services/auth.service";

export async function runDeadlineNotifications(now = new Date()) {
  const orgs = await db.organization.findMany({ where: { isActive: true }, select: { id: true } });
  let reminders = 0, overdue = 0;
  for (const { id: orgId } of orgs) {
    const settings = await getSettings(orgId);
    const soon = new Date(now.getTime() + settings.notification.deadlineReminderHours * 3600_000);
    const open = await db.task.findMany({
      where: { organizationId: orgId, deletedAt: null, status: { in: ["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA"] }, dueDate: { not: null, lte: soon } },
      include: { assignees: { where: { isActive: true }, select: { userId: true } } },
      take: 2000,
    });
    for (const t of open) {
      const dueKey = t.dueDate!.toISOString().slice(0, 16);
      const isOver = t.dueDate! < now;
      await db.$transaction(async (tx) => {
        const n = await notify(tx, {
          orgId,
          recipientIds: t.assignees.map((a) => a.userId),
          type: isOver ? "TASK_OVERDUE" : "TASK_DEADLINE_APPROACHING",
          title: isOver ? `${t.code} melewati deadline` : `${t.code} mendekati deadline`,
          body: t.title,
          link: `/tasks/${t.id}`,
          entityType: "task",
          entityId: t.id,
          // Kunci menyertakan deadline: bila deadline diperpanjang, pengingat baru boleh dikirim lagi.
          dedupeKey: `${isOver ? "overdue" : "deadline"}:${t.id}:${dueKey}`,
        });
        if (isOver) overdue += n;
        else reminders += n;
      });
    }
  }
  return { reminders, overdue };
}

export async function runHousekeeping(now = new Date()) {
  const sessions = await purgeExpiredSessions();
  const drafts = await db.aiActionDraft.updateMany({ where: { status: "PENDING", expiresAt: { lt: now } }, data: { status: "EXPIRED" } });
  const buckets = await db.rateLimitBucket.deleteMany({ where: { resetAt: { lt: now } } });
  return { sessions, expiredDrafts: drafts.count, rateBuckets: buckets.count };
}
