/**
 * ==========================================================
 * MODUL       : src/server/errors.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Tipe error domain yang aman ditampilkan ke user (pesan Bahasa Indonesia).
 * DIPANGGIL   : seluruh service; src/server/action-utils.ts memetakan ke respons UI.
 * RISIKO      : Error non-AppError dianggap internal -> pesan generik (detail tidak bocor).
 * ==========================================================
 */
export type AppErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INVALID_TRANSITION"
  | "CONFIG";

export class AppError extends Error {
  constructor(
    public code: AppErrorCode,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const unauthenticated = (msg = "Sesi berakhir. Silakan login kembali.") =>
  new AppError("UNAUTHENTICATED", msg);
export const forbidden = (msg = "Anda tidak memiliki izin untuk tindakan ini.") =>
  new AppError("FORBIDDEN", msg);
export const notFound = (msg = "Data tidak ditemukan.") => new AppError("NOT_FOUND", msg);
export const validation = (msg: string, details?: Record<string, unknown>) =>
  new AppError("VALIDATION", msg, details);
export const conflict = (msg: string) => new AppError("CONFLICT", msg);
export const invalidTransition = (msg: string) => new AppError("INVALID_TRANSITION", msg);

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
