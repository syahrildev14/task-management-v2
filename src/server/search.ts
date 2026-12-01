/**
 * ==========================================================
 * MODUL       : src/server/search.ts
 * KLASIFIKASI : DOMAIN (utilitas query)
 * TUJUAN      : Escape kata kunci pencarian untuk filter Prisma `contains` (MySQL LIKE).
 *               Prisma + adapter MariaDB TIDAK meng-escape wildcard LIKE, sehingga kata kunci "%" atau "_"
 *               mencocokkan SEMUA baris. Helper ini membuat %, _ dan \ dicari sebagai karakter biasa.
 * DIPANGGIL   : task/project/user/automation service, ai/tools (search_users)
 * RISIKO      : Hanya untuk `contains`/`startsWith`/`endsWith` (LIKE). Jangan dipakai untuk `equals`.
 * ==========================================================
 */
export function likeSafe(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}
