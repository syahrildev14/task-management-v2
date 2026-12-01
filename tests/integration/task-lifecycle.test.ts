import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetTestDb, standardOrg } from "../support/fixtures";
import { addChecklistItems, createTask, getTaskDetail, setAssignees, toggleChecklistItem, updateTask } from "@/server/services/task.service";
import { transitionTask } from "@/server/services/task-transition.service";
import { addTaskLink, deleteTaskLink } from "@/server/services/collaboration.service";

let o: Awaited<ReturnType<typeof standardOrg>>;

beforeAll(async () => {
  await resetTestDb();
  o = await standardOrg("life");
});

async function newTask(assignees: string[], checklist: string[] = []) {
  return createTask(o.ctx.admin, { title: "Cek stok gudang", estimatedMinutes: 120, assigneeIds: assignees, checklist, dueDate: new Date(Date.now() + 86400000 * 3) });
}

describe("Task lifecycle (integration)", () => {
  it("TODO -> MULAI membuka segmen, HOLD menutup, LANJUT membuat segmen baru, SUBMIT menutup semua", async () => {
    const t = await newTask([o.m1.id]);
    expect(t.code).toMatch(/^T-\d{5}$/);
    await transitionTask(o.ctx.m1, t.id, { action: "START" });
    let segs = await db.taskTimeSegment.findMany({ where: { taskId: t.id } });
    expect(segs).toHaveLength(1);
    expect(segs[0].endedAt).toBeNull();

    await transitionTask(o.ctx.m1, t.id, { action: "HOLD" });
    expect((await db.task.findUnique({ where: { id: t.id } }))!.status).toBe("DIKERJAKAN_JEDA");
    segs = await db.taskTimeSegment.findMany({ where: { taskId: t.id } });
    expect(segs[0].endedAt).not.toBeNull();
    expect(segs[0].closeReason).toBe("HOLD");

    await transitionTask(o.ctx.m1, t.id, { action: "RESUME" });
    segs = await db.taskTimeSegment.findMany({ where: { taskId: t.id }, orderBy: { startedAt: "asc" } });
    expect(segs).toHaveLength(2);
    expect(segs[1].endedAt).toBeNull();

    await transitionTask(o.ctx.m1, t.id, { action: "SUBMIT" });
    const after = await db.task.findUnique({ where: { id: t.id } });
    expect(after!.status).toBe("REVIEW");
    expect(after!.submittedAt).not.toBeNull();
    expect(await db.taskTimeSegment.count({ where: { taskId: t.id, endedAt: null } })).toBe(0);
    // Approver mendapat notifikasi submit
    expect(await db.notification.count({ where: { type: "TASK_SUBMITTED", entityId: t.id } })).toBeGreaterThan(0);
  });

  it("checklist belum selesai menolak SUBMIT", async () => {
    const t = await newTask([o.m1.id], ["Langkah 1", "Langkah 2"]);
    await transitionTask(o.ctx.m1, t.id, { action: "START" });
    await expect(transitionTask(o.ctx.m1, t.id, { action: "SUBMIT" })).rejects.toThrow(/Checklist belum lengkap/);
    const items = await db.taskChecklistItem.findMany({ where: { taskId: t.id } });
    for (const i of items) await toggleChecklistItem(o.ctx.m1, i.id, true);
    await transitionTask(o.ctx.m1, t.id, { action: "SUBMIT" });
    expect((await db.task.findUnique({ where: { id: t.id } }))!.status).toBe("REVIEW");
  });

  it("hanya assignee yang dapat MULAI; admin tidak bisa memalsukan aktivitas kerja", async () => {
    const t = await newTask([o.m1.id]);
    await expect(transitionTask(o.ctx.m2, t.id, { action: "START" })).rejects.toThrow(); // bukan assignee & tidak terlihat
    await expect(transitionTask(o.ctx.admin, t.id, { action: "START" })).rejects.toThrow(/Hanya assignee/);
  });

  it("double click MULAI tidak membuat dua segmen terbuka", async () => {
    const t = await newTask([o.m1.id]);
    const results = await Promise.allSettled([
      transitionTask(o.ctx.m1, t.id, { action: "START" }),
      transitionTask(o.ctx.m1, t.id, { action: "START" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.taskTimeSegment.count({ where: { taskId: t.id, endedAt: null } })).toBe(1);
  });

  it("REVIEW tidak dapat diubah langsung; APPROVE menghasilkan SELESAI + freeze + KPI", async () => {
    const t = await newTask([o.m1.id]);
    await transitionTask(o.ctx.m1, t.id, { action: "START" });
    await transitionTask(o.ctx.m1, t.id, { action: "SUBMIT" });
    await expect(transitionTask(o.ctx.admin, t.id, { action: "ADMIN_RESET", reason: "x" })).rejects.toThrow();
    await expect(updateTask(o.ctx.admin, t.id, { title: "Ubah judul saat review" })).resolves.toBeTruthy();
    await expect(transitionTask(o.ctx.m1, t.id, { action: "APPROVE" })).rejects.toThrow(/izin/);

    await transitionTask(o.ctx.sup, t.id, { action: "APPROVE", qualityRating: 4 });
    const done = await db.task.findUnique({ where: { id: t.id }, include: { assignees: true } });
    expect(done!.status).toBe("SELESAI");
    expect(done!.actualMinutes).not.toBeNull();
    expect(done!.approvedById).toBe(o.sup.id);
    expect(done!.assignees[0].actualMinutes).not.toBeNull();
    const kpi = await db.taskKpiResult.findMany({ where: { taskId: t.id } });
    expect(kpi).toHaveLength(1);
    expect(kpi[0].onTime).toBe(true);
  });

  it("double APPROVE bersamaan hanya berhasil sekali", async () => {
    const t = await newTask([o.m1.id]);
    await transitionTask(o.ctx.m1, t.id, { action: "START" });
    await transitionTask(o.ctx.m1, t.id, { action: "SUBMIT" });
    const r = await Promise.allSettled([
      transitionTask(o.ctx.sup, t.id, { action: "APPROVE" }),
      transitionTask(o.ctx.admin, t.id, { action: "APPROVE" }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.taskKpiResult.count({ where: { taskId: t.id } })).toBe(1);
    expect(await db.taskApproval.count({ where: { taskId: t.id } })).toBe(1);
  });

  it("SELESAI tidak dapat dimutasi kembali", async () => {
    const t = await newTask([o.m1.id]);
    await transitionTask(o.ctx.m1, t.id, { action: "START" });
    await transitionTask(o.ctx.m1, t.id, { action: "SUBMIT" });
    await transitionTask(o.ctx.sup, t.id, { action: "APPROVE" });
    for (const action of ["START", "SUBMIT", "REJECT", "APPROVE", "ADMIN_RESET"] as const)
      await expect(transitionTask(o.ctx.admin, t.id, { action, reason: "x" })).rejects.toThrow();
    await expect(updateTask(o.ctx.admin, t.id, { title: "Tidak boleh" })).rejects.toThrow(/SELESAI/);
    await expect(addChecklistItems(o.ctx.admin, t.id, ["x"])).rejects.toThrow();
  });

  it("REJECT wajib alasan, kembali ke TODO, rejection count bertambah, assignee harus MULAI lagi", async () => {
    const t = await newTask([o.m1.id]);
    await transitionTask(o.ctx.m1, t.id, { action: "START" });
    await transitionTask(o.ctx.m1, t.id, { action: "SUBMIT" });
    await expect(transitionTask(o.ctx.sup, t.id, { action: "REJECT" })).rejects.toThrow(/Alasan/);
    await transitionTask(o.ctx.sup, t.id, { action: "REJECT", reason: "Data kurang lengkap" });
    const r = await db.task.findUnique({ where: { id: t.id } });
    expect(r!.status).toBe("TODO");
    expect(r!.rejectionCount).toBe(1);
    expect(await db.notification.count({ where: { type: "TASK_REJECTED", userId: o.m1.id, entityId: t.id } })).toBe(1);
    await expect(transitionTask(o.ctx.m1, t.id, { action: "SUBMIT" })).rejects.toThrow();
    await transitionTask(o.ctx.m1, t.id, { action: "START" });
    expect((await db.task.findUnique({ where: { id: t.id } }))!.status).toBe("DIKERJAKAN_AKTIF");
  });

  it("multi-assignee: segmen per assignee, HOLD satu orang tidak menjeda task, reassign tidak menghapus segmen", async () => {
    const t = await newTask([o.m1.id, o.m2.id]);
    await transitionTask(o.ctx.m1, t.id, { action: "START" });
    await transitionTask(o.ctx.m2, t.id, { action: "START" }); // ikut bekerja
    expect(await db.taskTimeSegment.count({ where: { taskId: t.id, endedAt: null } })).toBe(2);
    await transitionTask(o.ctx.m1, t.id, { action: "HOLD" });
    expect((await db.task.findUnique({ where: { id: t.id } }))!.status).toBe("DIKERJAKAN_AKTIF");
    await setAssignees(o.ctx.admin, t.id, [o.m1.id]);
    const segs = await db.taskTimeSegment.findMany({ where: { taskId: t.id } });
    expect(segs).toHaveLength(2);
    expect(segs.find((s) => s.userId === o.m2.id)!.closeReason).toBe("REASSIGN");
    expect((await db.task.findUnique({ where: { id: t.id } }))!.status).toBe("DIKERJAKAN_JEDA");
    const detail = await getTaskDetail(o.ctx.admin, t.id);
    expect(detail.perUser.map((p) => p.userId).sort()).toEqual([o.m1.id, o.m2.id].sort());
    // Activity log tercatat
    expect(await db.activityLog.count({ where: { taskId: t.id, action: "task.reassigned" } })).toBe(1);
  });

  it("activity log immutable di level database", async () => {
    const log = await db.activityLog.findFirstOrThrow();
    await expect(db.activityLog.update({ where: { id: log.id }, data: { action: "hack" } })).rejects.toThrow();
    await expect(db.activityLog.delete({ where: { id: log.id } })).rejects.toThrow();
  });
});

describe("Link laporan pada task (opsional sebelum SUBMIT)", () => {
  it("assignee menambah link → tampil di detail & timeline; tanpa skema otomatis https://; SUBMIT tetap bisa TANPA link", async () => {
    const t = await createTask(o.ctx.admin, { title: "Laporan stok mingguan", estimatedMinutes: 60, assigneeIds: [o.m1.id] });
    // Link OPSIONAL: task tanpa link tetap bisa MULAI → SUBMIT (keputusan Boss 30 Nov 2026).
    const t2 = await createTask(o.ctx.admin, { title: "Task tanpa link", estimatedMinutes: 30, assigneeIds: [o.m1.id] });
    await transitionTask(o.ctx.m1, t2.id, { action: "START" });
    await transitionTask(o.ctx.m1, t2.id, { action: "SUBMIT" });
    expect((await db.task.findUniqueOrThrow({ where: { id: t2.id } })).status).toBe("REVIEW");

    await addTaskLink(o.ctx.m1, t.id, { url: "docs.google.com/spreadsheets/d/abc", title: "Laporan stok minggu 48" });
    const d = await getTaskDetail(o.ctx.admin, t.id);
    expect(d.task.links.map((l) => [l.url, l.title])).toEqual([["https://docs.google.com/spreadsheets/d/abc", "Laporan stok minggu 48"]]);
    expect(await db.activityLog.count({ where: { taskId: t.id, action: "link.added" } })).toBe(1);
  });

  it("menolak URL berbahaya/tidak valid (javascript:, data:, ftp:, kredensial di URL, terlalu panjang)", async () => {
    const t = await createTask(o.ctx.admin, { title: "Uji URL", estimatedMinutes: 10, assigneeIds: [o.m1.id] });
    for (const url of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "ftp://files.example.com/a", "https://user:pass@example.com/x", `https://example.com/${"a".repeat(2100)}`, "https://", "   "])
      await expect(addTaskLink(o.ctx.m1, t.id, { url }), url.slice(0, 40)).rejects.toThrow();
    expect(await db.taskLink.count({ where: { taskId: t.id } })).toBe(0);
  });

  it("izin: hanya assignee/pengelola; organisasi lain ditolak; hapus oleh pembuat (soft delete); task SELESAI terkunci", async () => {
    const t = await createTask(o.ctx.admin, { title: "Uji izin link", estimatedMinutes: 10, assigneeIds: [o.m1.id] });
    await expect(addTaskLink(o.ctx.m2, t.id, { url: "https://example.com/m2" })).rejects.toThrow(); // bukan assignee
    const other = await standardOrg("linkother");
    await expect(addTaskLink(other.ctx.admin, t.id, { url: "https://example.com/x" })).rejects.toThrow(); // IDOR lintas organisasi
    const l = await addTaskLink(o.ctx.m1, t.id, { url: "https://example.com/report" });
    await expect(deleteTaskLink(o.ctx.m2, l.id)).rejects.toThrow(); // bukan pembuat & bukan pengelola
    await deleteTaskLink(o.ctx.m1, l.id);
    expect((await db.taskLink.findUniqueOrThrow({ where: { id: l.id } })).deletedAt).not.toBeNull(); // soft delete (jejak tetap)
    expect((await getTaskDetail(o.ctx.admin, t.id)).task.links).toHaveLength(0);

    const l2 = await addTaskLink(o.ctx.admin, t.id, { url: "https://example.com/final" });
    await db.task.update({ where: { id: t.id }, data: { status: "SELESAI" } });
    await expect(addTaskLink(o.ctx.m1, t.id, { url: "https://example.com/late" })).rejects.toThrow("SELESAI");
    await expect(deleteTaskLink(o.ctx.admin, l2.id)).rejects.toThrow("SELESAI");
  });
});
