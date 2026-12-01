/**
 * ==========================================================
 * MODUL       : src/server/services/collaboration.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Komentar (dengan mention), lampiran (metadata DB + file di STORAGE_DIR), link laporan (URL),
 *               timeline aktivitas task.
 * DIPANGGIL   : src/actions/task.ts, /api/attachments/*, halaman detail task
 * MEMANGGIL   : db, access.ts, audit, notification.service, node:fs
 * RISIKO      : Upload tanpa validasi = file berbahaya tersimpan; path traversal saat download (dicegah:
 *               storageKey dibuat server, bukan dari nama file user).
 * ==========================================================
 */
import { envPositiveNumber } from "@/lib/env-number";
import "server-only";
import { z } from "zod";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { db } from "@/server/db";
import type { AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { forbidden, notFound, validation } from "@/server/errors";
import { notify } from "@/server/services/notification.service";
import { getVisibleTaskOrThrow } from "@/server/services/access";

// ------------------------------ Komentar ------------------------------

/** Mention ditulis "@[Nama](userId)" oleh editor komentar. Hanya id user organisasi yang sama yang diproses. */
const MENTION_RE = /@\[([^\]]{1,120})\]\(([a-z0-9]{20,40})\)/g;

export function extractMentions(body: string): string[] {
  return [...new Set([...body.matchAll(MENTION_RE)].map((m) => m[2]))];
}

export async function addComment(ctx: AuthContext, taskId: string, bodyRaw: string) {
  const task = await getVisibleTaskOrThrow(ctx, taskId);
  const body = bodyRaw.trim();
  if (!body) throw validation("Komentar tidak boleh kosong.");
  if (body.length > 10_000) throw validation("Komentar maksimal 10.000 karakter.");
  const mentionIds = extractMentions(body);
  const valid = mentionIds.length
    ? (await db.user.findMany({ where: { id: { in: mentionIds }, organizationId: ctx.orgId, isActive: true }, select: { id: true } })).map((u) => u.id)
    : [];
  return db.$transaction(async (tx) => {
    const c = await tx.taskComment.create({
      data: { organizationId: ctx.orgId, taskId, authorId: ctx.userId, body, mentions: valid.length ? { create: valid.map((userId) => ({ userId })) } : undefined },
    });
    await writeAudit(tx, ctx, { action: "comment.created", entityType: "comment", entityId: c.id, taskId, projectId: task.projectId, newValue: { length: body.length, mentions: valid } });
    await notify(tx, { orgId: ctx.orgId, actorId: ctx.userId, recipientIds: valid, type: "COMMENT_MENTION", title: `${ctx.name} menyebut Anda di ${task.code}`, body: body.replace(MENTION_RE, "@$1").slice(0, 200), link: `/tasks/${taskId}#comments`, entityType: "task", entityId: taskId });
    return c;
  });
}

/** Edit/hapus hanya komentar milik sendiri (spesifikasi §20). */
export async function editComment(ctx: AuthContext, commentId: string, bodyRaw: string) {
  const c = await db.taskComment.findFirst({ where: { id: commentId, organizationId: ctx.orgId, deletedAt: null } });
  if (!c) throw notFound();
  if (c.authorId !== ctx.userId) throw forbidden("Anda hanya dapat mengubah komentar milik sendiri.");
  const body = bodyRaw.trim();
  if (!body || body.length > 10_000) throw validation("Komentar 1–10.000 karakter.");
  await db.$transaction(async (tx) => {
    await tx.taskComment.update({ where: { id: commentId }, data: { body, editedAt: new Date() } });
    await writeAudit(tx, ctx, { action: "comment.edited", entityType: "comment", entityId: commentId, taskId: c.taskId, oldValue: { body: c.body }, newValue: { body } });
  });
}

export async function deleteComment(ctx: AuthContext, commentId: string) {
  const c = await db.taskComment.findFirst({ where: { id: commentId, organizationId: ctx.orgId, deletedAt: null } });
  if (!c) throw notFound();
  if (c.authorId !== ctx.userId) throw forbidden("Anda hanya dapat menghapus komentar milik sendiri.");
  await db.$transaction(async (tx) => {
    await tx.taskComment.update({ where: { id: commentId }, data: { deletedAt: new Date() } });
    await writeAudit(tx, ctx, { action: "comment.deleted", entityType: "comment", entityId: commentId, taskId: c.taskId, oldValue: { body: c.body } });
  });
}

export async function listComments(ctx: AuthContext, taskId: string, since?: Date) {
  await getVisibleTaskOrThrow(ctx, taskId);
  return db.taskComment.findMany({
    where: { taskId, deletedAt: null, ...(since ? { OR: [{ createdAt: { gt: since } }, { editedAt: { gt: since } }] } : {}) },
    include: { author: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" },
    take: 500,
  });
}

// ------------------------------ Lampiran ------------------------------

// Whitelist MIME: dokumen kantor umum + gambar. Executable/script sengaja tidak diizinkan.
export const ALLOWED_MIME: Record<string, string[]> = {
  "image/png": [".png"], "image/jpeg": [".jpg", ".jpeg"], "image/gif": [".gif"], "image/webp": [".webp"],
  "application/pdf": [".pdf"], "text/plain": [".txt", ".log"], "text/csv": [".csv"],
  "application/zip": [".zip"], "application/x-zip-compressed": [".zip"],
  "application/msword": [".doc"], "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "application/vnd.ms-excel": [".xls"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
  "application/vnd.ms-powerpoint": [".ppt"], "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
};
export const PREVIEWABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf", "text/plain"]);

// turbopackIgnore: lokasi storage ditentukan runtime (env), bukan aset build — jangan di-trace bundler.
// Diekspor: dipakai juga oleh branding.service (logo sistem).
export function storageRoot() {
  return path.resolve(/*turbopackIgnore: true*/ process.env.STORAGE_DIR ?? "./storage");
}

/** Deteksi tipe dari magic bytes untuk tipe yang paling sering dipalsukan (gambar/pdf/zip). Diekspor untuk branding.service. */
export function sniff(buf: Buffer): string | null {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buf.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (buf[0] === 0x50 && buf[1] === 0x4b) return "zip-container"; // zip & docx/xlsx/pptx
  return null;
}

export async function uploadAttachment(ctx: AuthContext, taskId: string, file: { name: string; type: string; size: number; bytes: Buffer }) {
  const task = await getVisibleTaskOrThrow(ctx, taskId);
  const isAssignee = !!(await db.taskAssignee.findFirst({ where: { taskId, userId: ctx.userId, isActive: true } }));
  if (!isAssignee && !ctx.permissions.has("task.manage")) throw forbidden("Hanya assignee atau pengelola task yang dapat mengunggah lampiran.");
  if (task.status === "SELESAI") throw forbidden("Task SELESAI tidak dapat ditambah lampiran.");

  const maxBytes = envPositiveNumber(process.env.MAX_UPLOAD_MB, 10) * 1024 * 1024;
  if (file.size <= 0 || file.size > maxBytes) throw validation(`Ukuran file maksimal ${process.env.MAX_UPLOAD_MB ?? 10} MB.`);
  const ext = path.extname(file.name).toLowerCase();
  const allowedExt = ALLOWED_MIME[file.type];
  if (!allowedExt || !allowedExt.includes(ext)) throw validation("Tipe file tidak diizinkan.");
  const sniffed = sniff(file.bytes);
  const expectsBinary = /^image\/|application\/pdf/.test(file.type);
  const expectsZip = ext === ".zip" || ext === ".docx" || ext === ".xlsx" || ext === ".pptx";
  if ((expectsBinary && sniffed !== file.type) || (expectsZip && sniffed !== "zip-container"))
    throw validation("Isi file tidak sesuai dengan tipenya.");

  // storageKey dibuat server (UUID) -> nama file user tidak pernah dipakai sebagai path (cegah path traversal).
  const now = new Date();
  const storageKey = `${ctx.orgId}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}${ext}`;
  const full = path.join(storageRoot(), storageKey);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, file.bytes, { flag: "wx" });

  return db.$transaction(async (tx) => {
    const a = await tx.taskAttachment.create({
      data: { organizationId: ctx.orgId, taskId, uploaderId: ctx.userId, originalName: path.basename(file.name).slice(0, 255), storageKey, mimeType: file.type, sizeBytes: file.size },
    });
    await writeAudit(tx, ctx, { action: "attachment.uploaded", entityType: "attachment", entityId: a.id, taskId, projectId: task.projectId, newValue: { name: a.originalName, size: a.sizeBytes, mime: a.mimeType } });
    return a;
  });
}

export async function readAttachment(ctx: AuthContext, attachmentId: string) {
  const a = await db.taskAttachment.findFirst({ where: { id: attachmentId, organizationId: ctx.orgId, deletedAt: null } });
  if (!a) throw notFound();
  await getVisibleTaskOrThrow(ctx, a.taskId); // GUARD IDOR: harus bisa melihat task-nya
  const full = path.join(/*turbopackIgnore: true*/ storageRoot(), a.storageKey);
  if (!full.startsWith(storageRoot())) throw forbidden();
  return { meta: a, bytes: await readFile(/*turbopackIgnore: true*/ full) };
}

/** Soft delete lampiran: uploader sendiri atau task.manage. File fisik dipertahankan untuk audit. */
export async function deleteAttachment(ctx: AuthContext, attachmentId: string) {
  const a = await db.taskAttachment.findFirst({ where: { id: attachmentId, organizationId: ctx.orgId, deletedAt: null } });
  if (!a) throw notFound();
  const task = await getVisibleTaskOrThrow(ctx, a.taskId);
  if (a.uploaderId !== ctx.userId && !ctx.permissions.has("task.manage")) throw forbidden();
  if (task.status === "SELESAI") throw forbidden("Lampiran task SELESAI tidak dapat dihapus.");
  await db.$transaction(async (tx) => {
    await tx.taskAttachment.update({ where: { id: attachmentId }, data: { deletedAt: new Date() } });
    await writeAudit(tx, ctx, { action: "attachment.deleted", entityType: "attachment", entityId: attachmentId, taskId: a.taskId, oldValue: { name: a.originalName } });
  });
}

// ------------------------------ Link laporan ------------------------------
// ATURAN (keputusan Boss 30 Nov 2026): link laporan OPSIONAL — membantu reviewer, TIDAK memblokir SUBMIT.

// Batas jumlah link per task: cukup untuk beberapa dokumen laporan, mencegah spam/penyalahgunaan.
const MAX_LINKS_PER_TASK = 20;

/**
 * Validasi URL link laporan.
 * GUARD keamanan: hanya http/https. URL "javascript:", "data:", "file:" dll ditolak — bila lolos, link
 * tersebut dapat mengeksekusi skrip saat diklik reviewer (XSS tersimpan).
 */
export const taskLinkSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "URL wajib diisi")
    .max(2048, "URL terlalu panjang")
    .transform((v) => (/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`)) // "drive.google.com/..." → https://
    .refine((v) => {
      try {
        const u = new URL(v);
        return (u.protocol === "https:" || u.protocol === "http:") && !!u.hostname && !u.username && !u.password;
      } catch {
        return false;
      }
    }, "URL harus diawali http:// atau https:// dan valid"),
  title: z.string().trim().max(200, "Judul maksimal 200 karakter").optional().transform((v) => v || null),
});

/** Tambah link laporan: assignee aktif atau task.manage, task belum SELESAI (sama dengan aturan lampiran). */
export async function addTaskLink(ctx: AuthContext, taskId: string, raw: z.input<typeof taskLinkSchema>) {
  const input = taskLinkSchema.parse(raw);
  const task = await getVisibleTaskOrThrow(ctx, taskId);
  const isAssignee = !!(await db.taskAssignee.findFirst({ where: { taskId, userId: ctx.userId, isActive: true } }));
  if (!isAssignee && !ctx.permissions.has("task.manage")) throw forbidden("Hanya assignee atau pengelola task yang dapat menambah link laporan.");
  if (task.status === "SELESAI") throw forbidden("Task SELESAI tidak dapat ditambah link.");
  if ((await db.taskLink.count({ where: { taskId, deletedAt: null } })) >= MAX_LINKS_PER_TASK) throw validation(`Maksimal ${MAX_LINKS_PER_TASK} link per task.`);
  return db.$transaction(async (tx) => {
    const l = await tx.taskLink.create({ data: { organizationId: ctx.orgId, taskId, createdById: ctx.userId, url: input.url, title: input.title } });
    await writeAudit(tx, ctx, { action: "link.added", entityType: "task_link", entityId: l.id, taskId, projectId: task.projectId, newValue: { url: l.url, title: l.title } });
    return l;
  });
}

/** Soft delete link: pembuat link sendiri atau task.manage; task belum SELESAI. */
export async function deleteTaskLink(ctx: AuthContext, linkId: string) {
  const l = await db.taskLink.findFirst({ where: { id: linkId, organizationId: ctx.orgId, deletedAt: null } });
  if (!l) throw notFound();
  const task = await getVisibleTaskOrThrow(ctx, l.taskId);
  if (l.createdById !== ctx.userId && !ctx.permissions.has("task.manage")) throw forbidden();
  if (task.status === "SELESAI") throw forbidden("Link pada task SELESAI tidak dapat dihapus.");
  await db.$transaction(async (tx) => {
    await tx.taskLink.update({ where: { id: linkId }, data: { deletedAt: new Date() } });
    await writeAudit(tx, ctx, { action: "link.deleted", entityType: "task_link", entityId: linkId, taskId: l.taskId, oldValue: { url: l.url, title: l.title } });
  });
}

// ------------------------------ Timeline ------------------------------

export async function taskTimeline(ctx: AuthContext, taskId: string) {
  await getVisibleTaskOrThrow(ctx, taskId);
  const logs = await db.activityLog.findMany({ where: { organizationId: ctx.orgId, taskId }, orderBy: { createdAt: "desc" }, take: 300 });
  const actorIds = [...new Set(logs.map((l) => l.actorId).filter(Boolean))] as string[];
  const actors = new Map((await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return logs.map((l) => ({ ...l, actorName: l.actorId ? actors.get(l.actorId) ?? "?" : "Sistem" }));
}
