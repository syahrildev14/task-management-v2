# System Architecture

## Lapisan

```
Browser (React client components, SweetAlert2, Recharts)
   │  Server Actions (src/actions/*)  ·  Route Handlers (src/app/api/*)
   ▼
Presentation   src/app/**            halaman Server Component (data diambil di server)
Application    src/actions/*         pembungkus tipis: sesi → service → ActionResult (action-utils.ts)
Business       src/server/services/* aturan bisnis, permission, transaksi, audit, notifikasi
Domain (pure)  src/server/domain/*   lifecycle, business hours, workload, KPI, recurrence — tanpa DB, diuji unit
Data Access    src/server/db.ts      Prisma 7 + adapter MariaDB (MySQL 8)
Integration    src/server/ai/*       provider LLM + tool registry + draft
               push.service.ts       Firebase Admin (FCM)  ·  lib/firebase-client.ts (web SDK)
```

Aturan: komponen UI tidak berisi business logic; setiap mutasi melewati service yang memeriksa **permission,
organization scope, validasi Zod, transaksi, dan activity log**.

## Struktur folder

```
prisma/                 schema.prisma, migrations/, seed.ts
scripts/                worker.ts (scheduler), route-smoke.ts
src/actions/            server actions (auth, task, management, ai)
src/app/(auth)/login    halaman login
src/app/(app)/...       seluruh halaman terautentikasi (layout memvalidasi sesi)
src/app/api/            attachments, comments (polling), cron/[job], health
src/app/firebase-messaging-sw.js/route.ts   service worker FCM (dibangkitkan dari env publik)
src/components/         shell (sidebar/topbar/notifikasi), tasks/*, ai/*, charts, ui/ (shadcn)
src/lib/                util client-safe: format, permissions, validation, swal, firebase-client
src/server/auth/        context (AuthContext + requirePermission), session (cookie), password
src/server/domain/      logika murni
src/server/services/    service per domain
src/server/ai/          provider.ts, config.service.ts, tools.ts, drafts.ts, assistant.service.ts
tests/unit, tests/integration, tests/support
```

## Domain → service

| Domain | Service |
|---|---|
| Authentication | `auth.service.ts`, `auth/session.ts` |
| Authorization / Role & Permission | `auth/context.ts`, `lib/permissions.ts`, `user.service.ts` (role) |
| Organization scope | `access.ts` (visibility where-clause), `organizationId` di semua query |
| User Management | `user.service.ts` |
| Project | `project.service.ts` |
| Task, Checklist, Assignment | `task.service.ts` |
| Task Lifecycle + Time Tracking | `task-transition.service.ts` + `domain/task-lifecycle.ts` |
| Work Schedule & Holiday | `schedule.service.ts` + `domain/business-hours.ts` |
| Workload / Recommendation | `workload.service.ts` + `domain/workload.ts` |
| Approval (proposal, extension, workload request) | `request.service.ts` |
| Automation | `automation.service.ts` + `domain/recurrence.ts` |
| Notification | `notification.service.ts`, `push.service.ts` |
| Activity Log | `audit.ts` (writer), `activity.service.ts` (reader) |
| KPI & Leaderboard | `kpi.service.ts` + `domain/kpi.ts` |
| Dashboard | `dashboard.service.ts` |
| AI Assistant | `server/ai/*` |
| System Settings | `settings.service.ts` |
| Scheduler | `scheduler.service.ts`, `/api/cron/[job]`, `scripts/worker.ts` |

## Keputusan teknis (dicatat sesuai instruksi)

| Keputusan | Alasan |
|---|---|
| Autentikasi custom berbasis sesi DB (token acak 32 byte, disimpan **SHA-256**, cookie httpOnly + SameSite=Lax + Secure di production) | sederhana, dapat dicabut seketika (user nonaktif / ganti password), tanpa dependency beta |
| bcrypt cost 12, lockout 5× gagal = 15 menit, rate limit login per IP (DB) | brute force & credential stuffing |
| `cacheComponents` dimatikan | semua halaman terautentikasi & dinamis; model dinamis klasik lebih sederhana dan aman |
| Status task disimpan sebagai enum spesifikasi; perilaku memakai **flag** (`STATUS_FLAGS`, tabel `task_statuses`) | logika tidak bergantung label tampilan |
| Concurrency transisi: `SELECT … FOR UPDATE` + UPDATE bersyarat `status+version` + UNIQUE `openKey` segmen | anti double-click & race condition |
| Multi-assignee: status task tunggal, segmen waktu per assignee; HOLD hanya menutup segmen pelaku; SUBMIT menutup semua | sesuai §12 dengan lifecycle tetap tunggal |
| Actual time = irisan segmen dengan jendela kerja versi jadwal yang berlaku | §9; versi jadwal = INSERT baru |
| KPI & `actual_minutes` dibekukan saat APPROVE, menyimpan `configId` | tidak berubah retroaktif |
| Activity log ditulis dalam transaksi yang sama dengan perubahan; tabel dijaga **trigger MySQL** anti UPDATE/DELETE | audit lengkap & immutable |
| Notifikasi dibuat di transaksi; push diproses antrian `notification_deliveries` (retry 1/5/15/60 menit) di worker / `after()` | FCM gagal tidak membatalkan transaksi |
| AI tanpa SDK (fetch langsung) | satu abstraksi untuk OpenAI, Anthropic, dan endpoint kompatibel (base URL bebas) |
| Ringkasan draft AI dibuat **server** dari data tervalidasi, bukan teks model | user melihat perubahan sebenarnya |
| Upload: whitelist MIME + cek magic bytes, nama file disimpan terpisah dari `storageKey` UUID, unduh lewat route ber-otorisasi dengan CSP sandbox | XSS & path traversal |
| Realtime komentar & notifikasi memakai polling 15/30 detik | cukup untuk tim kecil tanpa infrastruktur websocket |
| Permission tambahan `settings.manage` | spesifikasi tidak menyebut izin untuk System Settings |
| Proyek single-organization saat ini, tetapi `organizationId` ada di seluruh tabel bisnis & semua query | siap multi-organization |

## Keamanan (ringkas)

Permission dicek di server pada setiap service/halaman (menu hanya UX) · IDOR dicegah where-clause visibilitas
(not found, bukan forbidden) · CSRF: Server Actions memvalidasi Origin bawaan Next, route mutasi memeriksa Origin,
cookie SameSite=Lax · XSS: React escaping, tanpa `dangerouslySetInnerHTML`, CSP ketat, preview file ter-sandbox ·
SQL injection: Prisma + raw query tagged template · secret: API key AI terenkripsi AES-256-GCM, Firebase Admin key
server-only · audit log menyaring kunci sensitif (`password|token|secret|apiKey|…`) · header keamanan (CSP, XFO DENY,
nosniff, Referrer-Policy, HSTS production) · rate limit login, AI, upload · idempotency key untuk eksekusi AI.
