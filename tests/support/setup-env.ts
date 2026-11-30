/**
 * MODUL       : tests/support/setup-env.ts
 * KLASIFIKASI : CONFIG
 * TUJUAN      : Arahkan DATABASE_URL ke TEST_DATABASE_URL SEBELUM src/server/db.ts di-import.
 */
import "dotenv/config";

if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL belum diisi (lihat .env.example)");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.APP_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
// File uji (lampiran, logo) ditulis ke folder sementara — TIDAK ke ./storage milik aplikasi development.
// Ditimpa (bukan ||=) karena .env development biasanya sudah mengisi STORAGE_DIR.
process.env.STORAGE_DIR = process.env.TEST_STORAGE_DIR ?? `${(await import("node:os")).tmpdir()}/taskmgmt-test-storage`;
