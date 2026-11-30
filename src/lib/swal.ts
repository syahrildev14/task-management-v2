/**
 * ==========================================================
 * MODUL       : src/lib/swal.ts
 * KLASIFIKASI : UI
 * TUJUAN      : Pembungkus SweetAlert2 yang konsisten (konfirmasi, sukses, error, input alasan).
 *               Pengganti window.alert/confirm (dilarang dipakai).
 * DIPANGGIL   : komponen client yang melakukan mutasi
 * RISIKO      : Konfirmasi di browser hanya UX — validasi & otorisasi tetap di server.
 * ==========================================================
 */
"use client";
import Swal, { type SweetAlertIcon } from "sweetalert2";

// ---------------------------------------------------------------------------
// INTEROP SweetAlert2 × Dialog/Sheet Radix
// MASALAH : popup swal dipasang di <body>, DI LUAR Dialog Radix yang sedang terbuka. Radix menganggap
//           klik/fokus pada popup sebagai "di luar dialog" → dialog ditutup & fokus direbut kembali,
//           sehingga konfirmasi dari dalam dialog (mis. "Simpan Versi" jadwal) tidak pernah tereksekusi.
// SOLUSI  : (1) CSS pointer-events (globals.css), (2) DialogContent/SheetContent memakai
//           `swalLayerGuard` agar tidak menutup diri, (3) guard fokus di bawah ini selama popup terbuka.
// ---------------------------------------------------------------------------

/** true bila target event berada di dalam popup SweetAlert. Dipakai oleh components/ui/dialog.tsx & sheet.tsx. */
export function isInsideSwal(target: EventTarget | null | undefined): boolean {
  return typeof Element !== "undefined" && target instanceof Element && !!target.closest(".swal2-container");
}

type OutsideEvent = { target: EventTarget | null; preventDefault(): void };
type GuardProps = {
  onPointerDownOutside?: (e: never) => void;
  onInteractOutside?: (e: never) => void;
  onFocusOutside?: (e: never) => void;
  onEscapeKeyDown?: (e: KeyboardEvent) => void;
};

/**
 * Handler Radix yang MENCEGAH dialog tertutup saat pengguna berinteraksi dengan popup swal.
 * Handler milik pemanggil (props) tetap dijalankan setelahnya.
 * ESC: bila swal terlihat, ESC hanya menutup swal (ditangani swal sendiri), bukan dialog di belakangnya.
 */
export function swalLayerGuard<P extends GuardProps>(props: P) {
  const wrap = (own?: (e: never) => void) => (e: OutsideEvent) => {
    if (isInsideSwal(e.target)) e.preventDefault();
    own?.(e as never);
  };
  return {
    onPointerDownOutside: wrap(props.onPointerDownOutside),
    onInteractOutside: wrap(props.onInteractOutside),
    onFocusOutside: wrap(props.onFocusOutside),
    onEscapeKeyDown: (e: KeyboardEvent) => {
      if (Swal.isVisible()) e.preventDefault();
      props.onEscapeKeyDown?.(e);
    },
  };
}

// FocusScope Radix mendengarkan focusin/focusout di `document` (fase bubble) dan merebut fokus kembali
// ke dialog → tombol/textarea swal tidak bisa difokus (promptReason tidak bisa diketik).
// Listener fase CAPTURE di window berjalan lebih dulu dan menghentikan HANYA event yang melibatkan popup swal.
const stopSwalFocusEvent = (e: FocusEvent) => {
  if (isInsideSwal(e.target) || isInsideSwal(e.relatedTarget)) e.stopImmediatePropagation();
};
function installFocusGuard() {
  window.addEventListener("focusin", stopSwalFocusEvent, true);
  window.addEventListener("focusout", stopSwalFocusEvent, true);
}
function removeFocusGuard() {
  window.removeEventListener("focusin", stopSwalFocusEvent, true);
  window.removeEventListener("focusout", stopSwalFocusEvent, true);
}

// Warna tombol konfirmasi mengikuti CSS variable tema (--primary), sehingga ikut berubah saat
// admin mengganti Warna Tema (lib/theme-colors.ts). Merah destruktif sengaja tetap (makna bahaya).
const PRIMARY = "var(--primary)";
const base = Swal.mixin({
  customClass: { popup: "swal-themed" },
  didOpen: installFocusGuard,
  didDestroy: removeFocusGuard,
  buttonsStyling: true,
  confirmButtonColor: PRIMARY,
  cancelButtonColor: "#64748b",
  reverseButtons: true,
});

export async function confirmAction(opts: { title: string; text?: string; html?: string; confirmText?: string; danger?: boolean; icon?: SweetAlertIcon }) {
  const r = await base.fire({
    title: opts.title,
    text: opts.text,
    html: opts.html,
    icon: opts.icon ?? (opts.danger ? "warning" : "question"),
    showCancelButton: true,
    confirmButtonText: opts.confirmText ?? "Ya, lanjutkan",
    cancelButtonText: "Batal",
    confirmButtonColor: opts.danger ? "#dc2626" : PRIMARY,
    focusCancel: !!opts.danger,
  });
  return r.isConfirmed;
}

/** Minta alasan wajib (penolakan, tindakan admin). @returns null bila dibatalkan. */
export async function promptReason(opts: { title: string; text?: string; placeholder?: string; confirmText?: string; required?: boolean; danger?: boolean }) {
  const r = await base.fire({
    title: opts.title,
    text: opts.text,
    input: "textarea",
    inputPlaceholder: opts.placeholder ?? "Tulis alasan…",
    inputAttributes: { maxlength: "2000" },
    showCancelButton: true,
    confirmButtonText: opts.confirmText ?? "Kirim",
    cancelButtonText: "Batal",
    confirmButtonColor: opts.danger ? "#dc2626" : PRIMARY,
    inputValidator: (v) => (opts.required !== false && !v?.trim() ? "Alasan wajib diisi" : undefined),
  });
  return r.isConfirmed ? String(r.value ?? "").trim() : null;
}

export function toastSuccess(title: string) {
  return Swal.fire({ toast: true, position: "top-end", icon: "success", title, showConfirmButton: false, timer: 2500, timerProgressBar: true });
}

export function alertError(message: string, title = "Gagal") {
  return base.fire({ icon: "error", title, text: message, confirmButtonText: "Tutup" });
}

export function alertInfo(title: string, text?: string, icon: SweetAlertIcon = "info") {
  return base.fire({ icon, title, text, confirmButtonText: "OK" });
}

export type ActionResult<T = unknown> = { ok: true; data: T; message?: string } | { ok: false; error: string; code?: string; fieldErrors?: Record<string, string[]> };

/**
 * Jalankan server action lalu tampilkan feedback standar.
 * @returns data bila sukses, undefined bila gagal (error sudah ditampilkan).
 */
export async function runWithFeedback<T>(fn: () => Promise<ActionResult<T>>, successMsg?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    if (!r.ok) {
      await alertError(r.error);
      return undefined;
    }
    if (successMsg || r.message) void toastSuccess(successMsg ?? r.message!);
    return r.data;
  } catch {
    await alertError("Terjadi kesalahan jaringan. Periksa koneksi lalu coba lagi.");
    return undefined;
  }
}
