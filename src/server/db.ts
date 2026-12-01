/**
 * ==========================================================
 * MODUL       : src/server/db.ts
 * KLASIFIKASI : DATA
 * TUJUAN      : Satu instance PrismaClient (MySQL via driver adapter mariadb) untuk seluruh server.
 * DIPANGGIL   : seluruh service di src/server/services/*, scripts/worker.ts, test
 * MEMANGGIL   : @prisma/adapter-mariadb, src/generated/prisma
 * DATA MASUK  : process.env.DATABASE_URL
 * RISIKO      : Instance ganda saat hot-reload = koneksi MySQL habis ("Too many connections").
 * ==========================================================
 */
import { envPositiveNumber } from "@/lib/env-number";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient, Prisma } from "@/generated/prisma/client";

function createClient() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL belum diisi. Lihat .env.example / docs/ENVIRONMENT_SETUP.md");
  }
  const parsed = new URL(url);
  // WORKAROUND: driver mariadb butuh allowPublicKeyRetrieval untuk auth caching_sha2_password
  // (default MySQL 8) bila koneksi tanpa TLS. Tanpa ini login DB gagal "RSA public key is not available".
  const adapter = new PrismaMariaDb({
    host: parsed.hostname,
    port: Number(parsed.port || 3306),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: parsed.pathname.replace(/^\//, ""),
    // 10 = cukup untuk tim ±10-50 user; naikkan via DB_POOL_SIZE bila perlu.
    connectionLimit: envPositiveNumber(process.env.DB_POOL_SIZE, 10),
    allowPublicKeyRetrieval: true,
    // Simpan & baca DATETIME sebagai UTC. Konversi ke WIB hanya di lapisan tampilan.
    timezone: "Z",
  });
  return new PrismaClient({ adapter });
}

type DbClient = ReturnType<typeof createClient>;

const globalForDb = globalThis as unknown as { __db?: DbClient };

export const db: DbClient = globalForDb.__db ?? createClient();
if (process.env.NODE_ENV !== "production") globalForDb.__db = db;

/** Client transaksi interaktif (`db.$transaction(async (tx) => ...)`). */
export type Tx = Prisma.TransactionClient;
/** Fungsi service menerima db global atau tx agar bisa digabung dalam satu transaksi. */
export type DbOrTx = DbClient | Tx;

export { Prisma };
