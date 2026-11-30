/**
 * ==========================================================
 * MODUL       : src/server/domain/task-lifecycle.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Aturan transisi status task (pure function, tanpa DB). Sumber kebenaran lifecycle:
 *               TODO -> DIKERJAKAN_AKTIF <-> DIKERJAKAN_JEDA -> REVIEW -> SELESAI (REJECT -> TODO).
 * DIPANGGIL   : task-transition.service.ts (eksekusi), UI (menampilkan tombol yang tersedia), test
 * DATA MASUK  : status saat ini + fakta (assignee? segmen terbuka? checklist lengkap?)
 * DATA KELUAR : keputusan {ok, to, segmentOp} atau alasan penolakan
 * RISIKO      : Aturan longgar = member bisa memalsukan waktu kerja / task selesai tanpa approval.
 * ==========================================================
 */
import type { TaskStatus } from "@/generated/prisma/enums";

/**
 * Flag perilaku per status. ATURAN: logika memakai flag ini, BUKAN membandingkan label tampilan.
 * Label/warna tampilan disimpan di tabel task_statuses dan boleh diganti admin.
 */
export const STATUS_FLAGS: Record<TaskStatus, { isInitial: boolean; isWorkState: boolean; isPaused: boolean; isReview: boolean; isCompleted: boolean }> = {
  TODO: { isInitial: true, isWorkState: false, isPaused: false, isReview: false, isCompleted: false },
  DIKERJAKAN_AKTIF: { isInitial: false, isWorkState: true, isPaused: false, isReview: false, isCompleted: false },
  DIKERJAKAN_JEDA: { isInitial: false, isWorkState: true, isPaused: true, isReview: false, isCompleted: false },
  REVIEW: { isInitial: false, isWorkState: false, isPaused: false, isReview: true, isCompleted: false },
  SELESAI: { isInitial: false, isWorkState: false, isPaused: false, isReview: false, isCompleted: true },
};

export const OPEN_STATUSES: TaskStatus[] = ["TODO", "DIKERJAKAN_AKTIF", "DIKERJAKAN_JEDA", "REVIEW"];

/** Aksi kerja (hanya assignee untuk dirinya sendiri) */
export type WorkAction = "START" | "HOLD" | "RESUME" | "SUBMIT";
/** Aksi approver */
export type ReviewAction = "APPROVE" | "REJECT";
/** Aksi administratif (permission task.manage, alasan wajib). Tidak pernah membuat segmen kerja. */
export type AdminAction = "ADMIN_PAUSE" | "ADMIN_RESET";
export type LifecycleAction = WorkAction | ReviewAction | AdminAction;

export type SegmentOp = "OPEN_ACTOR" | "CLOSE_ACTOR" | "CLOSE_ALL" | null;

export type TransitionFacts = {
  status: TaskStatus;
  isActorAssignee: boolean;
  actorHasOpenSegment: boolean;
  /** Jumlah segmen terbuka milik assignee LAIN (multi-assignee). */
  otherOpenSegments: number;
  checklistTotal: number;
  checklistDone: number;
  canApprove: boolean;
  canAdminister: boolean;
  isDeleted?: boolean;
};

export type TransitionDecision =
  | { ok: true; to: TaskStatus; segmentOp: SegmentOp }
  | { ok: false; reason: string };

const deny = (reason: string): TransitionDecision => ({ ok: false, reason });

/**
 * Tentukan hasil sebuah aksi. Tidak menyentuh DB — service yang mengeksekusi + mengunci baris.
 *
 * Multi-assignee (keputusan desain, lihat docs/BUSINESS_FLOW.md §Multi-assignee):
 *  - Status task bersifat tunggal. Tiap assignee punya segmen waktu sendiri.
 *  - START saat task sudah AKTIF = assignee lain "ikut bekerja" (buka segmen miliknya, status tetap).
 *  - HOLD menutup segmen milik pelaku saja; task menjadi JEDA hanya bila tidak ada segmen terbuka lain.
 *  - SUBMIT menutup SEMUA segmen terbuka.
 */
export function decideTransition(action: LifecycleAction, f: TransitionFacts): TransitionDecision {
  if (f.isDeleted) return deny("Task sudah dihapus.");
  // ATURAN 5: SELESAI permanen — tidak ada aksi apa pun yang boleh mengubahnya.
  if (STATUS_FLAGS[f.status].isCompleted) return deny("Task sudah SELESAI dan tidak dapat diubah.");

  const checklistComplete = f.checklistDone >= f.checklistTotal; // checklist kosong (0/0) = lengkap

  switch (action) {
    case "START":
      // ATURAN 9: aksi kerja hanya oleh assignee yang bersangkutan.
      if (!f.isActorAssignee) return deny("Hanya assignee yang dapat memulai task ini.");
      if (f.status === "TODO") return { ok: true, to: "DIKERJAKAN_AKTIF", segmentOp: "OPEN_ACTOR" };
      if (f.status === "DIKERJAKAN_AKTIF" && !f.actorHasOpenSegment)
        return { ok: true, to: "DIKERJAKAN_AKTIF", segmentOp: "OPEN_ACTOR" };
      if (f.status === "DIKERJAKAN_AKTIF") return deny("Anda sudah sedang mengerjakan task ini.");
      return deny("MULAI hanya dapat dilakukan dari status TODO.");

    case "HOLD":
      if (!f.isActorAssignee) return deny("Hanya assignee yang dapat menjeda task ini.");
      if (f.status !== "DIKERJAKAN_AKTIF") return deny("HOLD hanya dapat dilakukan saat task sedang dikerjakan.");
      if (!f.actorHasOpenSegment) return deny("Anda tidak sedang mengerjakan task ini.");
      return { ok: true, to: f.otherOpenSegments > 0 ? "DIKERJAKAN_AKTIF" : "DIKERJAKAN_JEDA", segmentOp: "CLOSE_ACTOR" };

    case "RESUME":
      if (!f.isActorAssignee) return deny("Hanya assignee yang dapat melanjutkan task ini.");
      if (f.status !== "DIKERJAKAN_JEDA") return deny("LANJUT hanya dapat dilakukan dari status JEDA.");
      return { ok: true, to: "DIKERJAKAN_AKTIF", segmentOp: "OPEN_ACTOR" };

    case "SUBMIT":
      if (!f.isActorAssignee) return deny("Hanya assignee yang dapat mengirim task untuk review.");
      if (!STATUS_FLAGS[f.status].isWorkState) return deny("SUBMIT hanya dapat dilakukan saat task sedang dikerjakan atau dijeda.");
      // ATURAN 7: checklist yang belum selesai menghalangi SUBMIT.
      if (!checklistComplete)
        return deny(`Checklist belum lengkap (${f.checklistDone}/${f.checklistTotal}). Selesaikan seluruh checklist sebelum submit.`);
      return { ok: true, to: "REVIEW", segmentOp: "CLOSE_ALL" };

    case "APPROVE":
      if (!f.canApprove) return deny("Anda tidak memiliki izin approve.");
      // ATURAN 6: hanya APPROVE dari REVIEW yang menghasilkan SELESAI.
      if (f.status !== "REVIEW") return deny("Hanya task berstatus REVIEW yang dapat di-approve.");
      return { ok: true, to: "SELESAI", segmentOp: null };

    case "REJECT":
      if (!f.canApprove) return deny("Anda tidak memiliki izin reject.");
      if (f.status !== "REVIEW") return deny("Hanya task berstatus REVIEW yang dapat ditolak.");
      return { ok: true, to: "TODO", segmentOp: null };

    case "ADMIN_PAUSE":
      if (!f.canAdminister) return deny("Anda tidak memiliki izin administrasi task.");
      if (f.status !== "DIKERJAKAN_AKTIF") return deny("Jeda administratif hanya untuk task yang sedang aktif.");
      return { ok: true, to: "DIKERJAKAN_JEDA", segmentOp: "CLOSE_ALL" };

    case "ADMIN_RESET":
      if (!f.canAdminister) return deny("Anda tidak memiliki izin administrasi task.");
      // ATURAN 4: REVIEW hanya bisa ditinggalkan via APPROVE/REJECT, bahkan oleh admin.
      if (!STATUS_FLAGS[f.status].isWorkState) return deny("Reset administratif hanya untuk task yang sedang dikerjakan/dijeda.");
      return { ok: true, to: "TODO", segmentOp: "CLOSE_ALL" };
  }
}

/** Tombol aksi kerja yang tersedia bagi actor (untuk UI). Validasi final tetap di server. */
export function availableWorkActions(f: TransitionFacts): WorkAction[] {
  return (["START", "HOLD", "RESUME", "SUBMIT"] as WorkAction[]).filter((a) => decideTransition(a, f).ok);
}

export const ACTION_LABELS: Record<LifecycleAction, string> = {
  START: "MULAI",
  HOLD: "HOLD",
  RESUME: "LANJUT",
  SUBMIT: "SUBMIT",
  APPROVE: "APPROVE",
  REJECT: "REJECT",
  ADMIN_PAUSE: "Jeda Administratif",
  ADMIN_RESET: "Reset ke TODO",
};
