import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetTestDb, standardOrg, createUser } from "../support/fixtures";
import { login, validateSession } from "@/server/services/auth.service";
import { setUserActive } from "@/server/services/user.service";
import { createTask, getTaskDetail, listTasks } from "@/server/services/task.service";
import { teamWorkload, recommendAssignees, myWorkload } from "@/server/services/workload.service";
import { adminDashboard } from "@/server/services/dashboard.service";
import { deleteTemplates, listTemplates, pageTemplates, saveTemplate, runTemplate, setTemplatesActive } from "@/server/services/automation.service";
import { createHoliday, addScheduleVersion, getOrgCalculator } from "@/server/services/schedule.service";
import { getAppearance, updateAppearance } from "@/server/services/settings.service";
import { notify } from "@/server/services/notification.service";
import { processPushQueue } from "@/server/services/push.service";
import { decideExtension, requestExtension } from "@/server/services/request.service";
import { localDateKey, localTimeToUtc } from "@/server/domain/business-hours";
import { parseDashboardFilter } from "@/lib/dashboard-filter";
import sharp from "sharp";
import { getBranding, getPublicOrgId, processLogo, readLogo, resetLogo, updateAppName, uploadLogo } from "@/server/services/branding.service";

let o: Awaited<ReturnType<typeof standardOrg>>;
let other: Awaited<ReturnType<typeof standardOrg>>;

beforeAll(async () => {
  await resetTestDb();
  o = await standardOrg("plat");
  other = await standardOrg("plat2");
});

describe("Authentication", () => {
  it("login valid menghasilkan sesi; token tidak disimpan mentah", async () => {
    const r = await login(o.m1.email, "Password123", { ip: "10.0.0.1" });
    const ctx = await validateSession(r.token);
    expect(ctx?.userId).toBe(o.m1.id);
    expect(await db.session.count({ where: { id: r.token } })).toBe(0);
  });
  it("login tidak valid ditolak dengan pesan seragam", async () => {
    await expect(login(o.m1.email, "salah")).rejects.toThrow("Email atau password salah.");
    await expect(login("tidakada@x.com", "salah")).rejects.toThrow("Email atau password salah.");
  });
  it("user nonaktif tidak dapat login dan sesi lamanya mati", async () => {
    const u = await createUser(o.org.id, o.roles.member, "Will Deactivate");
    const r = await login(u.email, "Password123");
    await setUserActive(o.ctx.admin, u.id, false);
    expect(await validateSession(r.token)).toBeNull();
    await expect(login(u.email, "Password123")).rejects.toThrow(/dinonaktifkan/);
  });
  it("token palsu/kosong tidak menghasilkan sesi", async () => {
    expect(await validateSession("x".repeat(43))).toBeNull();
    expect(await validateSession(null)).toBeNull();
  });
});

describe("Authorization & organization scope", () => {
  it("member tidak dapat memakai fungsi admin", async () => {
    await expect(createTask(o.ctx.m1, { title: "Tidak boleh" })).rejects.toThrow(/izin/);
    await expect(teamWorkload(o.ctx.m1)).rejects.toThrow(/izin/);
    await expect(adminDashboard(o.ctx.m1)).rejects.toThrow(/izin/);
    await expect(setUserActive(o.ctx.m1, o.m2.id, false)).rejects.toThrow(/izin/);
  });
  it("user tidak dapat membaca data organisasi lain (IDOR)", async () => {
    const t = await createTask(o.ctx.admin, { title: "Rahasia org A", assigneeIds: [o.m1.id] });
    await expect(getTaskDetail(other.ctx.admin, t.id)).rejects.toThrow(/tidak ditemukan/);
    const list = await listTasks(other.ctx.admin, {});
    expect(list.items.find((x) => x.id === t.id)).toBeUndefined();
    await expect(createTask(o.ctx.admin, { title: "Assign lintas org", assigneeIds: [other.m1.id] })).rejects.toThrow();
  });
  it("member hanya melihat task miliknya", async () => {
    const mine = await createTask(o.ctx.admin, { title: "Punya m1", assigneeIds: [o.m1.id] });
    const notMine = await createTask(o.ctx.admin, { title: "Punya m2", assigneeIds: [o.m2.id] });
    const ids = (await listTasks(o.ctx.m1, { pageSize: 200 })).items.map((t) => t.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(notMine.id);
    await expect(getTaskDetail(o.ctx.m1, notMine.id)).rejects.toThrow();
  });
});

describe("Workload", () => {
  it("kapasitas harian & beban berbasis estimasi menit; rekomendasi menghindari member overload", async () => {
    const due = new Date(Date.now() + 2 * 86400000);
    await createTask(o.ctx.admin, { title: "Beban besar", estimatedMinutes: 5000, dueDate: due, assigneeIds: [o.m2.id] });
    const w = await teamWorkload(o.ctx.admin, { horizonDays: 5 });
    const m2 = w.rows.find((r) => r.userId === o.m2.id)!;
    expect(m2.workload.backlogMinutes).toBeGreaterThanOrEqual(5000);
    expect(m2.workload.utilization).toBeGreaterThan(1);
    expect(m2.warnings.some((x) => x.code === "OVERLOAD")).toBe(true);
    const rec = await recommendAssignees(o.ctx.admin, { estimatedMinutes: 120, dueDate: due });
    const rankM2 = rec.findIndex((r) => r.userId === o.m2.id);
    const rankM1 = rec.findIndex((r) => r.userId === o.m1.id);
    expect(rankM1).toBeLessThan(rankM2);
    expect(rec[0].reasons.length).toBeGreaterThan(0);
    const mine = await myWorkload(o.ctx.m2);
    expect(mine.userId).toBe(o.m2.id);
  });
});

describe("Automation", () => {
  it("task berulang dibuat, tidak ganda saat dijalankan ulang, catch-up aman, holiday shift", async () => {
    await createHoliday(o.ctx.admin, { date: "2031-03-12", name: "Libur uji", type: "COMPANY" }); // Rabu
    const id = await saveTemplate(o.ctx.admin, null, {
      name: "Laporan harian", title: "Laporan harian", strategy: "TIME_BASED", frequency: "DAILY", startDate: "2031-03-10",
      estimatedMinutes: 30, maxActiveTasks: 10, holidayPolicy: "SHIFT_NEXT_WORKDAY", assigneeIds: [o.m1.id], checklist: ["Isi laporan"],
    });
    const now = localTimeToUtc("2031-03-13", "09:00", "Asia/Jakarta"); // Kamis
    const s1 = await runTemplate(id, now);
    // Periode 10, 11, 12 (libur -> geser ke 13), 13 => 4 task
    expect(s1.created).toBe(4);
    const s2 = await runTemplate(id, now);
    expect(s2.created).toBe(0);
    const tasks = await db.task.findMany({ where: { templateId: id }, include: { checklist: true, assignees: true } });
    expect(tasks).toHaveLength(4);
    expect(new Set(tasks.map((t) => t.periodKey)).size).toBe(4);
    expect(tasks.every((t) => t.checklist.length === 1 && t.assignees[0].userId === o.m1.id)).toBe(true);
    // Paralel: dua scheduler bersamaan tidak membuat duplikat
    const later = localTimeToUtc("2031-03-14", "09:00", "Asia/Jakarta");
    await Promise.allSettled([runTemplate(id, later), runTemplate(id, later)]);
    expect(await db.task.count({ where: { templateId: id } })).toBe(5);
    expect(await db.automationRunLog.count({ where: { templateId: id, status: "CREATED" } })).toBe(5);
  });

  it("batas task aktif menunda pembuatan (DEFERRED) dan memberi tahu admin", async () => {
    const id = await saveTemplate(o.ctx.admin, null, { name: "Mingguan", title: "Mingguan", strategy: "TIME_BASED", frequency: "DAILY", startDate: "2031-04-01", maxActiveTasks: 1 });
    const s = await runTemplate(id, localTimeToUtc("2031-04-03", "09:00", "Asia/Jakarta"));
    expect(s.created).toBe(1);
    expect(s.deferred).toBeGreaterThan(0);
    expect(await db.notification.count({ where: { type: "AUTOMATION_FAILURE", entityId: id } })).toBeGreaterThan(0);
  });
});

describe("Notification", () => {
  it("notifikasi DB dibuat, tidak ganda dengan dedupeKey, tidak untuk diri sendiri", async () => {
    const n1 = await notify(db, { orgId: o.org.id, recipientIds: [o.m1.id, o.admin.id], actorId: o.admin.id, type: "TASK_OVERDUE", title: "x", dedupeKey: "test:dedupe" });
    const n2 = await notify(db, { orgId: o.org.id, recipientIds: [o.m1.id], type: "TASK_OVERDUE", title: "x", dedupeKey: "test:dedupe" });
    expect(n1).toBe(1);
    expect(n2).toBe(0);
  });
  it("FCM belum dikonfigurasi/gagal tidak membatalkan task; delivery ditandai SKIPPED", async () => {
    const t = await createTask(o.ctx.admin, { title: "Notif test", assigneeIds: [o.m1.id] });
    expect(await db.notification.count({ where: { entityId: t.id, userId: o.m1.id } })).toBe(1);
    await processPushQueue(500);
    const d = await db.notificationDelivery.findFirstOrThrow({ where: { notification: { entityId: t.id } } });
    expect(["SKIPPED", "SENT"]).toContain(d.status);
    expect(await db.task.findUnique({ where: { id: t.id } })).not.toBeNull();
  });
});

describe("Deadline extension", () => {
  it("disetujui sekali: deadline diperbarui, original due date tetap", async () => {
    const due = new Date(Date.now() + 86400000);
    const t = await createTask(o.ctx.admin, { title: "Perlu perpanjangan", dueDate: due, assigneeIds: [o.m1.id], estimatedMinutes: 60 });
    const e = await requestExtension(o.ctx.m1, { taskId: t.id, requestedDueDate: new Date(due.getTime() + 2 * 86400000), reason: "Data vendor terlambat", additionalMinutes: 30 });
    await decideExtension(o.ctx.sup, e.id, { approve: true, note: "ok" });
    const after = await db.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(after.dueDate!.getTime()).toBe(due.getTime() + 2 * 86400000);
    expect(after.originalDueDate!.getTime()).toBe(due.getTime());
    expect(after.estimatedMinutes).toBe(90);
    await expect(decideExtension(o.ctx.admin, e.id, { approve: false, note: "x" })).rejects.toThrow(/sudah diputuskan/);
  });
});

describe("Jadwal kerja: menambah hari Sabtu (regresi)", () => {
  it("versi baru dengan Sabtu tersimpan; Sabtu sebelum tanggal berlaku tetap libur", async () => {
    const s = await standardOrg("sched");
    const sch = await db.workSchedule.findFirstOrThrow({ where: { organizationId: s.org.id, isDefault: true } });
    // Payload persis seperti fromRows() di schedule/client.tsx: Sen–Jum dengan istirahat, Sabtu tanpa istirahat.
    const week = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: "08:00", end: "17:00", breaks: [{ start: "12:00", end: "13:00" }] }));
    await addScheduleVersion(s.ctx.admin, { scheduleId: sch.id, effectiveFrom: "2026-12-01", days: [...week, { weekday: 6, start: "08:00", end: "12:00", breaks: [] }] });
    const calc = await getOrgCalculator(s.org.id);
    expect(calc.capacityMinutes("2026-12-05")).toBe(240); // Sabtu setelah berlaku: 08–12
    expect(calc.capacityMinutes("2026-11-28")).toBe(0); // Sabtu sebelum berlaku: versi lama (libur)
    expect(calc.capacityMinutes("2026-12-07")).toBe(480); // Senin tetap 8 jam
    expect(await db.workScheduleVersion.count({ where: { scheduleId: sch.id } })).toBe(2);
  });
});

describe("Warna tema organisasi", () => {
  it("admin menyimpan warna; tersimpan per organisasi & tercatat di activity log; member ditolak", async () => {
    const s = await standardOrg("theme");
    expect((await getAppearance(s.org.id)).preset).toBe("indigo"); // default bila belum pernah diatur
    await updateAppearance(s.ctx.admin, { preset: "custom", customColor: "#0ea5e9" });
    expect(await getAppearance(s.org.id)).toEqual({ preset: "custom", customColor: "#0ea5e9" });
    expect((await getAppearance(o.org.id)).preset).toBe("indigo"); // organisasi lain tidak terpengaruh
    expect(await db.activityLog.count({ where: { organizationId: s.org.id, action: "settings.appearance_updated" } })).toBe(1);
    await expect(updateAppearance(s.ctx.m1, { preset: "rose", customColor: "#0ea5e9" })).rejects.toThrow();
    await expect(updateAppearance(s.ctx.admin, { preset: "custom", customColor: "red;}x{" })).rejects.toThrow();
    expect((await getAppearance(s.org.id)).customColor).toBe("#0ea5e9");
  });
});

describe("Logo sistem dinamis", () => {
  // PNG 1x1 valid (magic bytes asli) & beberapa file berbahaya/palsu.
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

  it("admin unggah PNG → URL berversi, file terbaca; ganti logo menghapus file lama; reset kembali ke default", async () => {
    const s = await standardOrg("brand");
    expect((await getBranding(s.org.id)).logoUrl).toBeNull();
    const r1 = await uploadLogo(s.ctx.admin, { type: "image/png", size: PNG.length, bytes: PNG });
    expect(r1.logoUrl?.startsWith(`/api/branding/logo?org=${s.org.id}&v=`)).toBe(true);
    const read = await readLogo(s.org.id);
    expect(read.mime).toBe("image/png");
    // File diolah ulang (trim + resize + encode PNG) → bukan salinan byte-per-byte, tetapi PNG valid.
    expect(read.bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    const key1 = ((await db.systemSetting.findFirstOrThrow({ where: { organizationId: s.org.id, key: "branding" } })).value as { logoKey: string }).logoKey;

    await new Promise((r) => setTimeout(r, 5)); // versi berbasis waktu → pastikan berbeda
    const r2 = await uploadLogo(s.ctx.admin, { type: "image/png", size: PNG.length, bytes: PNG });
    expect(r2.logoUrl).not.toBe(r1.logoUrl); // URL baru → cache browser otomatis diperbarui
    const { access } = await import("node:fs/promises");
    await expect(access(`${process.env.STORAGE_DIR}/${key1}`)).rejects.toThrow(); // file lama dihapus

    await resetLogo(s.ctx.admin);
    expect((await getBranding(s.org.id)).logoUrl).toBeNull();
    await expect(readLogo(s.org.id)).rejects.toThrow();
    expect(await db.activityLog.count({ where: { organizationId: s.org.id, action: { in: ["settings.logo_updated", "settings.logo_reset"] } } })).toBe(3);
  });

  it("menolak SVG (XSS), file palsu, file > 1 MB, dan user tanpa izin", async () => {
    const s = await standardOrg("brandguard");
    await expect(uploadLogo(s.ctx.admin, { type: "image/svg+xml", size: SVG.length, bytes: SVG })).rejects.toThrow("SVG tidak didukung");
    const fake = Buffer.from("bukan gambar sama sekali");
    await expect(uploadLogo(s.ctx.admin, { type: "image/png", size: fake.length, bytes: fake })).rejects.toThrow("PNG, JPG, atau WEBP");
    await expect(uploadLogo(s.ctx.admin, { type: "image/jpeg", size: PNG.length, bytes: PNG })).rejects.toThrow("tidak sesuai");
    await expect(uploadLogo(s.ctx.admin, { type: "image/png", size: 1024 * 1024 + 1, bytes: PNG })).rejects.toThrow("maksimal 1 MB");
    await expect(uploadLogo(s.ctx.m1, { type: "image/png", size: PNG.length, bytes: PNG })).rejects.toThrow();
    expect((await getBranding(s.org.id)).logoUrl).toBeNull();
  });

  it("halaman login hanya memakai organisasi otomatis bila sistem berisi SATU organisasi", async () => {
    expect(await db.organization.count()).toBeGreaterThan(1); // DB test berisi banyak organisasi
    expect(await getPublicOrgId()).toBeNull(); // tidak menebak → logo/tema organisasi lain tidak bocor
  });
});

describe("Identitas sistem: olah logo & nama sistem", () => {
  it("logo dengan tepi transparan dipotong otomatis & resolusi besar diperkecil (kasus logo Garuda)", async () => {
    // Kanvas 1000x1000 transparan dengan isi merah 400x600 di tengah → isi hanya 40% x 60% kanvas.
    const input = await sharp({ create: { width: 1000, height: 1000, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await sharp({ create: { width: 400, height: 600, channels: 4, background: { r: 220, g: 20, b: 20, alpha: 1 } } }).png().toBuffer(), left: 300, top: 200 }])
      .png().toBuffer();
    const r = await processLogo(input);
    expect(r.trimmed).toBe(true);
    // Setelah trim: 400x600 → diperkecil agar sisi terpanjang 512 → 341x512 (rasio terjaga, tepi kosong hilang).
    expect([r.width, r.height]).toEqual([341, 512]);
    // Gambar kecil tidak diperbesar; gambar polos satu warna (tak bisa di-trim) tetap diproses.
    const plain = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 10, g: 10, b: 10, alpha: 1 } } }).png().toBuffer();
    const p = await processLogo(plain);
    expect(p.width).toBeLessThanOrEqual(64);
  });

  it("nama sistem: default 'TaskFlow', bisa diubah admin (tercatat), divalidasi, tidak hilang saat logo diganti/di-reset", async () => {
    const s = await standardOrg("appname");
    expect((await getBranding(s.org.id)).appName).toBe("TaskFlow");
    await updateAppName(s.ctx.admin, "  Garuda Task  ");
    expect((await getBranding(s.org.id)).appName).toBe("Garuda Task"); // spasi tepi dibuang
    await expect(updateAppName(s.ctx.admin, "x")).rejects.toThrow("minimal 2");
    await expect(updateAppName(s.ctx.admin, "x".repeat(41))).rejects.toThrow("maksimal 40");
    await expect(updateAppName(s.ctx.m1, "Hack")).rejects.toThrow();
    const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    await uploadLogo(s.ctx.admin, { type: "image/png", size: PNG.length, bytes: PNG });
    await resetLogo(s.ctx.admin);
    expect((await getBranding(s.org.id)).appName).toBe("Garuda Task"); // logo & nama disimpan bersama tanpa saling menghapus
    expect(await db.activityLog.count({ where: { organizationId: s.org.id, action: "settings.app_name_updated" } })).toBe(1);
  });
});

describe("Dashboard admin — filter periode, project, member, prioritas", () => {
  it("filter mempersempit angka task; data organisasi lain tidak ikut; URL liar diabaikan aman", async () => {
    const s = await standardOrg("dashf");
    const p = await db.project.create({ data: { organizationId: s.org.id, code: "DF1", name: "Proyek Filter", ownerId: s.admin.id } });
    await createTask(s.ctx.admin, { title: "A urgent m1 di project", assigneeIds: [s.m1.id], priority: "URGENT", projectId: p.id });
    await createTask(s.ctx.admin, { title: "B normal m2", assigneeIds: [s.m2.id] });
    await createTask(s.ctx.admin, { title: "C low m1", assigneeIds: [s.m1.id], priority: "LOW" });
    const today = localDateKey(new Date(), (await getOrgCalculator(s.org.id)).timezone);
    const run = (sp: Record<string, string>) => adminDashboard(s.ctx.admin, parseDashboardFilter(sp, today));

    const all = await run({ p: "today" });
    expect(all.cards.totalTasks).toBe(3);
    expect(all.cards.createdInPeriod).toBe(3);
    expect((await run({ p: "today", project: p.id })).cards.totalTasks).toBe(1);
    expect((await run({ p: "today", user: s.m1.id })).cards.totalTasks).toBe(2);
    expect((await run({ p: "today", user: s.m1.id, priority: "urgent" })).cards.totalTasks).toBe(1);
    // Periode kemarin: task yang dibuat hari ini tidak dihitung sebagai "dibuat pada periode".
    const y = await run({ p: "yesterday" });
    expect(y.cards.createdInPeriod).toBe(0);
    expect(y.cards.totalTasks).toBe(3); // kondisi saat ini tidak terpengaruh periode
    expect(y.daily).toHaveLength(1);
    // Filter project milik organisasi lain → tidak membocorkan apa pun (0 task).
    const foreign = await db.project.create({ data: { organizationId: other.org.id, code: "XO", name: "Asing", ownerId: other.admin.id } });
    expect((await run({ project: foreign.id })).cards.totalTasks).toBe(0);
    // Nilai URL tidak valid → default (30 hari, tanpa filter).
    const junk = await run({ p: "drop table", project: "'; --", priority: "SUPER", from: "2026-99-99" });
    expect(junk.filter.preset).toBe("30d");
    expect(junk.filter.projectId).toBeNull();
    expect(junk.filter.priority).toBeNull();
    expect(junk.cards.totalTasks).toBe(3);
    // 12 bulan → grafik bulanan (± 13 ember), bukan 365 batang harian.
    const year = await run({ p: "12m" });
    expect(year.filter.granularity).toBe("month");
    expect(year.daily.length).toBeLessThanOrEqual(13);
  });
});

describe("Automation — cari & filter template", () => {
  it("cari nama/judul/deskripsi, filter status/strategi/frekuensi/prioritas/assignee; nilai liar diabaikan; org lain tidak ikut", async () => {
    const s = await standardOrg("tplf");
    const a = await saveTemplate(s.ctx.admin, null, { name: "Backup Server", title: "Backup harian", description: "cek NAS gudang", strategy: "TIME_BASED", frequency: "DAILY", startDate: "2031-05-01", priority: "HIGH", assigneeIds: [s.m1.id] });
    const b = await saveTemplate(s.ctx.admin, null, { name: "Laporan Mingguan", title: "Rekap stok", strategy: "TIME_BASED", frequency: "WEEKLY", startDate: "2031-05-01", assigneeIds: [s.m2.id], isActive: false });
    const c = await saveTemplate(s.ctx.admin, null, { name: "Opname", title: "Stock opname", strategy: "CALENDAR_ANCHORED", frequency: "MONTHLY", monthDays: [1], startDate: "2031-05-01" });
    await saveTemplate(other.ctx.admin, null, { name: "Backup Server org lain", title: "Backup", strategy: "TIME_BASED", frequency: "DAILY", startDate: "2031-05-01" });
    const ids = async (f: Record<string, string>) => (await listTemplates(s.ctx.admin, f)).map((t) => t.id).sort();

    expect(await ids({})).toEqual([a, b, c].sort());
    expect(await ids({ q: "backup" })).toEqual([a]); // nama, case-insensitive, org lain tidak ikut
    expect(await ids({ q: "STOK" })).toEqual([b]); // judul task
    expect(await ids({ q: "nas gudang" })).toEqual([a]); // deskripsi
    expect(await ids({ status: "inactive" })).toEqual([b]);
    expect(await ids({ status: "active", frequency: "DAILY" })).toEqual([a]);
    expect(await ids({ strategy: "CALENDAR_ANCHORED" })).toEqual([c]);
    expect(await ids({ priority: "HIGH" })).toEqual([a]);
    expect(await ids({ assigneeId: s.m2.id })).toEqual([b]);
    expect(await ids({ q: "%" })).toEqual([]); // wildcard SQL tidak bocor jadi "semua"
    expect(await ids({ q: "_" })).toEqual([]);
    const d = await saveTemplate(s.ctx.admin, null, { name: "Promo 50% kode_A", title: "Promo", strategy: "TIME_BASED", frequency: "DAILY", startDate: "2031-05-01" });
    expect(await ids({ q: "50%" })).toEqual([d]); // % literal tetap bisa dicari
    expect(await ids({ q: "kode_a" })).toEqual([d]);
    // Pencarian task (halaman Semua Task) juga aman dari wildcard.
    await createTask(s.ctx.admin, { title: "Task biasa", assigneeIds: [s.m1.id] });
    expect((await listTasks(s.ctx.admin, { q: "%" })).items).toHaveLength(0);
    expect((await listTasks(s.ctx.admin, { q: "biasa" })).items).toHaveLength(1);
    // Nilai liar → filter diabaikan (tidak error, tidak injeksi).
    expect(await ids({ status: "drop", strategy: "x", priority: "SUPER", projectId: "' OR 1=1 --" })).toEqual([a, b, c, d].sort());
    await expect(listTemplates(s.ctx.m1, {})).rejects.toThrow(/izin/);
  });
});

describe("Automation — paginasi, urutan & aksi massal", () => {
  it("paginasi + urutan + ringkasan; halaman di luar jangkauan → halaman terakhir", async () => {
    const s = await standardOrg("tplp");
    for (const n of ["Charlie", "Alpha", "Bravo"]) await saveTemplate(s.ctx.admin, null, { name: `T ${n}`, title: n, strategy: "TIME_BASED", frequency: "DAILY", startDate: "2031-06-01", isActive: n !== "Bravo" });
    const p1 = await pageTemplates(s.ctx.admin, { sort: "name", pageSize: "25" });
    expect(p1.items.map((t) => t.name)).toEqual(["T Alpha", "T Bravo", "T Charlie"]);
    expect(p1.summary).toEqual({ total: 3, active: 2, inactive: 1 });
    // pageSize di luar daftar (25/50/100) → 25; page liar → 1; page terlalu besar → halaman terakhir.
    const junk = await pageTemplates(s.ctx.admin, { page: "abc", pageSize: "100000", sort: "DROP" });
    expect([junk.page, junk.pageSize, junk.sort]).toEqual([1, 25, "newest"]);
    expect((await pageTemplates(s.ctx.admin, { page: "99" })).page).toBe(1);
    expect((await pageTemplates(s.ctx.admin, { status: "inactive" })).total).toBe(1);
  });

  it("aktif/nonaktif massal: hanya org sendiri, hanya yang berubah diaudit; via filter; hapus massal aman", async () => {
    const s = await standardOrg("tplb");
    const mk = (name: string, extra: Record<string, unknown> = {}) => saveTemplate(s.ctx.admin, null, { name, title: name, strategy: "TIME_BASED", frequency: "DAILY", startDate: "2031-06-01", ...extra });
    const a = await mk("Gudang A"), b = await mk("Gudang B"), c = await mk("Kantor C", { isActive: false });
    const foreign = await saveTemplate(other.ctx.admin, null, { name: "Asing", title: "Asing", strategy: "TIME_BASED", frequency: "DAILY", startDate: "2031-06-01" });

    // id org lain diabaikan diam-diam (tidak ikut berubah).
    const r1 = await setTemplatesActive(s.ctx.admin, { ids: [a, b, c, foreign] }, false);
    expect(r1).toEqual({ matched: 3, changed: 2 });
    expect((await db.taskTemplate.findUniqueOrThrow({ where: { id: foreign } })).isActive).toBe(true);
    expect(await db.activityLog.count({ where: { organizationId: s.org.id, action: "template.deactivated" } })).toBe(2);

    // "Pilih semua hasil filter" → aktifkan semua yang cocok q=gudang.
    const r2 = await setTemplatesActive(s.ctx.admin, { filter: { q: "gudang" } }, true);
    expect(r2).toEqual({ matched: 2, changed: 2 });
    expect((await db.taskTemplate.findUniqueOrThrow({ where: { id: c } })).isActive).toBe(false);

    // Hapus massal: template yang sudah punya task hanya dinonaktifkan.
    await runTemplate(a, localTimeToUtc("2031-06-02", "09:00", "Asia/Jakarta"));
    expect(await db.task.count({ where: { templateId: a } })).toBeGreaterThan(0);
    const r3 = await deleteTemplates(s.ctx.admin, { ids: [a, b] });
    expect(r3).toEqual({ deleted: 1, deactivated: 1 });
    expect(await db.taskTemplate.findUnique({ where: { id: b } })).toBeNull();
    expect((await db.taskTemplate.findUniqueOrThrow({ where: { id: a } })).isActive).toBe(false);

    // Validasi & izin.
    await expect(setTemplatesActive(s.ctx.admin, { ids: [] }, true)).rejects.toThrow();
    await expect(setTemplatesActive(s.ctx.admin, { ids: ["x' OR 1=1"] }, true)).rejects.toThrow();
    await expect(setTemplatesActive(s.ctx.m1, { ids: [c] }, true)).rejects.toThrow(/izin/);
    await expect(deleteTemplates(s.ctx.m1, { filter: {} })).rejects.toThrow(/izin/);
  });
});
