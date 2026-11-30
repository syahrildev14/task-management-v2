/**
 * ==========================================================
 * MODUL       : prisma.config.ts
 * KLASIFIKASI : CONFIG
 * TUJUAN      : Konfigurasi Prisma CLI v7 (lokasi schema, migration, seed, koneksi).
 * DIPANGGIL   : prisma migrate / generate / db seed
 * RISIKO      : URL salah = migration jalan di database yang salah.
 * ==========================================================
 */
import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: env("DATABASE_URL"),
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
