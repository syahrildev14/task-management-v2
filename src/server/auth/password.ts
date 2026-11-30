/**
 * ==========================================================
 * MODUL       : src/server/auth/password.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Hash & verifikasi password (bcrypt) + kebijakan kekuatan password.
 * DIPANGGIL   : auth.service.ts, user.service.ts, prisma/seed.ts
 * RISIKO      : Cost terlalu rendah = mudah di-brute-force bila DB bocor.
 * ==========================================================
 */
import bcrypt from "bcryptjs";
import { z } from "zod";

// 12 = rekomendasi OWASP saat ini untuk bcrypt (~250ms/hash). Lebih tinggi memperlambat login.
const BCRYPT_COST = 12;

export const passwordPolicy = z
  .string()
  .min(8, "Password minimal 8 karakter")
  .max(128, "Password maksimal 128 karakter")
  .regex(/[A-Za-z]/, "Password harus mengandung huruf")
  .regex(/[0-9]/, "Password harus mengandung angka");

export function hashPassword(plain: string) {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export function verifyPassword(plain: string, hash: string) {
  return bcrypt.compare(plain, hash);
}

// Hash dummy untuk menyamakan waktu respons saat email tidak terdaftar (mencegah user enumeration).
// Nilai = bcrypt (cost 12) dari string acak yang tidak dipakai di mana pun.
export const DUMMY_HASH = "$2b$12$vazoIDoSL31cqoiPx8Abo.7gVSDznJljJlz8uSVeSf4Rh03M50Iiu";
