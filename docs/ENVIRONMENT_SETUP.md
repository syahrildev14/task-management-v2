# Environment Setup

Salin `.env.example` → `.env`. Jangan commit `.env`.

## Variabel

| Variabel | Wajib | Keterangan |
|---|---|---|
| `DATABASE_URL` | ✅ | `mysql://USER:PASS@HOST:PORT/DB` |
| `SHADOW_DATABASE_URL` | dev | hanya untuk `prisma migrate dev` |
| `TEST_DATABASE_URL` | test | **database terpisah**, dikosongkan setiap integration test (dijaga: nama harus mengandung "test") |
| `AUTH_SECRET` | ✅ | secret aplikasi (32 byte acak) |
| `APP_ENCRYPTION_KEY` | ✅ | 32 byte **base64** untuk AES-256-GCM (API key AI). Mengganti nilai ini = API key tersimpan harus diisi ulang |
| `CRON_SECRET` | ✅ | ≥16 karakter, untuk `Authorization: Bearer` ke `/api/cron/*` |
| `APP_URL` | ✅ | URL publik (link di push notification) |
| `APP_TIMEZONE` | – | default `Asia/Jakarta` (jadwal per organisasi tersimpan di DB) |
| `STORAGE_DIR` | – | folder lampiran (di luar `public`), default `./storage` |
| `MAX_UPLOAD_MB` | – | default 10 |
| `DB_POOL_SIZE` | – | default 10 |
| `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`, `AI_BASE_URL` | – | fallback bila belum ada konfigurasi di `/settings/ai` |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | push | **server only** (service account Admin SDK) |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`, `NEXT_PUBLIC_FIREBASE_VAPID_KEY` | push | konfigurasi **web** (publik, bukan secret). Perubahan butuh rebuild (`next build`) |
| `SEED_SUPERADMIN_EMAIL`, `SEED_SUPERADMIN_PASSWORD`, `SEED_ORG_NAME` | prod seed | Super Admin pertama di production |
| `WORKER_PUSH_INTERVAL`, `WORKER_AUTOMATION_INTERVAL`, `WORKER_DEADLINE_INTERVAL` | – | detik (default 30 / 300 / 900) |

Membuat secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # AUTH_SECRET, APP_ENCRYPTION_KEY
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"      # CRON_SECRET
```

Halaman **Pengaturan Sistem → Status Integrasi** menunjukkan apa yang belum dikonfigurasi (tanpa menampilkan nilai).

## Menghubungkan Firebase (push notification)

1. Firebase Console → buat project → **Project settings → General → Your apps → Web app** → salin config ke `NEXT_PUBLIC_FIREBASE_*`.
2. **Project settings → Cloud Messaging → Web Push certificates → Generate key pair** → `NEXT_PUBLIC_FIREBASE_VAPID_KEY`.
3. **Project settings → Service accounts → Generate new private key** (JSON) → isi:
   * `FIREBASE_PROJECT_ID` = `project_id`
   * `FIREBASE_CLIENT_EMAIL` = `client_email`
   * `FIREBASE_PRIVATE_KEY` = `private_key` dalam satu baris dengan `\n` (contoh `"-----BEGIN PRIVATE KEY-----\nMIIE...\n-----END PRIVATE KEY-----\n"`).
4. `npm run build` ulang (variabel NEXT_PUBLIC dibaca saat build), restart web + worker.
5. User membuka **Notifikasi → Aktifkan push di perangkat ini**. Service worker dilayani di `/firebase-messaging-sw.js`.
6. Push diproses oleh worker (`npm run worker`) atau `/api/cron/push`. Status pengiriman ada di `notification_deliveries`.

Push butuh HTTPS (kecuali `localhost`). Bila Firebase belum diisi, notifikasi tetap berjalan di aplikasi (delivery = SKIPPED).

## Menghubungkan AI provider

Cara utama: login sebagai Super Admin → **Pengaturan Sistem → AI Provider → Tambah Provider** → pilih provider, model, API key, (base URL), simpan sebagai default.
Alternatif: isi `AI_PROVIDER` (`ANTHROPIC` | `OPENAI` | `GEMINI` | `OPENAI_COMPATIBLE`), `AI_MODEL`, `AI_API_KEY`, `AI_BASE_URL` di `.env`.
Lihat [AI_ASSISTANT.md](AI_ASSISTANT.md).
