"use client";
/**
 * ==========================================================
 * MODUL       : src/components/shell/push-registrar.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Daftarkan token FCM browser secara otomatis HANYA bila user sudah memberi izin notifikasi
 *               sebelumnya (permintaan izin pertama dilakukan lewat tombol di /notifications).
 * DIPANGGIL   : app-shell.tsx
 * MEMANGGIL   : lib/firebase-client.ts
 * ==========================================================
 */
import { useEffect } from "react";
import { enablePush, isFirebaseWebConfigured } from "@/lib/firebase-client";

export function PushRegistrar() {
  useEffect(() => {
    if (!isFirebaseWebConfigured() || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    enablePush({ requestPermission: false }).catch(() => undefined);
  }, []);
  return null;
}
