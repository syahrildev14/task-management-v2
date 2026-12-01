# ==========================================================
# Dockerfile — image aplikasi (web) & worker (perintah berbeda, image sama).
# Build : docker build -t taskflow .
# ==========================================================
FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# DATABASE_URL dummy hanya agar `prisma generate` berjalan saat build (tidak ada koneksi DB).
RUN DATABASE_URL="mysql://build:build@localhost:3306/build" npx prisma generate && npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN useradd -m -u 1001 app
COPY --from=build --chown=app:app /app ./
# Folder lampiran & logo dibuat milik user app: volume bernama yang di-mount di sini mewarisi kepemilikannya
# (tanpa ini volume milik root → upload gagal "permission denied").
RUN mkdir -p /app/storage && chown app:app /app/storage
USER app
EXPOSE 3000
# Migration dijalankan sebelum server start (idempotent).
CMD ["sh", "-c", "npx prisma migrate deploy && npx next start -p 3000"]
