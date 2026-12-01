# ==========================================================
# Dockerfile — image aplikasi (web) & worker (perintah berbeda, image sama).
# Build : docker build -t taskflow .
# ==========================================================
FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
# postinstall menjalankan prisma generate yang butuh DATABASE_URL (dummy, tanpa koneksi DB).
RUN DATABASE_URL="mysql://build:build@localhost:3306/build" npm ci

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NEXT_PUBLIC_* ditanam ke bundle browser SAAT BUILD (.env tidak ikut ke image karena .dockerignore),
# jadi konfigurasi web Firebase (publik, bukan secret) wajib dikirim sebagai build-arg — lihat docker-compose.yml.
ARG NEXT_PUBLIC_FIREBASE_API_KEY=""
ARG NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=""
ARG NEXT_PUBLIC_FIREBASE_PROJECT_ID=""
ARG NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=""
ARG NEXT_PUBLIC_FIREBASE_APP_ID=""
ARG NEXT_PUBLIC_FIREBASE_VAPID_KEY=""
ENV NEXT_PUBLIC_FIREBASE_API_KEY=$NEXT_PUBLIC_FIREBASE_API_KEY \
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=$NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN \
    NEXT_PUBLIC_FIREBASE_PROJECT_ID=$NEXT_PUBLIC_FIREBASE_PROJECT_ID \
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=$NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID \
    NEXT_PUBLIC_FIREBASE_APP_ID=$NEXT_PUBLIC_FIREBASE_APP_ID \
    NEXT_PUBLIC_FIREBASE_VAPID_KEY=$NEXT_PUBLIC_FIREBASE_VAPID_KEY
# DATABASE_URL dummy hanya agar `prisma generate` berjalan saat build (tidak ada koneksi DB).
RUN export DATABASE_URL="mysql://build:build@localhost:3306/build" && npx prisma generate && npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
# openssl dibutuhkan Prisma (migrate deploy) untuk mendeteksi versi libssl.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1001 app
COPY --from=build --chown=app:app /app ./
# Folder lampiran & logo dibuat milik user app: volume bernama yang di-mount di sini mewarisi kepemilikannya
# (tanpa ini volume milik root → upload gagal "permission denied").
RUN mkdir -p /app/storage && chown app:app /app/storage
USER app
EXPOSE 3000
# Migration dijalankan sebelum server start (idempotent).
CMD ["sh", "-c", "npx prisma migrate deploy && npx next start -p 3000"]
