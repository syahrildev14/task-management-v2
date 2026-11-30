/**
 * ==========================================================
 * MODUL       : src/server/crypto.ts
 * KLASIFIKASI : UTIL
 * TUJUAN      : Enkripsi AES-256-GCM untuk secret yang disimpan di DB (API key AI), + hash token.
 * DIPANGGIL   : ai-config.service.ts, session.ts, notification (fcm token hash)
 * DATA MASUK  : APP_ENCRYPTION_KEY (32 byte base64) dari env
 * RISIKO      : Kunci hilang/berubah = API key tersimpan tidak bisa didekripsi (harus diisi ulang).
 * ==========================================================
 */
import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { AppError } from "@/server/errors";

function getKey(): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY;
  if (!raw) throw new AppError("CONFIG", "APP_ENCRYPTION_KEY belum diisi di .env");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new AppError("CONFIG", "APP_ENCRYPTION_KEY harus 32 byte (base64)");
  return key;
}

/** Format: v1:<iv b64>:<tag b64>:<ciphertext b64>. Prefix versi memungkinkan rotasi algoritma. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}

export function decryptSecret(payload: string): string {
  const [v, iv, tag, data] = payload.split(":");
  if (v !== "v1" || !iv || !tag || !data) throw new AppError("CONFIG", "Format secret terenkripsi tidak dikenal");
  const decipher = createDecipheriv("aes-256-gcm", getKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Tampilkan 4 karakter terakhir saja, contoh: "••••••••abcd". */
export function maskSecret(plain: string | null | undefined): string | null {
  if (!plain) return null;
  return "••••••••" + plain.slice(-4);
}
