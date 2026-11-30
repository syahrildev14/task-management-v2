/**
 * MODUL       : tests/support/global-setup.ts
 * KLASIFIKASI : CONFIG
 * TUJUAN      : Terapkan migration (non-destruktif, `migrate deploy`) ke database test sebelum test berjalan.
 */
import "dotenv/config";
import { execSync } from "node:child_process";

export default function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL belum diisi");
  if (url === process.env.DATABASE_URL) throw new Error("TEST_DATABASE_URL tidak boleh sama dengan DATABASE_URL");
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: { ...process.env, DATABASE_URL: url } });
}
