# Business Flow

## 1. Pembuatan task (3 pintu)

| Pintu | Siapa | Hasil |
|---|---|---|
| Admin membuat task | `task.manage` (+`task.assign` bila ada assignee) | task TODO, notifikasi ke assignee |
| Member mengajukan | `task.proposeOwn` | `task_proposals` PENDING (belum task aktif) → approver menyetujui (jadi task, proposer = assignee, opsi ubah estimasi/deadline/prioritas) atau menolak (alasan wajib) |
| Automation | template | task dengan `templateId + periodKey` unik |
| AI Assistant | `task.manage` | draft → KONFIRMASI → task (`source = AI`) |

## 2. Lifecycle task

```
TODO ──MULAI──▶ DIKERJAKAN_AKTIF ◀──LANJUT── DIKERJAKAN_JEDA
                    │   └──HOLD──────────────────▲
                    └──SUBMIT──┐          SUBMIT─┘
                               ▼
                            REVIEW ──APPROVE──▶ SELESAI (permanen)
                               └────REJECT (alasan wajib)──▶ TODO (rejectionCount+1)
```

* Semua transisi melalui `TaskTransitionService.transitionTask` (`src/server/services/task-transition.service.ts`),
  aturan murni di `domain/task-lifecycle.ts`.
* MULAI/HOLD/LANJUT/SUBMIT hanya oleh **assignee aktif untuk dirinya sendiri**. Admin tidak dapat memalsukan aktivitas kerja.
* SUBMIT ditolak bila checklist belum lengkap (checklist kosong boleh).
* REVIEW hanya bisa ditinggalkan via APPROVE/REJECT (juga bagi admin).
* Aksi administratif (`task.manage`, alasan wajib): **Jeda administratif** (AKTIF→JEDA) dan **Reset ke TODO** (AKTIF/JEDA→TODO). Keduanya menutup segmen terbuka (tidak menghapus) dan tidak pernah membuka segmen.
* Task SELESAI: tidak bisa diedit, dihapus, ditambah checklist/lampiran, atau ditransisikan.

### APPROVE (satu transaksi, baris task dikunci)
1. Validasi status REVIEW + izin `task.approve`.
2. Hitung realisasi menit per user dari SEMUA segmen (termasuk assignee yang sudah dilepas) dengan BusinessHoursCalculator.
3. Simpan `actualMinutes` task & per assignee, `approvedById`, `approvedAt`, `qualityRating`.
4. Hitung KPI per assignee aktif dengan konfigurasi aktif → `task_kpi_results` (menyimpan `configId`).
5. `task_approvals` + activity log + notifikasi assignee. Completion-based automation dipicu setelah respons.

### REJECT
Alasan wajib → status TODO, `rejectionCount+1`, `submittedAt` direset (on-time memakai submit terakhir), notifikasi assignee.

## 3. Time tracking & jam kerja

* MULAI/LANJUT → segmen baru (`startedAt`, `endedAt NULL`, `openKey` unik). HOLD → tutup segmen pelaku. SUBMIT/aksi admin/reassign → tutup segmen terbuka yang relevan.
* Actual time = Σ irisan segmen dengan jendela kerja (jam kerja − istirahat, bukan hari libur/akhir pekan), memakai **versi jadwal yang berlaku pada tanggal segmen**. Contoh: kerja 16:00–19:00 pada jadwal 08–17 = 60 menit.
* Jadwal: default organisasi atau khusus user; perubahan = versi baru dengan `effectiveFrom`. Timezone Asia/Jakarta.
* Tidak ada counter per menit: timer di UI hanya tampilan; nilai resmi dihitung dari timestamp.

## 4. Multi-assignee

Default 1 assignee. Bila >1: status task tetap tunggal; setiap assignee punya segmen sendiri. MULAI saat task sudah AKTIF = ikut bekerja. HOLD oleh satu orang tidak menjeda task selama assignee lain masih bekerja. Estimasi dibagi rata untuk perencanaan workload; setiap assignee mendapat **poin KPI penuh**; efisiensi KPI per assignee membandingkan realisasi miliknya dengan bagian estimasinya. Melepas assignee tidak menghapus riwayat/segmen.

## 5. Workload & Smart Distribution

* Sisa beban per task = estimasi / jumlah assignee − realisasi user (≥0). Disebar rata ke hari kerja antara max(hari ini, startDate) dan deadline; task overdue dibebankan ke hari ini; task tanpa deadline disebar ke 5 hari kerja pertama. Task REVIEW tidak dihitung beban.
* Kapasitas harian = menit jadwal × `capacityPercent`.
* Warning (threshold di Pengaturan Sistem): overload, mendekati penuh, overload harian, deadline menumpuk, overdue, task tanpa progres (jam kerja), backlog > kapasitas, jauh di atas rata-rata tim.
* Rekomendasi assignee: skor = 45% kapasitas bebas sebelum deadline, 20% (1−utilisasi), 15% skill kategori, 10% overdue, 10% riwayat on-time 90 hari (pendukung). Dilengkapi alasan. **Tidak pernah auto-assign.**
* Rebalancing: usulan pindah task TODO single-assignee dari member overload ke member dengan sisa kapasitas terbesar; admin memilih Pertahankan / Pindahkan / Tambah assignee.

## 6. Permintaan & approval

| Request | Pembuat | Pemutus | Efek bila disetujui |
|---|---|---|---|
| Pengajuan task | member (`task.proposeOwn`) | `task.approve` | jadi task |
| Perpanjangan deadline | assignee / admin (`extension.request`) | `extension.approve` | `dueDate` baru, `originalDueDate` tetap, estimasi + tambahan |
| Penyesuaian beban kerja (bantuan, pindah, deadline, kapasitas penuh) | member (task miliknya) | `workload.manage` | admin memilih perubahan; diterapkan via `setAssignees`/`updateTask` |

Keputusan diklaim atomik (`WHERE status = 'PENDING'`) → tidak bisa diputuskan dua kali. Penolakan wajib alasan.

## 7. Automation

* Strategi: **TIME_BASED** (harian / mingguan / bulanan / setiap N hari dari tanggal mulai), **CALENDAR_ANCHORED** (hari tertentu dan/atau tanggal tertentu; 31 = akhir bulan), **COMPLETION_BASED** (siklus berikutnya dibuat setelah task sebelumnya SELESAI dan jarak frekuensi terpenuhi; bila belum selesai → DEFERRED + notifikasi admin).
* Anti duplikat: `periodKey` = tanggal periode asli (atau `C-0001` untuk completion) + UNIQUE(templateId, periodKey) + cek di transaksi + tangkap P2002.
* Hari libur: SHIFT_NEXT_WORKDAY (periodKey tetap tanggal asli), SKIP, NONE.
* Catch-up: hanya periode dalam `catchUpDays` (default 7) terakhir; celah yang lebih lama dicatat SKIPPED.
* `maxActiveTasks`: bila tercapai → DEFERRED (dicoba lagi run berikutnya) + notifikasi admin (sekali).
* Task lama yang belum selesai tidak pernah dihapus. Semua hasil masuk `automation_run_logs`.
* Penjadwal: worker (`npm run worker`) atau cron eksternal ke `/api/cron/*` — bukan setInterval di browser.

## 8. KPI

Per task per assignee saat approve:
* on-time = `(submitted_at ?? approved_at) <= (original_due_date ?? due_date)`; tanpa deadline = tepat waktu.
* efisien = `actual_minutes <= estimated_minutes` (skor turun linear bila lebih).
* skor = rata-rata berbobot (on-time 35%, efisiensi 25%, kualitas 25%, revisi 15%) — **formula awal, dapat dikalibrasi**.
* poin = poin dasar × pengali prioritas (penuh untuk setiap assignee).
* Leaderboard: ranking = Σpoin × (skor rata-rata/100)^eksponen, filter periode & project.

## 9. Notifikasi

DB selalu dibuat (dalam transaksi aksi); pelaku tidak menerima notifikasi atas aksinya sendiri; `dedupeKey` mencegah ganda (pengingat deadline per task per deadline per user); preferensi in-app/push per jenis; push via antrian + retry; token FCM tidak valid dihapus otomatis.
