"use client";
/**
 * ==========================================================
 * MODUL       : src/components/tasks/task-actions.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Tombol lifecycle (MULAI/HOLD/LANJUT/SUBMIT, APPROVE/REJECT, aksi administratif).
 *               Tombol hanya ditampilkan sesuai daftar aksi dari server; server tetap memvalidasi ulang.
 * DIPANGGIL   : detail task, My Day, kartu task, Approval Center
 * MEMANGGIL   : actions/task.ts (transitionTaskAction)
 * ==========================================================
 */
import { useState } from "react";
import { CheckCircle2, Loader2, Pause, Play, RotateCcw, Send, ShieldAlert, XCircle } from "lucide-react";
import Swal from "sweetalert2";
import { Button } from "@/components/ui/button";
import { transitionTaskAction } from "@/actions/task";
import { alertError, confirmAction, promptReason, toastSuccess } from "@/lib/swal";
import type { LifecycleAction, WorkAction } from "@/server/domain/task-lifecycle";

const WORK_META: Record<WorkAction, { label: string; icon: React.ComponentType<{ className?: string }>; variant: "default" | "outline" | "secondary" }> = {
  START: { label: "MULAI", icon: Play, variant: "default" },
  RESUME: { label: "LANJUT", icon: Play, variant: "default" },
  HOLD: { label: "HOLD", icon: Pause, variant: "outline" },
  SUBMIT: { label: "SUBMIT", icon: Send, variant: "secondary" },
};

async function run(taskId: string, action: LifecycleAction, extra: { reason?: string; qualityRating?: number | null; expectedVersion?: number } = {}) {
  const r = await transitionTaskAction(taskId, { action, ...extra });
  if (!r.ok) {
    await alertError(r.error);
    return false;
  }
  return true;
}

export function WorkActionButtons({ taskId, actions, version, size = "sm", checklistOpen = 0 }: { taskId: string; actions: WorkAction[]; version?: number; size?: "sm" | "default" | "xs"; checklistOpen?: number }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!actions.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((a) => {
        const M = WORK_META[a];
        return (
          <Button
            key={a}
            size={size}
            variant={M.variant}
            disabled={!!busy}
            onClick={async () => {
              if (a === "SUBMIT") {
                const ok = await confirmAction({ title: "Kirim untuk review?", text: checklistOpen > 0 ? `Masih ada ${checklistOpen} checklist belum selesai — submit akan ditolak.` : "Timer kerja dihentikan dan task menunggu persetujuan approver.", confirmText: "SUBMIT" });
                if (!ok) return;
              }
              setBusy(a);
              const ok = await run(taskId, a, { expectedVersion: version });
              setBusy(null);
              if (ok) toastSuccess(a === "START" || a === "RESUME" ? "Timer kerja dimulai" : a === "HOLD" ? "Task dijeda" : "Task dikirim untuk review");
            }}
          >
            {busy === a ? <Loader2 className="size-3.5 animate-spin" /> : <M.icon className="size-3.5" />} {M.label}
          </Button>
        );
      })}
    </div>
  );
}

// Pilihan rating kualitas saat APPROVE ("" = tanpa rating). Teks statis → aman disisipkan ke HTML SweetAlert.
const RATINGS: [string, string][] = [["", "Tanpa rating"], ["1", "1 — Buruk"], ["2", "2 — Kurang"], ["3", "3 — Cukup"], ["4", "4 — Baik"], ["5", "5 — Sangat baik"]];

export function ReviewButtons({ taskId, code }: { taskId: string; code: string }) {
  const [busy, setBusy] = useState(false);
  async function approve() {
    const r = await Swal.fire({
      title: `Approve ${code}?`,
      html: `<p style="font-size:14px;margin-bottom:8px">Realisasi waktu & KPI akan dibekukan. Status menjadi SELESAI (permanen).</p>
        <div style="font-size:13px">Rating kualitas (opsional)</div>
        <div id="swal-rating" class="rating-group" role="radiogroup" aria-label="Rating kualitas">${RATINGS.map(([v, l]) => `<button type="button" role="radio" aria-checked="${v === "" ? "true" : "false"}" data-value="${v}" title="${l}">${v === "" ? "—" : v}</button>`).join("")}</div>
        <div id="swal-rating-label" style="font-size:12px;opacity:.7;margin-top:6px">Tanpa rating</div>`,
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "APPROVE",
      cancelButtonText: "Batal",
      confirmButtonColor: "#16a34a",
      reverseButtons: true,
      // Pengganti <select> native: tombol pilihan 1–5 (gaya di globals.css .rating-group). Nilai terpilih
      // disimpan di aria-checked; preConfirm membacanya. "" = tanpa rating → dikirim null ke server.
      didOpen: (popup) => {
        const group = popup.querySelector<HTMLElement>("#swal-rating");
        group?.addEventListener("click", (e) => {
          const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-value]");
          if (!btn) return;
          group.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
          const label = popup.querySelector("#swal-rating-label");
          if (label) label.textContent = RATINGS.find(([v]) => v === btn.dataset.value)?.[1] ?? "";
        });
      },
      preConfirm: () => document.querySelector<HTMLButtonElement>('#swal-rating button[aria-checked="true"]')?.dataset.value ?? "",
    });
    if (!r.isConfirmed) return;
    setBusy(true);
    const ok = await run(taskId, "APPROVE", { qualityRating: r.value ? Number(r.value) : null });
    setBusy(false);
    if (ok) toastSuccess(`${code} disetujui`);
  }
  async function reject() {
    const reason = await promptReason({ title: `Tolak ${code}?`, text: "Task kembali ke TODO dan assignee harus MULAI lagi.", placeholder: "Alasan penolakan (wajib)", confirmText: "REJECT", danger: true });
    if (reason === null) return;
    setBusy(true);
    const ok = await run(taskId, "REJECT", { reason });
    setBusy(false);
    if (ok) toastSuccess(`${code} ditolak`);
  }
  return (
    <div className="flex gap-2">
      <Button size="sm" className="bg-emerald-600 text-white hover:bg-emerald-700" onClick={approve} disabled={busy}><CheckCircle2 className="size-3.5" /> APPROVE</Button>
      <Button size="sm" variant="destructive" onClick={reject} disabled={busy}><XCircle className="size-3.5" /> REJECT</Button>
    </div>
  );
}

export function AdminStatusButtons({ taskId, status }: { taskId: string; status: string }) {
  const [busy, setBusy] = useState(false);
  async function act(action: "ADMIN_PAUSE" | "ADMIN_RESET") {
    const reason = await promptReason({
      title: action === "ADMIN_PAUSE" ? "Jeda administratif" : "Reset ke TODO",
      text: "Tindakan administratif tercatat di activity log. Segmen waktu kerja yang terbuka akan ditutup (tidak dihapus).",
      placeholder: "Alasan (wajib)",
      danger: action === "ADMIN_RESET",
    });
    if (reason === null) return;
    setBusy(true);
    const ok = await run(taskId, action, { reason });
    setBusy(false);
    if (ok) toastSuccess("Status diperbarui");
  }
  return (
    <div className="flex flex-wrap gap-2">
      {status === "DIKERJAKAN_AKTIF" && <Button size="xs" variant="outline" disabled={busy} onClick={() => act("ADMIN_PAUSE")}><ShieldAlert className="size-3" /> Jeda (admin)</Button>}
      <Button size="xs" variant="outline" disabled={busy} onClick={() => act("ADMIN_RESET")}><RotateCcw className="size-3" /> Reset ke TODO</Button>
    </div>
  );
}
