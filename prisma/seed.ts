/**
 * ==========================================================
 * MODUL       : prisma/seed.ts
 * KLASIFIKASI : DATA
 * TUJUAN      : Seed permission, organisasi, role sistem, jadwal kerja, KPI config.
 *               Development: + akun demo, project, task berbagai status, multi-assignee, histori KPI.
 *               Production : HANYA struktur + 1 Super Admin dari env SEED_SUPERADMIN_EMAIL/PASSWORD.
 * DIPANGGIL   : npm run db:seed (prisma db seed)
 * RISIKO      : Akun demo di production = celah keamanan -> diblokir bila NODE_ENV=production.
 * ==========================================================
 */
import "dotenv/config";
import { db } from "../src/server/db";
import { hashPassword } from "../src/server/auth/password";
import { PERMISSIONS, SYSTEM_ROLES } from "../src/lib/permissions";
import { DEFAULT_WEEK, localTimeToUtc, addDaysKey, localDateKey, BusinessHoursCalculator } from "../src/server/domain/business-hours";
import { DEFAULT_KPI_CONFIG, computeTaskKpi } from "../src/server/domain/kpi";
import { STATUS_FLAGS } from "../src/server/domain/task-lifecycle";
import type { Priority, TaskStatus } from "../src/generated/prisma/enums";

const TZ = "Asia/Jakarta";
const IS_PROD = process.env.NODE_ENV === "production";
// Password demo HANYA untuk development (didokumentasikan di README).
const DEMO_PASSWORD = "Demo12345";

const STATUS_META: Record<TaskStatus, { label: string; color: string; position: number }> = {
  TODO: { label: "To Do", color: "#64748b", position: 0 },
  DIKERJAKAN_AKTIF: { label: "Dikerjakan (Aktif)", color: "#2563eb", position: 1 },
  DIKERJAKAN_JEDA: { label: "Dikerjakan (Jeda)", color: "#d97706", position: 2 },
  REVIEW: { label: "Review", color: "#7c3aed", position: 3 },
  SELESAI: { label: "Selesai", color: "#16a34a", position: 4 },
};

async function seedStructure() {
  for (const [key, v] of Object.entries(PERMISSIONS)) {
    await db.permission.upsert({ where: { key }, create: { key, group: v.group, description: v.description }, update: { group: v.group, description: v.description } });
  }
  const perms = new Map((await db.permission.findMany()).map((p) => [p.key, p.id]));
  const org = await db.organization.upsert({ where: { slug: "default" }, create: { name: process.env.SEED_ORG_NAME ?? "PT Nusantara Digital", slug: "default", timezone: TZ }, update: {} });
  const roles: Record<string, string> = {};
  for (const [key, r] of Object.entries(SYSTEM_ROLES)) {
    const existing = await db.role.findUnique({ where: { organizationId_key: { organizationId: org.id, key } } });
    // Role yang sudah ada TIDAK ditimpa permission-nya (bisa sudah dikustomisasi admin).
    const role = existing ?? (await db.role.create({ data: { organizationId: org.id, key, name: r.name, description: r.description, isSystem: true, permissions: { create: r.permissions.map((p) => ({ permissionId: perms.get(p)! })) } } }));
    roles[key] = role.id;
  }
  for (const [status, m] of Object.entries(STATUS_META) as [TaskStatus, (typeof STATUS_META)[TaskStatus]][]) {
    await db.taskStatusDefinition.upsert({
      where: { organizationId_status: { organizationId: org.id, status } },
      create: { organizationId: org.id, status, ...m, ...STATUS_FLAGS[status] },
      update: {},
    });
  }
  if (!(await db.workSchedule.findFirst({ where: { organizationId: org.id, isDefault: true } }))) {
    await db.workSchedule.create({ data: { organizationId: org.id, name: "Jadwal Kantor (Sen–Jum 08.00–17.00)", isDefault: true, versions: { create: { version: 1, effectiveFrom: new Date("2020-01-01T00:00:00Z"), timezone: TZ, days: DEFAULT_WEEK } } } });
  }
  if (!(await db.kpiConfiguration.findFirst({ where: { organizationId: org.id } }))) {
    await db.kpiConfiguration.create({ data: { organizationId: org.id, version: 1, isActive: true, config: DEFAULT_KPI_CONFIG, note: "Formula awal — dapat dikalibrasi" } });
  }
  return { org, roles };
}

async function main() {
  const { org, roles } = await seedStructure();
  console.log("✔ Struktur (permission, role, jadwal, KPI) siap");

  if (IS_PROD) {
    const email = process.env.SEED_SUPERADMIN_EMAIL?.toLowerCase();
    const password = process.env.SEED_SUPERADMIN_PASSWORD;
    if (!email || !password) {
      console.log("ℹ Production: set SEED_SUPERADMIN_EMAIL & SEED_SUPERADMIN_PASSWORD untuk membuat Super Admin pertama.");
      return;
    }
    if (!(await db.user.findUnique({ where: { email } }))) {
      await db.user.create({ data: { organizationId: org.id, name: "Super Admin", email, passwordHash: await hashPassword(password), mustChangePassword: true, roles: { create: { roleId: roles.super_admin } } } });
      console.log(`✔ Super Admin ${email} dibuat (wajib ganti password saat login pertama)`);
    }
    return;
  }

  if (await db.user.findUnique({ where: { email: "superadmin@demo.local" } })) {
    console.log("ℹ Data demo sudah ada — dilewati. (Reset: npx prisma migrate reset)");
    return;
  }

  const hash = await hashPassword(DEMO_PASSWORD);
  const mk = (name: string, email: string, role: string, position: string) =>
    db.user.create({ data: { organizationId: org.id, name, email, position, passwordHash: hash, roles: { create: { roleId: roles[role] } } } });
  await mk("Super Admin", "superadmin@demo.local", "super_admin", "IT Manager");
  const admin = await mk("Rina Administrator", "admin@demo.local", "administrator", "Operations Manager");
  const sup = await mk("Hendra Supervisor", "supervisor@demo.local", "supervisor", "Kepala Tim Gudang");
  const members = await Promise.all([
    mk("Budi Santoso", "budi@demo.local", "member", "Staff Gudang"),
    mk("Siti Rahma", "siti@demo.local", "member", "Staff Admin"),
    mk("Andi Pratama", "andi@demo.local", "member", "Developer"),
    mk("Dewi Lestari", "dewi@demo.local", "member", "Designer"),
    mk("Rizky Maulana", "rizky@demo.local", "member", "Staff Gudang"),
    mk("Budi Hartono", "budi.h@demo.local", "member", "Developer"),
  ]);
  const [budi, siti, andi, dewi, rizky, budiH] = members;
  console.log("✔ User demo dibuat");

  const cats = Object.fromEntries(
    await Promise.all(["Gudang", "Administrasi", "Development", "Desain", "Laporan"].map(async (name, i) => [name, await db.taskCategory.create({ data: { organizationId: org.id, name, color: ["#0ea5e9", "#f59e0b", "#6366f1", "#ec4899", "#10b981"][i] } })])),
  );
  const skill = (u: { id: string }, c: string, level: number) => db.memberSkill.create({ data: { organizationId: org.id, userId: u.id, categoryId: cats[c].id, level } });
  await Promise.all([skill(budi, "Gudang", 5), skill(rizky, "Gudang", 4), skill(siti, "Administrasi", 5), skill(siti, "Laporan", 4), skill(andi, "Development", 5), skill(budiH, "Development", 3), skill(dewi, "Desain", 5), skill(dewi, "Development", 2)]);

  const today = localDateKey(new Date(), TZ);
  const yearNow = Number(today.slice(0, 4));
  for (const [d, name] of [[`${yearNow}-12-25`, "Hari Raya Natal"], [`${yearNow + 1}-01-01`, "Tahun Baru Masehi"], [`${yearNow}-08-17`, "Hari Kemerdekaan RI"]] as const)
    await db.holiday.upsert({ where: { organizationId_date: { organizationId: org.id, date: new Date(d + "T00:00:00Z") } }, create: { organizationId: org.id, date: new Date(d + "T00:00:00Z"), name, type: "NATIONAL" }, update: {} });

  const proj = async (code: string, name: string, color: string, owner: { id: string }, supervisor: { id: string } | null, team: { id: string }[], status: "ACTIVE" | "PLANNING" = "ACTIVE") => {
    const p = await db.project.create({ data: { organizationId: org.id, code, name, color, ownerId: owner.id, supervisorId: supervisor?.id, status, priority: "HIGH", description: `Project ${name}`, startDate: new Date(addDaysKey(today, -30) + "T00:00:00Z"), targetDate: new Date(addDaysKey(today, 60) + "T00:00:00Z") } });
    const all = new Map<string, "OWNER" | "SUPERVISOR" | "MEMBER">(team.map((t) => [t.id, "MEMBER"]));
    if (supervisor) all.set(supervisor.id, "SUPERVISOR");
    all.set(owner.id, "OWNER");
    for (const [userId, role] of all) await db.projectMember.create({ data: { organizationId: org.id, projectId: p.id, userId, role } });
    return p;
  };
  const pGudang = await proj("WH", "Operasional Gudang", "#0ea5e9", admin, sup, [budi, rizky, siti]);
  const pInv = await proj("INV", "Modul Inventory", "#6366f1", admin, sup, [andi, budiH, dewi]);
  const pBrand = await proj("BRD", "Rebranding Website", "#ec4899", admin, null, [dewi, andi], "PLANNING");

  // ---------------- Task demo ----------------
  let seq = 0;
  const calc = new BusinessHoursCalculator([{ effectiveFrom: "2020-01-01", timezone: TZ, days: DEFAULT_WEEK }]);
  const at = (dayOffset: number, hm: string) => localTimeToUtc(addDaysKey(today, dayOffset), hm, TZ);
  const kpiCfg = await db.kpiConfiguration.findFirstOrThrow({ where: { organizationId: org.id, isActive: true } });

  type Seg = { user: { id: string }; from: Date; to: Date | null };
  async function task(o: { title: string; project?: { id: string }; cat?: string; prio?: Priority; est: number; due?: Date | null; status: TaskStatus; assignees: { id: string }[]; checklist?: [string, boolean][]; segs?: Seg[]; submittedAt?: Date; approvedAt?: Date; quality?: number; rejections?: number; createdDaysAgo?: number }) {
    seq++;
    const t = await db.task.create({
      data: {
        organizationId: org.id, code: `T-${String(seq).padStart(5, "0")}`, title: o.title, description: `${o.title}. Detail pekerjaan dapat dilihat pada checklist.`,
        projectId: o.project?.id, categoryId: o.cat ? cats[o.cat].id : null, priority: o.prio ?? "NORMAL", status: o.status, estimatedMinutes: o.est,
        dueDate: o.due ?? null, originalDueDate: o.due ?? null, createdById: admin.id, rejectionCount: o.rejections ?? 0,
        startedAt: o.segs?.[0]?.from ?? null, submittedAt: o.submittedAt ?? null, approvedAt: o.approvedAt ?? null, approvedById: o.approvedAt ? sup.id : null, qualityRating: o.quality ?? null,
        createdAt: new Date(Date.now() - (o.createdDaysAgo ?? 3) * 86400000),
        assignees: { create: o.assignees.map((u) => ({ organizationId: org.id, userId: u.id, assignedById: admin.id })) },
        checklist: o.checklist ? { create: o.checklist.map(([title, isDone], i) => ({ organizationId: org.id, title, isDone, position: i, doneAt: isDone ? new Date() : null })) } : undefined,
      },
    });
    for (const s of o.segs ?? []) {
      await db.taskTimeSegment.create({ data: { organizationId: org.id, taskId: t.id, userId: s.user.id, startedAt: s.from, endedAt: s.to, openKey: s.to ? null : `${t.id}:${s.user.id}`, closeReason: s.to ? (o.status === "DIKERJAKAN_JEDA" ? "HOLD" : "SUBMIT") : null } });
    }
    if (o.status === "SELESAI" && o.approvedAt) {
      let total = 0;
      for (const u of o.assignees) {
        const actual = calc.sumSegmentsMinutes((o.segs ?? []).filter((s) => s.user.id === u.id).map((s) => ({ startedAt: s.from, endedAt: s.to })));
        total += actual;
        await db.taskAssignee.update({ where: { taskId_userId: { taskId: t.id, userId: u.id } }, data: { actualMinutes: actual } });
        const share = Math.round(o.est / o.assignees.length);
        const k = computeTaskKpi({ priority: o.prio ?? "NORMAL", submittedAt: o.submittedAt ?? null, approvedAt: o.approvedAt, dueDate: o.due ?? null, originalDueDate: o.due ?? null, estimatedMinutes: share, actualMinutes: actual, qualityRating: o.quality ?? null, rejectionCount: o.rejections ?? 0 });
        await db.taskKpiResult.create({ data: { organizationId: org.id, taskId: t.id, userId: u.id, configId: kpiCfg.id, onTime: k.onTime, efficient: k.efficient, estimatedMinutes: share, actualMinutes: actual, qualityRating: o.quality ?? null, rejectionCount: o.rejections ?? 0, points: k.points, score: k.score, approvedAt: o.approvedAt } });
      }
      await db.task.update({ where: { id: t.id }, data: { actualMinutes: total } });
      await db.taskApproval.create({ data: { organizationId: org.id, taskId: t.id, reviewerId: sup.id, action: "APPROVED", qualityRating: o.quality ?? null } });
    }
    await db.activityLog.create({ data: { organizationId: org.id, actorId: admin.id, action: "task.created", entityType: "task", entityId: t.id, taskId: t.id, projectId: t.projectId, newValue: { code: t.code, title: t.title, seeded: true } } });
    return t;
  }

  // Selesai (histori KPI 3 minggu terakhir)
  const doneSpecs: [string, { id: string }, string, Priority, number, number, number][] = [
    ["Stock opname rak A", budi, "Gudang", "HIGH", 240, -15, 5], ["Input faktur pembelian", siti, "Administrasi", "NORMAL", 120, -14, 4], ["API daftar produk", andi, "Development", "HIGH", 480, -13, 5],
    ["Desain halaman katalog", dewi, "Desain", "NORMAL", 360, -12, 4], ["Penataan barang masuk", rizky, "Gudang", "NORMAL", 180, -11, 3], ["Laporan stok mingguan", siti, "Laporan", "NORMAL", 90, -8, 5],
    ["Unit test modul stok", budiH, "Development", "LOW", 240, -7, 3], ["Cek kualitas barang retur", budi, "Gudang", "URGENT", 120, -6, 4], ["Mockup dashboard", dewi, "Desain", "HIGH", 300, -5, 5],
    ["Integrasi barcode scanner", andi, "Development", "URGENT", 600, -4, 4],
  ];
  for (const [title, u, cat, prio, est, dayOff, q] of doneSpecs) {
    const late = title.includes("barcode") || title.includes("retur");
    const due = at(dayOff + 1, "17:00");
    const work = Math.round(est * (title.includes("Unit") ? 1.3 : 0.85));
    const from = at(dayOff, "08:30");
    const submittedAt = late ? at(dayOff + 2, "10:00") : at(dayOff + 1, "15:00");
    await task({ title, project: cat === "Gudang" || cat === "Administrasi" || cat === "Laporan" ? pGudang : pInv, cat, prio, est, due, status: "SELESAI", assignees: [u], segs: [{ user: u, from, to: new Date(from.getTime() + work * 60000 + (work > 210 ? 60 * 60000 : 0)) }], submittedAt, approvedAt: new Date(submittedAt.getTime() + 3600000), quality: q, rejections: title.includes("Unit") ? 1 : 0, createdDaysAgo: -dayOff + 2 });
  }

  // Berjalan / jeda / review / todo / overdue / multi-assignee
  await task({ title: "Pengecekan seluruh data stok gudang", project: pGudang, cat: "Gudang", prio: "HIGH", est: 180, due: at(2, "17:00"), status: "DIKERJAKAN_AKTIF", assignees: [budi], checklist: [["Rak A–C", true], ["Rak D–F", false], ["Rekap selisih", false]], segs: [{ user: budi, from: at(0, "08:15"), to: null }] });
  await task({ title: "Rekonsiliasi faktur November", project: pGudang, cat: "Administrasi", prio: "NORMAL", est: 240, due: at(3, "17:00"), status: "DIKERJAKAN_JEDA", assignees: [siti], segs: [{ user: siti, from: at(-1, "09:00"), to: at(-1, "11:30") }] });
  await task({ title: "Endpoint mutasi stok", project: pInv, cat: "Development", prio: "HIGH", est: 600, due: at(4, "17:00"), status: "DIKERJAKAN_AKTIF", assignees: [andi, budiH], checklist: [["Skema DB", true], ["Endpoint", false], ["Test", false]], segs: [{ user: andi, from: at(-1, "08:00"), to: at(-1, "16:00") }, { user: andi, from: at(0, "08:10"), to: null }, { user: budiH, from: at(-1, "13:00"), to: at(-1, "17:00") }] });
  await task({ title: "Desain ikon kategori produk", project: pBrand, cat: "Desain", prio: "NORMAL", est: 240, due: at(1, "17:00"), status: "REVIEW", assignees: [dewi], segs: [{ user: dewi, from: at(-2, "09:00"), to: at(-2, "13:00") }], submittedAt: at(-1, "10:00") });
  await task({ title: "Laporan barang rusak Q4", project: pGudang, cat: "Laporan", prio: "NORMAL", est: 120, due: at(-2, "17:00"), status: "TODO", assignees: [rizky] });
  await task({ title: "Penerimaan barang supplier PT Maju", project: pGudang, cat: "Gudang", prio: "URGENT", est: 300, due: at(-1, "12:00"), status: "DIKERJAKAN_JEDA", assignees: [budi, rizky], segs: [{ user: budi, from: at(-2, "08:00"), to: at(-2, "10:00") }, { user: rizky, from: at(-2, "08:00"), to: at(-2, "11:00") }] });
  await task({ title: "Dokumentasi API inventory", project: pInv, cat: "Development", prio: "LOW", est: 240, due: at(7, "17:00"), status: "TODO", assignees: [budiH] });
  await task({ title: "Moodboard rebranding", project: pBrand, cat: "Desain", prio: "HIGH", est: 480, due: at(5, "17:00"), status: "TODO", assignees: [dewi] });
  await task({ title: "Halaman laporan stok (UI)", project: pInv, cat: "Development", prio: "HIGH", est: 900, due: at(3, "17:00"), status: "TODO", assignees: [andi] });
  await task({ title: "Arsip dokumen pengiriman", project: pGudang, cat: "Administrasi", prio: "LOW", est: 60, due: null, status: "TODO", assignees: [siti] });
  await task({ title: "Riset vendor rak gudang", project: pGudang, cat: "Gudang", prio: "NORMAL", est: 180, due: at(6, "17:00"), status: "TODO", assignees: [] });
  await db.organization.update({ where: { id: org.id }, data: { taskSeq: seq } });

  await db.taskProposal.create({ data: { organizationId: org.id, proposerId: rizky.id, projectId: pGudang.id, title: "Label ulang rak area C", description: "Label rak sudah pudar.", priority: "NORMAL", estimatedMinutes: 120, dueDate: at(5, "17:00") } });
  await db.taskTemplate.create({
    data: {
      organizationId: org.id, name: "Laporan harian gudang", title: "Laporan harian gudang", projectId: pGudang.id, categoryId: cats["Laporan"].id, priority: "NORMAL", estimatedMinutes: 30,
      strategy: "TIME_BASED", frequency: "DAILY", startDate: new Date(today + "T00:00:00Z"), holidayPolicy: "SKIP", maxActiveTasks: 3, createdById: admin.id,
      checklist: { create: [{ title: "Rekap barang masuk", position: 0 }, { title: "Rekap barang keluar", position: 1 }] }, assignees: { create: { userId: siti.id } },
    },
  });
  console.log(`✔ ${seq} task demo, 3 project, 1 pengajuan, 1 template automation`);
  console.log(`\nAkun demo (password: ${DEMO_PASSWORD}):\n  superadmin@demo.local, admin@demo.local, supervisor@demo.local,\n  budi@demo.local, siti@demo.local, andi@demo.local, dewi@demo.local, rizky@demo.local, budi.h@demo.local`);
}

main()
  .then(() => db.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await db.$disconnect();
    process.exit(1);
  });
