/**
 * ==========================================================
 * MODUL       : src/actions/task.ts
 * KLASIFIKASI : API
 * TUJUAN      : Server Action task: CRUD, lifecycle, assignment, checklist, komentar, rekomendasi.
 *               Tipis — seluruh validasi, permission, dan business logic ada di service.
 * DIPANGGIL   : komponen client di app/(app)/tasks/*, my-day, my-tasks, workload
 * MEMANGGIL   : task.service, task-transition.service, collaboration.service, workload.service, automation hook
 * RISIKO      : Menerima userId/orgId dari browser = celah. Di sini TIDAK pernah ada: identitas dari sesi.
 * ==========================================================
 */
"use server";
import { mutation, authed, serialize } from "@/server/action-utils";
import { createTask, updateTask, deleteTask, setAssignees, addChecklistItems, toggleChecklistItem, updateChecklistItem, deleteChecklistItem, upsertCategory } from "@/server/services/task.service";
import { transitionTask } from "@/server/services/task-transition.service";
import { addComment, editComment, deleteComment, deleteAttachment, addTaskLink, deleteTaskLink } from "@/server/services/collaboration.service";
import { recommendAssignees, recordRecommendationChoice } from "@/server/services/workload.service";
import { onTaskCompleted } from "@/server/services/automation.service";
import type { TaskInput, TaskUpdateInput } from "@/lib/validation/task";
import type { LifecycleAction } from "@/server/domain/task-lifecycle";
import { after } from "next/server";

export async function createTaskAction(input: TaskInput) {
  return mutation(async (ctx) => {
    const t = await createTask(ctx, input);
    return { id: t.id, code: t.code };
  }, "Task berhasil dibuat");
}

export async function updateTaskAction(taskId: string, input: TaskUpdateInput) {
  return mutation(async (ctx) => {
    await updateTask(ctx, taskId, input);
    return true;
  }, "Task diperbarui");
}

export async function deleteTaskAction(taskId: string) {
  return mutation((ctx) => deleteTask(ctx, taskId).then(() => true), "Task dihapus");
}

export async function transitionTaskAction(taskId: string, input: { action: LifecycleAction; reason?: string; qualityRating?: number | null; expectedVersion?: number }) {
  return mutation(async (ctx) => {
    const r = await transitionTask(ctx, taskId, input);
    // Completion-based automation dijalankan setelah respons (tidak memperlambat approve).
    if (input.action === "APPROVE") after(() => onTaskCompleted(r.templateId));
    return r;
  });
}

export async function setAssigneesAction(taskId: string, userIds: string[], note?: string) {
  return mutation((ctx) => setAssignees(ctx, taskId, userIds, note), "Assignee diperbarui");
}

export async function addChecklistAction(taskId: string, titles: string[]) {
  return mutation((ctx) => addChecklistItems(ctx, taskId, titles).then(() => true));
}
export async function toggleChecklistAction(itemId: string, isDone: boolean) {
  return mutation((ctx) => toggleChecklistItem(ctx, itemId, isDone).then(() => true));
}
export async function updateChecklistAction(itemId: string, title: string) {
  return mutation((ctx) => updateChecklistItem(ctx, itemId, title).then(() => true));
}
export async function deleteChecklistAction(itemId: string) {
  return mutation((ctx) => deleteChecklistItem(ctx, itemId).then(() => true));
}

export async function addCommentAction(taskId: string, body: string) {
  return mutation((ctx) => addComment(ctx, taskId, body).then((c) => c.id));
}
export async function editCommentAction(commentId: string, body: string) {
  return mutation((ctx) => editComment(ctx, commentId, body).then(() => true));
}
export async function deleteCommentAction(commentId: string) {
  return mutation((ctx) => deleteComment(ctx, commentId).then(() => true), "Komentar dihapus");
}
export async function deleteAttachmentAction(id: string) {
  return mutation((ctx) => deleteAttachment(ctx, id).then(() => true), "Lampiran dihapus");
}

/** Link laporan (opsional, sebelum SUBMIT). Validasi URL http(s) & izin di collaboration.service. */
export async function addTaskLinkAction(taskId: string, input: { url: string; title?: string }) {
  return mutation((ctx) => addTaskLink(ctx, taskId, input).then(() => true), "Link laporan ditambahkan");
}

export async function deleteTaskLinkAction(id: string) {
  return mutation((ctx) => deleteTaskLink(ctx, id).then(() => true), "Link dihapus");
}

export async function recommendAssigneesAction(input: { estimatedMinutes: number; dueDate?: string | null; categoryId?: string | null }) {
  return authed(async (ctx) =>
    serialize(await recommendAssignees(ctx, { estimatedMinutes: Math.max(1, Number(input.estimatedMinutes) || 60), dueDate: input.dueDate ? new Date(input.dueDate) : null, categoryId: input.categoryId || null })),
  );
}

export async function recordRecommendationChoiceAction(taskId: string, userId: string) {
  return authed((ctx) => recordRecommendationChoice(ctx, taskId, userId).then(() => true));
}

export async function upsertCategoryAction(input: { id?: string; name: string; color?: string }) {
  return mutation((ctx) => upsertCategory(ctx, input).then((c) => c.id), "Kategori disimpan");
}
