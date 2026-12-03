/**
 * ==========================================================
 * MODUL       : src/lib/pwa-install.ts
 * KLASIFIKASI : UTIL (client)
 * TUJUAN      : Status pemasangan PWA ("Pasang Aplikasi") sebagai external store untuk useSyncExternalStore.
 *               - "prompt"    : browser mendukung dialog install (Chrome/Edge/Samsung Internet) → tombol memicu prompt asli.
 *               - "ios"       : iPhone/iPad → tidak ada prompt; tampilkan panduan Bagikan → Tambahkan ke Layar Utama.
 *               - "manual"    : browser lain / prompt belum tersedia → panduan menu browser.
 *               - "insecure"  : bukan HTTPS/localhost → browser menolak pemasangan PWA (mis. akses http IP LAN).
 *               - "installed" : sudah berjalan sebagai aplikasi terpasang → tombol disembunyikan.
 * DIPANGGIL   : components/pwa-install-button.tsx; PWA_CAPTURE_SCRIPT di-inject root layout (<head>).
 * RISIKO      : Event `beforeinstallprompt` hanya terpicu SEKALI dan bisa terjadi sebelum React hydrate → ditangkap
 *               oleh skrip inline di <head> (PWA_CAPTURE_SCRIPT) lalu disimpan di window.__pwaPrompt.
 *               Catatan: PWA dipasang dari browser, BUKAN file .apk.
 * ==========================================================
 */

type InstallPromptEvent = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

declare global {
  interface Window {
    __pwaPrompt?: InstallPromptEvent | null;
    __pwaInstalled?: boolean;
  }
}

const CHANGE = "pwa-install-change";

/** Skrip inline (konstanta, tanpa input user) — dipasang di <head> root layout sebelum hydration. */
export const PWA_CAPTURE_SCRIPT =
  `window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__pwaPrompt=e;window.dispatchEvent(new Event("${CHANGE}"))});` +
  `window.addEventListener("appinstalled",function(){window.__pwaPrompt=null;window.__pwaInstalled=true;window.dispatchEvent(new Event("${CHANGE}"))});`;

export type InstallState = "unknown" | "installed" | "prompt" | "ios" | "manual" | "insecure";

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIos() {
  const ua = navigator.userAgent;
  // iPadOS 13+ mengaku "Macintosh" — dibedakan lewat layar sentuh.
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function getInstallState(): InstallState {
  if (window.__pwaInstalled || isStandalone()) return "installed";
  if (window.__pwaPrompt) return "prompt";
  if (!window.isSecureContext) return "insecure";
  return isIos() ? "ios" : "manual";
}

export const getServerInstallState = (): InstallState => "unknown";

export function subscribeInstallState(cb: () => void) {
  const mq = window.matchMedia("(display-mode: standalone)");
  window.addEventListener(CHANGE, cb);
  mq.addEventListener("change", cb);
  return () => {
    window.removeEventListener(CHANGE, cb);
    mq.removeEventListener("change", cb);
  };
}

/** Tampilkan dialog install asli browser. Event hanya bisa dipakai sekali → dibuang setelah dipakai. */
export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const e = window.__pwaPrompt;
  if (!e) return "unavailable";
  // Event dibuang lebih dulu: dipakai sekali saja, berhasil atau gagal.
  window.__pwaPrompt = null;
  window.dispatchEvent(new Event(CHANGE));
  try {
    await e.prompt();
    const { outcome } = await e.userChoice;
    return outcome;
  } catch {
    // GUARD: prompt() bisa ditolak browser (event kedaluwarsa, bukan dari klik user, mode headless/kebijakan) →
    // pemanggil menampilkan panduan manual alih-alih error diam-diam.
    return "unavailable";
  }
}
