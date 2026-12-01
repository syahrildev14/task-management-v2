/**
 * MODUL       : src/lib/env-number.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Baca angka positif dari environment variable dengan aman.
 *               `Number("")` = 0 dan `Number("abc")` = NaN → tanpa helper ini, variabel yang diisi kosong di .env
 *               membuat batas upload 0 MB, pool DB 0 koneksi, atau worker berputar tanpa jeda.
 */
export function envPositiveNumber(value: string | undefined, fallback: number): number {
  const n = Number(value?.trim());
  return value?.trim() && Number.isFinite(n) && n > 0 ? n : fallback;
}
