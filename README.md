# TaskFlow — Task Management & Productivity dengan AI Assistant

> **The right task, assigned to the right person, at the right time, with measurable productivity.**

Sistem manajemen tugas berbasis kapasitas kerja karyawan: lifecycle task terkontrol, time tracking per jam kerja,
distribusi beban kerja seimbang, rekomendasi assignee, KPI, approval, automation, notifikasi (DB + Firebase FCM),
dan AI Assistant yang terhubung ke data lewat *tool calling* dengan **konfirmasi wajib** untuk setiap mutasi.

| Stack | Versi |
|---|---|
| Next.js (App Router, Server Actions, Route Handlers) | 16.4 |
| React / TypeScript | 19.3 / 5.9 |
| Tailwind CSS + shadcn/ui (radix) + Lucide | 4.3 |
| Prisma ORM (driver adapter MariaDB/MySQL) | 7.10 |
| MySQL | 8.0 |
| SweetAlert2, Recharts, React Hook Form, Zod | terbaru stabil |
| Firebase (web SDK + Admin SDK) | 13 / 14 |
| Vitest | 5 |

## Mulai cepat (development)

```bash
# 1. Install dependency (otomatis menjalankan prisma generate)
npm install

# 2. Siapkan environment
cp .env.example .env          # lalu isi DATABASE_URL, AUTH_SECRET, APP_ENCRYPTION_KEY, CRON_SECRET
                              # (cara membuat secret: docs/ENVIRONMENT_SETUP.md)

# 3. Buat database (sekali) — contoh MySQL lokal
mysql -u root -p -e "CREATE DATABASE taskmgmt CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE DATABASE taskmgmt_test; CREATE DATABASE taskmgmt_shadow;"

# 4. Migration + seed data demo
npx prisma migrate deploy
npm run db:seed

# 5. Jalankan
npm run dev                   # http://localhost:3000
npm run worker                # (terminal lain) scheduler: automation, pengingat deadline, push FCM
```

### Akun demo (HANYA development)

Password semua akun: **`Demo12345`**

| Email | Role | Catatan |
|---|---|---|
| superadmin@demo.local | Super Admin | seluruh permission |
| admin@demo.local | Administrator | semua kecuali role.manage |
| supervisor@demo.local | Kepala Tim / Supervisor | approval, workload, task |
| budi@demo.local, siti@demo.local, andi@demo.local, dewi@demo.local, rizky@demo.local, budi.h@demo.local | Member | ada dua "Budi" untuk menguji klarifikasi nama ambigu di AI |

Seed **menolak membuat akun demo** bila `NODE_ENV=production`; di production hanya dibuat 1 Super Admin dari
`SEED_SUPERADMIN_EMAIL` / `SEED_SUPERADMIN_PASSWORD` (wajib ganti password saat login pertama).

## Perintah

| Perintah | Fungsi |
|---|---|
| `npm run dev` | server development |
| `npm run build` / `npm start` | build & jalankan production |
| `npm run worker` | worker scheduler (loop); `npm run worker -- --once` sekali jalan |
| `npm test` | seluruh test (unit + integration ke `TEST_DATABASE_URL`) |
| `npm run test:unit` | unit test domain saja (tanpa DB) |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |
| `npm run smoke -- http://127.0.0.1:3000` | render seluruh halaman per role (butuh server & seed) |
| `npx prisma migrate deploy` | terapkan migration |
| `npm run db:seed` | seed data |

## Dokumentasi

| Dokumen | Isi |
|---|---|
| [docs/SYSTEM_ARCHITECTURE.md](docs/SYSTEM_ARCHITECTURE.md) | lapisan arsitektur, struktur folder, keputusan teknis |
| [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) | tabel, relasi, constraint, aturan data permanen |
| [docs/BUSINESS_FLOW.md](docs/BUSINESS_FLOW.md) | lifecycle task, time tracking, workload, approval, automation, KPI |
| [docs/AI_ASSISTANT.md](docs/AI_ASSISTANT.md) | provider, tool, alur draft → konfirmasi, keamanan AI |
| [docs/ENVIRONMENT_SETUP.md](docs/ENVIRONMENT_SETUP.md) | seluruh variabel `.env`, Firebase, AI |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | deploy VPS (Nginx + PM2/systemd), Docker Compose, cron |
| [docs/TESTING.md](docs/TESTING.md) | strategi & cakupan test |
