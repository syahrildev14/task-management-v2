/**
 * ==========================================================
 * MODUL       : next.config.ts
 * KLASIFIKASI : CONFIG
 * TUJUAN      : Konfigurasi Next.js + security headers (CSP, anti-clickjacking, nosniff, HSTS).
 * KEPUTUSAN   : cacheComponents dimatikan — seluruh halaman terautentikasi & dinamis (lihat SYSTEM_ARCHITECTURE.md).
 * RISIKO      : CSP terlalu ketat = halaman/Firebase gagal; terlalu longgar = XSS lebih mudah dieksploitasi.
 * ==========================================================
 */
import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";
// HSTS hanya bila aplikasi memang disajikan via HTTPS. Aturan sama dengan cookieSecure() di src/server/auth/session.ts:
// COOKIE_SECURE=false (akses http di jaringan lokal/presentasi) → tanpa HSTS.
const httpsOnly = process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE.trim().toLowerCase() === "true" : isProd;

const csp = [
  "default-src 'self'",
  // 'unsafe-inline' dibutuhkan skrip hydration Next tanpa nonce; 'unsafe-eval' hanya di development (React DevTools/HMR).
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // Firebase Messaging (registrasi token) memakai domain googleapis.
  "connect-src 'self' https://*.googleapis.com https://fcmregistrations.googleapis.com https://firebaseinstallations.googleapis.com" + (isProd ? "" : " ws: wss:"),
  "worker-src 'self'",
  "frame-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

// CSP khusus service worker /firebase-messaging-sw.js (SDK compat dimuat via importScripts dari gstatic).
const swCsp = [
  "default-src 'self'",
  "script-src 'self' https://www.gstatic.com",
  "connect-src 'self' https://*.googleapis.com https://fcmregistrations.googleapis.com https://firebaseinstallations.googleapis.com",
  "img-src 'self' data:",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ...(httpsOnly ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // firebase-admin & driver DB dipakai sebagai paket Node (tidak di-bundle).
  // sharp: modul native (pemrosesan logo di branding.service) — dimuat dari node_modules, tidak di-bundle.
  serverExternalPackages: ["firebase-admin", "mariadb", "@prisma/adapter-mariadb", "sharp"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      // Semua path KECUALI service worker FCM: header Next.js menimpa header dari route handler, sehingga
      // CSP global (script-src 'self') akan memblokir importScripts SDK Firebase dari www.gstatic.com
      // dan push saat website ditutup tidak pernah tampil.
      { source: "/:path((?!firebase-messaging-sw\\.js$).*)", headers: securityHeaders },
      {
        source: "/firebase-messaging-sw.js",
        headers: [
          ...securityHeaders.filter((h) => h.key !== "Content-Security-Policy"),
          { key: "Content-Security-Policy", value: swCsp },
        ],
      },
    ];
  },
};

export default nextConfig;
