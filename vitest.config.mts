/**
 * MODUL       : vitest.config.ts
 * KLASIFIKASI : CONFIG
 * TUJUAN      : Konfigurasi test. Unit test (pure domain) + integration test (MySQL TEST_DATABASE_URL).
 * RISIKO      : Integration test mengosongkan data di TEST_DATABASE_URL — jangan arahkan ke DB development.
 */
import { defineConfig } from "vitest/config";
import path from "node:path";

const root = process.cwd();

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(root, "src"),
      // "server-only" melempar error di luar React Server; di test cukup modul kosong.
      "server-only": path.resolve(root, "tests/support/empty.ts"),
    },
  },
  test: {
    environment: "node",
    setupFiles: ["tests/support/setup-env.ts"],
    globalSetup: ["tests/support/global-setup.ts"],
    // Integration test berbagi satu database -> jalankan berurutan agar tidak saling ganggu.
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 120000,
  },
});
