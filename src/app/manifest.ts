/**
 * ==========================================================
 * MODUL       : src/app/manifest.ts
 * KLASIFIKASI : CONFIG
 * TUJUAN      : Web App Manifest (/manifest.webmanifest) agar aplikasi bisa dipasang ("Add to Home Screen").
 *               Wajib untuk push notification di iPhone/iPad (iOS 16.4+ hanya mengizinkan push untuk web app
 *               yang dipasang ke layar utama) dan membuat ikon notifikasi di Android lebih rapi.
 * DIPANGGIL   : Next.js (metadata route) — otomatis ditautkan di <head>; path publik di src/proxy.ts.
 * ==========================================================
 */
import type { MetadataRoute } from "next";
import { DEFAULT_APP_NAME, getPublicBranding } from "@/server/services/branding.service";

export const dynamic = "force-dynamic";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  let name = DEFAULT_APP_NAME;
  let logoUrl: string | null = null;
  try {
    ({ appName: name, logoUrl } = await getPublicBranding());
  } catch { /* pakai nama & ikon bawaan */ }
  // Ikon = logo sistem bila ada (versi persegi dari /api/branding/logo), selain itu ikon bawaan di public/.
  const icons: MetadataRoute.Manifest["icons"] = logoUrl
    ? [
        { src: `${logoUrl}&size=192`, sizes: "192x192", type: "image/png", purpose: "any" },
        // Tanpa varian "maskable": logo bebas bentuk bisa terpotong masker lingkaran Android.
        { src: `${logoUrl}&size=512`, sizes: "512x512", type: "image/png", purpose: "any" },
      ]
    : [
        { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ];
  return {
    name,
    // Label di bawah ikon layar utama: nama penuh bila pendek, selain itu kata pertama (bukan potongan acak).
    short_name: name.length <= 12 ? name : name.split(/\s+/)[0].slice(0, 12),
    description: "Task management berbasis produktivitas karyawan dengan AI Assistant",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#4f46e5",
    icons,
  };
}
