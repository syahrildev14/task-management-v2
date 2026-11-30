/**
 * ==========================================================
 * MODUL       : src/server/rate-limit.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Rate limit fixed-window berbasis tabel rate_limit_buckets (berlaku lintas instance).
 * DIPANGGIL   : auth.service.ts (login), ai/assistant.service.ts (chat), upload attachment
 * RISIKO      : Terlalu ketat = user sah terblokir; terlalu longgar = brute force / biaya AI membengkak.
 * ==========================================================
 */
import { db } from "@/server/db";
import { AppError } from "@/server/errors";

/**
 * Naikkan counter `key`. Lempar RATE_LIMITED bila melewati `limit` dalam `windowSec`.
 * SIDE EFFECT: tulis ke rate_limit_buckets. Upsert atomik (INSERT ... ON DUPLICATE) via raw SQL
 * agar dua request bersamaan tidak saling menimpa counter.
 */
export async function hitRateLimit(key: string, limit: number, windowSec: number, message?: string) {
  const now = new Date();
  const resetAt = new Date(now.getTime() + windowSec * 1000);
  await db.$executeRaw`
    INSERT INTO rate_limit_buckets (\`key\`, \`count\`, resetAt) VALUES (${key}, 1, ${resetAt})
    ON DUPLICATE KEY UPDATE
      \`count\` = IF(resetAt < ${now}, 1, \`count\` + 1),
      resetAt = IF(resetAt < ${now}, ${resetAt}, resetAt)`;
  const bucket = await db.rateLimitBucket.findUnique({ where: { key } });
  if (bucket && bucket.count > limit) {
    const waitSec = Math.max(1, Math.ceil((bucket.resetAt.getTime() - now.getTime()) / 1000));
    throw new AppError("RATE_LIMITED", message ?? `Terlalu banyak permintaan. Coba lagi dalam ${waitSec} detik.`);
  }
}

export async function resetRateLimit(key: string) {
  await db.rateLimitBucket.deleteMany({ where: { key } });
}
