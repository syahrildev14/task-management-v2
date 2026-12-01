# Deployment

## Opsi A — VPS (Ubuntu 22.04/24.04) dengan Nginx + PM2

```bash
# 1. Dependensi sistem
sudo apt update && sudo apt install -y nginx mysql-server git
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs
sudo npm i -g pm2

# 2. Database
sudo mysql <<'SQL'
CREATE DATABASE taskmgmt CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'taskmgmt'@'localhost' IDENTIFIED BY 'GANTI_PASSWORD_KUAT';
GRANT ALL PRIVILEGES ON taskmgmt.* TO 'taskmgmt'@'localhost';
SET GLOBAL log_bin_trust_function_creators = 1;   -- agar migration trigger bisa dibuat
FLUSH PRIVILEGES;
SQL
# Permanenkan: tambahkan `log_bin_trust_function_creators = 1` di /etc/mysql/mysql.conf.d/mysqld.cnf

# 3. Aplikasi
sudo mkdir -p /opt/taskflow && sudo chown $USER /opt/taskflow
git clone <repo> /opt/taskflow && cd /opt/taskflow
cp .env.example .env && nano .env      # NODE_ENV tidak perlu diisi di .env; PM2 mengaturnya
npm ci
npx prisma migrate deploy
NODE_ENV=production SEED_SUPERADMIN_EMAIL=admin@perusahaan.co.id SEED_SUPERADMIN_PASSWORD='Sementara123' npm run db:seed
npm run build
mkdir -p storage

# 4. Proses (web + worker)
pm2 start "npm start -- -p 3000" --name taskflow-web --env production
pm2 start "npm run worker" --name taskflow-worker
pm2 save && pm2 startup
```

### Nginx (HTTPS wajib untuk cookie Secure & push)

```nginx
server {
  server_name task.perusahaan.co.id;
  client_max_body_size 12m;            # >= MAX_UPLOAD_MB
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_read_timeout 120s;           # permintaan AI bisa lama
  }
}
```
`sudo certbot --nginx -d task.perusahaan.co.id`

### Scheduler

Pilih **salah satu**:
* **Worker** (direkomendasikan): `pm2 start "npm run worker" --name taskflow-worker`.
* **Crontab** (tanpa worker):
  ```cron
  */5 * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://task.perusahaan.co.id/api/cron/automation >/dev/null
  */15 * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://task.perusahaan.co.id/api/cron/deadlines >/dev/null
  * * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://task.perusahaan.co.id/api/cron/push >/dev/null
  0 * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://task.perusahaan.co.id/api/cron/housekeeping >/dev/null
  ```
Semua job idempotent; menjalankan worker DAN cron bersamaan tidak membuat duplikat.

### Update versi
```bash
cd /opt/taskflow && git pull && npm ci && npx prisma migrate deploy && npm run build && pm2 restart taskflow-web taskflow-worker
```

### Backup
`mysqldump --single-transaction --routines --triggers taskmgmt > backup.sql` dan folder `storage/` (lampiran).

## Opsi B — Docker Compose

```bash
cp .env.example .env    # isi secret; DATABASE_URL di-override oleh compose
export MYSQL_PASSWORD='...' MYSQL_ROOT_PASSWORD='...'
docker compose up -d --build
docker compose exec -e NODE_ENV=production -e SEED_SUPERADMIN_EMAIL=... -e SEED_SUPERADMIN_PASSWORD=... web npx prisma db seed
```
Service: `mysql` (volume `mysql-data`), `web` (port 3000, migration otomatis saat start, volume `uploads`), `worker`.
Tetap pasang reverse proxy HTTPS di depan port 3000.

## Checklist production
- [ ] HTTPS aktif (cookie `Secure`, HSTS, push notification)
- [ ] `.env` berisi secret baru (bukan dari contoh / bukan dari laptop dev), tidak di-commit
      — buat `AUTH_SECRET`, `APP_ENCRYPTION_KEY`, `CRON_SECRET` baru: `node -e "console.log(require(crypto).randomBytes(32).toString(base64))"`
      — **`APP_ENCRYPTION_KEY` jangan diganti setelah dipakai**: API key AI yang tersimpan tidak bisa didekripsi lagi.
- [ ] `COOKIE_SECURE` **kosong** (atau `true`). Nilai `false` hanya untuk presentasi via http di LAN.
- [ ] Tidak ada `.env.production.local` / `.env.local` di server (file lokal laptop untuk presentasi LAN).
      Deploy via `git clone` / Docker aman (file tersebut di-ignore git & `.dockerignore`);
      **jangan** menyalin folder proyek mentah (scp/rsync/zip) dari laptop dev — termasuk folder `.next`.
- [ ] `APP_URL` = domain HTTPS final; `APP_TIMEZONE` sesuai kantor
- [ ] Tidak ada akun demo (`NODE_ENV=production` saat seed)
- [ ] `npx prisma migrate deploy` sukses (saat ini 4 migrasi, termasuk `task_links`)
- [ ] Worker atau cron berjalan — **tanpa ini task berulang (automation) tidak dibuat & push notifikasi tidak terkirim**
- [ ] Login pertama Super Admin → ganti password → atur Jadwal Kerja, Warna Tema, Logo/Nama Sistem, Provider AI
- [ ] Backup DB + `storage/` (lampiran & logo sistem) terjadwal
- [ ] `GET /api/health` dipantau
- [ ] Docker: port web hanya `127.0.0.1:3000` (sudah default di compose) & password MySQL diisi (bukan `change-me`)

### Catatan keamanan dependency (npm audit)
`npm audit --omit=dev` melaporkan 7 temuan *high* yang **tidak dapat dieksploitasi pada konfigurasi aplikasi ini**:
* `@grpc/grpc-js` — turunan `firebase` (modul Firestore). Aplikasi hanya memakai Firebase Messaging di browser; Firestore/gRPC tidak dipakai.
* `effect` (ReDoS) — turunan CLI `prisma` (`@prisma/config`), hanya berjalan saat migrate/generate dengan input konfigurasi sendiri.
Perbaikan otomatis (`npm audit fix --force`) menurunkan Prisma ke v6 (breaking) — **jangan dijalankan**. Pantau rilis `firebase` & `prisma` berikutnya.
