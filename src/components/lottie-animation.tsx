"use client";
/**
 * ==========================================================
 * MODUL       : src/components/lottie-animation.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Pemutar animasi Lottie (JSON dari After Effects) yang ringan & aman, dipakai sebagai dekorasi
 *               di halaman login dan bagian bawah sidebar.
 * DIPANGGIL   : app/(auth)/login/page.tsx, components/shell/app-shell.tsx
 * MEMANGGIL   : lottie-web (build "light"), fetch file statis di /public/assets
 * DATA MASUK  : URL file JSON Lottie (BRAND_ANIMATION_SRC)
 * DATA KELUAR : elemen <svg> animasi di dalam container
 * RISIKO      : - Build "light" sengaja dipakai: TIDAK mengeksekusi "expressions" (kode JS di dalam file animasi),
 *                 jadi file JSON tidak bisa menjalankan skrip & tetap lolos CSP (tanpa eval).
 *                 SUMBER keputusan: inspeksi file 30 Nov 2026 → expressions: false, tanpa gambar eksternal.
 *               - Animasi berjalan terus memakan CPU → dijeda saat tidak terlihat / tab disembunyikan,
 *                 dan berhenti di satu frame bila pengguna mengaktifkan "kurangi gerakan" (prefers-reduced-motion).
 * ==========================================================
 */
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/** Animasi brand. File diletakkan Boss di public/assets (nama mengandung spasi → di-encode untuk URL). */
export const BRAND_ANIMATION_SRC = `/assets/${encodeURIComponent("Data analytics techniques.json")}`;
/** Rasio asli animasi (w × h dari file: 1080 × 594) — dipakai agar ruang tersedia sebelum animasi dimuat (tanpa layout shift). */
export const BRAND_ANIMATION_RATIO = "1080 / 594";

// Cache per URL: login & sidebar (atau beberapa instance) hanya mengunduh file 500 KB satu kali per halaman.
const dataCache = new Map<string, Promise<unknown>>();
function loadData(src: string) {
  let p = dataCache.get(src);
  if (!p) {
    p = fetch(src, { cache: "force-cache" }).then((r) => {
      if (!r.ok) throw new Error(`Animasi tidak ditemukan (${r.status})`);
      return r.json();
    });
    // Gagal → hapus dari cache agar percobaan berikutnya bisa mengulang.
    p.catch(() => dataCache.delete(src));
    dataCache.set(src, p);
  }
  return p;
}

export function LottieAnimation({ src = BRAND_ANIMATION_SRC, ratio = BRAND_ANIMATION_RATIO, className }: { src?: string; ratio?: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let disposed = false;
    let anim: { play(): void; pause(): void; destroy(): void; goToAndStop(v: number, isFrame?: boolean): void; totalFrames: number } | null = null;
    let visible = true;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sync = () => {
      if (!anim || reduceMotion) return;
      if (visible && document.visibilityState === "visible") anim.play();
      else anim.pause();
    };

    (async () => {
      try {
        const [{ default: lottie }, data] = await Promise.all([import("lottie-web/build/player/lottie_light"), loadData(src)]);
        if (disposed) return;
        anim = lottie.loadAnimation({
          container: el,
          renderer: "svg",
          loop: true,
          autoplay: false,
          // lottie-web MEMODIFIKASI objek animationData → setiap instance butuh salinan sendiri dari data cache.
          animationData: structuredClone(data),
          rendererSettings: { preserveAspectRatio: "xMidYMid meet", progressiveLoad: true },
        });
        if (reduceMotion) anim.goToAndStop(Math.floor(anim.totalFrames / 2), true);
        else sync();
      } catch (e) {
        // Animasi hanya dekorasi: bila gagal dimuat, area dibiarkan kosong tanpa mengganggu halaman.
        // Di development tetap dilaporkan ke console agar kegagalan tidak tersembunyi.
        if (process.env.NODE_ENV !== "production") console.warn("[LottieAnimation] gagal memuat animasi:", e);
      }
    })();

    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); });
    io.observe(el);
    document.addEventListener("visibilitychange", sync);
    return () => {
      disposed = true;
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
      anim?.destroy();
    };
  }, [src]);

  // Dekoratif → disembunyikan dari pembaca layar.
  return <div ref={ref} aria-hidden="true" className={cn("pointer-events-none w-full select-none", className)} style={{ aspectRatio: ratio }} />;
}
