# Testing

```bash
npm test             # unit + integration (butuh TEST_DATABASE_URL; migration diterapkan otomatis via `prisma migrate deploy`)
npm run test:unit    # unit saja (tanpa database)
npm run smoke -- http://127.0.0.1:3000   # render seluruh halaman per role (server jalan + seed dev)
```

Integration test **mengosongkan** seluruh tabel di `TEST_DATABASE_URL` sebelum tiap file (TRUNCATE).
Guard: ditolak bila nama database tidak mengandung `test` atau sama dengan `DATABASE_URL`.
File dijalankan berurutan (`fileParallelism: false`).

## Cakupan

| File | Yang diuji |
|---|---|
| `tests/unit/business-hours.test.ts` | kapasitas 8 jam, weekend & libur 0, 16:00–19:00 = 60 menit, istirahat, Jumat sore→Senin pagi, versioning jadwal, hari kerja berikutnya, segmen terbuka |
| `tests/unit/domain-rules.test.ts` | aturan lifecycle (semua transisi sah/tidak sah, checklist, REVIEW terkunci, SELESAI permanen, multi-assignee HOLD), formula on-time & efisiensi & poin, distribusi workload, overdue, rekomendasi, recurrence (holiday shift, SKIP, tanggal 31) |
| `tests/integration/task-lifecycle.test.ts` | MULAI/HOLD/LANJUT/SUBMIT dengan segmen nyata, checklist menolak submit, hanya assignee, **double-click MULAI → 1 segmen**, APPROVE → SELESAI + freeze + KPI, **double APPROVE bersamaan → 1 hasil**, SELESAI tidak dapat dimutasi, REJECT (alasan, count, TODO, notifikasi), multi-assignee & reassign tanpa hapus segmen, activity log immutable (trigger DB) |
| `tests/integration/ai-assistant.test.ts` | API key terenkripsi & tidak bocor (UI, log, prompt), AI menghasilkan draft tanpa membuat task, konfirmasi menjalankan, **konfirmasi hanya sekali / replay idempotent**, konfirmasi paralel → 1 eksekusi, klaim "sudah disetujui" diabaikan, member tanpa izin tidak mendapat tool mutasi, draft user lain / organisasi lain ditolak, assign lintas organisasi ditolak, pencarian tidak memuat organisasi lain |
| `tests/integration/platform.test.ts` | login valid/tidak valid (pesan seragam), user nonaktif ditolak & sesi mati, token palsu, member ditolak fungsi admin, **IDOR lintas organisasi**, member hanya melihat task sendiri, workload overload & rekomendasi, automation dibuat/tidak ganda/catch-up/holiday shift/**paralel tanpa duplikat**, batas task aktif (DEFERRED + notifikasi), notifikasi DB + dedupe + bukan untuk diri sendiri, FCM tidak terkonfigurasi tidak membatalkan task, perpanjangan deadline (original due tetap, tidak dapat diputuskan dua kali) |

Mock: AI memakai `ScriptedProvider` (via `__setTestProvider`) — tidak ada panggilan jaringan ke provider sungguhan.

## Hasil terakhir

```
Test Files  5 passed (5)
     Tests  56 passed (56)
```
Lint: 0 error 0 warning · TypeScript: 0 error · `next build`: sukses tanpa warning ·
Smoke (3 role × 33 route): 0 error, redirect akses sesuai permission.

## Belum otomatis
* Uji UI interaktif end-to-end di browser (klik tombol, SweetAlert, chart) — diverifikasi via render server; belum ada Playwright.
* Pengiriman push FCM sungguhan (butuh kredensial Firebase).
* Panggilan ke provider AI sungguhan (butuh API key).
