/**
 * MODUL       : src/lib/activity-labels.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Kalimat Bahasa Indonesia untuk kode aksi activity log (timeline & halaman activity).
 */
import { STATUS_LABEL } from "@/lib/format";

const LABELS: Record<string, string> = {
  "task.created": "membuat task",
  "task.updated": "mengubah task",
  "task.deleted": "menghapus task",
  "task.deadline_changed": "mengubah deadline",
  "task.assigned": "menetapkan assignee",
  "task.reassigned": "mengubah assignee",
  "task.start": "MULAI mengerjakan",
  "task.hold": "menjeda (HOLD)",
  "task.resume": "LANJUT mengerjakan",
  "task.submit": "SUBMIT untuk review",
  "task.approve": "APPROVE task",
  "task.reject": "REJECT task",
  "task.admin_pause": "menjeda secara administratif",
  "task.admin_reset": "mereset ke TODO (administratif)",
  "checklist.added": "menambah checklist",
  "checklist.checked": "menyelesaikan checklist",
  "checklist.unchecked": "membuka kembali checklist",
  "checklist.updated": "mengubah checklist",
  "checklist.deleted": "menghapus checklist",
  "comment.created": "menambah komentar",
  "comment.edited": "mengedit komentar",
  "comment.deleted": "menghapus komentar",
  "attachment.uploaded": "mengunggah lampiran",
  "attachment.deleted": "menghapus lampiran",
  "link.added": "menambah link laporan",
  "template.created": "membuat template automation",
  "template.updated": "mengubah template automation",
  "template.activated": "mengaktifkan template automation",
  "template.deactivated": "menonaktifkan template automation",
  "template.deleted": "menghapus template automation",
  "link.deleted": "menghapus link laporan",
  "extension.requested": "meminta perpanjangan deadline",
  "extension.approved": "menyetujui perpanjangan deadline",
  "extension.rejected": "menolak perpanjangan deadline",
  "ai.draft_executed": "menjalankan draft AI",
  "auth.login": "login",
  "settings.updated": "mengubah pengaturan sistem",
  "settings.appearance_updated": "mengubah warna tema",
};

export function describeActivity(action: string, nv?: Record<string, unknown> | null, ov?: Record<string, unknown> | null) {
  let s = LABELS[action] ?? action;
  if (nv?.status && ov?.status && nv.status !== ov.status) s += ` (${STATUS_LABEL[String(ov.status)]} → ${STATUS_LABEL[String(nv.status)]})`;
  if (nv?.reason) s += ` — "${String(nv.reason).slice(0, 120)}"`;
  if (action === "checklist.checked" || action === "checklist.unchecked") s += nv?.title ? `: ${nv.title}` : "";
  if (action === "attachment.uploaded" && nv?.name) s += `: ${nv.name}`;
  return s;
}
