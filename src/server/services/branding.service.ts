/**
 * ==========================================================
 * MODUL       : src/server/services/branding.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Identitas sistem per organisasi — LOGO & NAMA SISTEM — yang dapat diganti dari Pengaturan Sistem
 *               (tanpa rebuild/deploy).
 * DIPANGGIL   : app/(app)/layout.tsx (sidebar), app/(auth)/login/page.tsx, app/(app)/settings/page.tsx,
 *               app/api/branding/logo/route.ts (upload, reset, sajikan file)
 * MEMANGGIL   : db (system_settings key "branding"), collaboration.service (storageRoot, sniff), sharp (olah gambar), audit
 * DATA MASUK  : file gambar PNG/JPEG/WEBP ≤ 1 MB dari admin (settings.manage)
 * DATA KELUAR : { logoUrl, appName } — logoUrl = URL berversi ke /api/branding/logo (cache aman: URL berubah saat logo diganti)
 * RISIKO      : - SVG sengaja DITOLAK: SVG dapat berisi <script> → XSS bila disajikan dari origin aplikasi.
 *               - Tipe divalidasi dari ISI file (magic bytes), bukan nama/ekstensi kiriman browser.
 *               - Path file dibuat server (UUID) → nama file user tidak pernah menjadi path (cegah path traversal).
 *               - Logo bersifat PUBLIK (tampil di halaman login sebelum masuk): jangan dipakai untuk data rahasia.
 * ==========================================================
 */
import "server-only";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { z } from "zod";
import { db } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { notFound, validation } from "@/server/errors";
import { sniff, storageRoot } from "@/server/services/collaboration.service";

const BRANDING_KEY = "branding";
// Batas 1 MB: logo cukup kecil (disarankan persegi 256–512 px); mencegah halaman login lambat & storage membengkak.
export const LOGO_MAX_BYTES = 1024 * 1024;
// Tipe yang diizinkan beserta ekstensi file yang disimpan. SVG tidak termasuk (lihat RISIKO).
const LOGO_TYPES: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };

// Nama bawaan bila admin belum mengatur nama sistem.
export const DEFAULT_APP_NAME = "TaskFlow";
// Validasi nama sistem: 2–40 karakter (cukup untuk nama perusahaan/aplikasi, muat di sidebar 240 px).
export const appNameSchema = z.string().trim().min(2, "Nama sistem minimal 2 karakter").max(40, "Nama sistem maksimal 40 karakter");

const brandingSchema = z.object({
  appName: z.string().trim().min(2).max(40).nullable().default(null),
  logoKey: z.string().regex(/^branding\/[A-Za-z0-9_-]+\/[0-9a-f-]{36}\.(png|jpg|webp)$/).nullable().default(null),
  logoMime: z.enum(["image/png", "image/jpeg", "image/webp"]).nullable().default(null),
  updatedAt: z.string().nullable().default(null),
});
type Branding = z.infer<typeof brandingSchema>;

async function readBranding(orgId: string): Promise<Branding> {
  const row = await db.systemSetting.findUnique({ where: { organizationId_key: { organizationId: orgId, key: BRANDING_KEY } } });
  // GUARD: nilai rusak di DB tidak boleh menjadi path file → kembali ke default (tanpa logo).
  const parsed = brandingSchema.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : { appName: null, logoKey: null, logoMime: null, updatedAt: null };
}

/** Simpan seluruh objek branding (logo & nama SELALU ditulis bersama agar perubahan satu tidak menghapus yang lain). */
async function writeBranding(tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], ctx: AuthContext, next: Branding) {
  await tx.systemSetting.upsert({
    where: { organizationId_key: { organizationId: ctx.orgId, key: BRANDING_KEY } },
    create: { organizationId: ctx.orgId, key: BRANDING_KEY, value: next, updatedById: ctx.userId },
    update: { value: next, updatedById: ctx.userId },
  });
}

/** URL logo untuk <img>. Parameter v = versi → browser memuat ulang hanya bila logo diganti. null = pakai ikon default. */
export type BrandingView = { logoUrl: string | null; appName: string };
export const DEFAULT_BRANDING: BrandingView = { logoUrl: null, appName: DEFAULT_APP_NAME };

export async function getBranding(orgId: string): Promise<BrandingView> {
  const b = await readBranding(orgId);
  const appName = b.appName || DEFAULT_APP_NAME;
  if (!b.logoKey || !b.updatedAt) return { logoUrl: null, appName };
  return { logoUrl: `/api/branding/logo?org=${encodeURIComponent(orgId)}&v=${encodeURIComponent(Date.parse(b.updatedAt).toString(36))}`, appName };
}

/** Branding untuk halaman publik (login, judul tab) — default bila organisasi tidak dapat ditentukan (lihat getPublicOrgId). */
export async function getPublicBranding(): Promise<BrandingView> {
  const orgId = await getPublicOrgId();
  return orgId ? getBranding(orgId) : DEFAULT_BRANDING;
}

/** Ubah nama sistem (tampil di sidebar, login, judul tab browser). */
export async function updateAppName(ctx: AuthContext, raw: string) {
  requirePermission(ctx, "settings.manage");
  const appName = appNameSchema.parse(raw);
  const before = await readBranding(ctx.orgId);
  await db.$transaction(async (tx) => {
    await writeBranding(tx, ctx, { ...before, appName });
    await writeAudit(tx, ctx, { action: "settings.app_name_updated", entityType: "settings", entityId: ctx.orgId, oldValue: { appName: before.appName ?? DEFAULT_APP_NAME }, newValue: { appName } });
  });
  return appName;
}

/**
 * Organisasi untuk halaman PUBLIK (login) yang belum tahu user-nya.
 * ATURAN: sistem single-tenant-aware → bila hanya ada SATU organisasi, pakai itu; bila lebih, kembali ke default
 * (tidak menebak organisasi mana — mencegah logo/tema organisasi lain bocor ke halaman login).
 */
export async function getPublicOrgId(): Promise<string | null> {
  const orgs = await db.organization.findMany({ select: { id: true }, take: 2 });
  return orgs.length === 1 ? orgs[0].id : null;
}

// Sisi terpanjang logo tersimpan. 512 px = tajam untuk tampilan terbesar (56–80 px) di layar retina 3x,
// sekaligus memangkas file besar (mis. 2369×2676 px → ±512 px) agar halaman login ringan.
const LOGO_MAX_EDGE = 512;
// Batas piksel input (±50 MP): mencegah "decompression bomb" — file kecil yang meledak jadi gambar raksasa di memori.
const LOGO_MAX_INPUT_PIXELS = 50_000_000;

/**
 * Olah logo sebelum disimpan:
 *  1. trim  — buang tepi kosong (transparan/latar polos). KASUS NYATA 30 Nov 2026: logo Garuda hanya mengisi
 *             64% × 74% kanvas → tampak kecil di sidebar walau kotaknya sudah diperbesar.
 *  2. resize — sisi terpanjang maks LOGO_MAX_EDGE, tidak pernah diperbesar.
 *  3. encode ulang ke PNG — membuang metadata/data tersisip dari file asli (lapisan keamanan tambahan).
 * Bila trim gagal (mis. gambar polos satu warna), lanjut tanpa trim.
 */
export async function processLogo(input: Buffer): Promise<{ bytes: Buffer; width: number; height: number; trimmed: boolean }> {
  const base = () => sharp(input, { limitInputPixels: LOGO_MAX_INPUT_PIXELS }).rotate();
  let trimmed = true;
  let img = base().trim({ threshold: 10 });
  try {
    await img.clone().toBuffer();
  } catch {
    trimmed = false;
    img = base();
  }
  const { data, info } = await img.resize(LOGO_MAX_EDGE, LOGO_MAX_EDGE, { fit: "inside", withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height, trimmed };
}

/** Ukuran ikon yang boleh diminta (?size=) — daftar tetap agar endpoint publik tidak bisa dipakai membuat gambar sembarang ukuran. */
export const LOGO_ICON_SIZES = [32, 48, 180, 192, 512] as const;
export type LogoIconSize = (typeof LOGO_ICON_SIZES)[number];

/**
 * Logo sebagai ikon PERSEGI (favicon tab, apple-touch-icon, ikon manifest/PWA).
 * Logo tersimpan bisa tidak persegi (hasil trim) → di-"contain" ke kanvas persegi dengan sedikit margin.
 * `solid` = latar putih (iOS menampilkan latar transparan sebagai hitam di layar utama).
 */
export async function logoAsIcon(bytes: Buffer, size: LogoIconSize, solid = false): Promise<Buffer> {
  const pad = Math.round(size * (solid ? 0.1 : 0.04));
  const inner = size - pad * 2;
  const background = solid ? { r: 255, g: 255, b: 255, alpha: 1 } : { r: 0, g: 0, b: 0, alpha: 0 };
  const logo = await sharp(bytes, { limitInputPixels: LOGO_MAX_INPUT_PIXELS })
    .resize(inner, inner, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: logo, top: pad, left: pad }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** Simpan logo baru. File lama dihapus SETELAH DB menunjuk file baru (tidak ada momen tanpa logo). */
export async function uploadLogo(ctx: AuthContext, file: { type: string; size: number; bytes: Buffer }) {
  requirePermission(ctx, "settings.manage");
  if (file.size <= 0 || file.size > LOGO_MAX_BYTES) throw validation("Ukuran logo maksimal 1 MB.");
  const sniffed = sniff(file.bytes);
  const ext = sniffed ? LOGO_TYPES[sniffed] : undefined;
  if (!sniffed || !ext) throw validation("Format logo harus PNG, JPG, atau WEBP (SVG tidak didukung demi keamanan).");
  if (file.type && file.type !== sniffed) throw validation("Isi file tidak sesuai dengan tipenya.");

  const processed = await processLogo(file.bytes).catch(() => {
    throw validation("Gambar logo tidak dapat diproses (rusak atau terlalu besar resolusinya).");
  });
  const before = await readBranding(ctx.orgId);
  // Hasil olahan selalu PNG (lihat processLogo) → ekstensi & MIME tersimpan PNG apa pun format unggahan.
  const logoKey = `branding/${ctx.orgId}/${randomUUID()}.png`;
  const full = path.join(/*turbopackIgnore: true*/ storageRoot(), logoKey);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, processed.bytes, { flag: "wx" });

  const next: Branding = { ...before, logoKey, logoMime: "image/png", updatedAt: new Date().toISOString() };
  await db.$transaction(async (tx) => {
    await writeBranding(tx, ctx, next);
    await writeAudit(tx, ctx, { action: "settings.logo_updated", entityType: "settings", entityId: ctx.orgId, newValue: { uploadedMime: sniffed, uploadedSize: file.size, storedSize: processed.bytes.length, width: processed.width, height: processed.height, trimmed: processed.trimmed } });
  });
  if (before.logoKey) await unlink(path.join(/*turbopackIgnore: true*/ storageRoot(), before.logoKey)).catch(() => undefined);
  return getBranding(ctx.orgId);
}

/** Kembali ke logo default (ikon bawaan). */
export async function resetLogo(ctx: AuthContext) {
  requirePermission(ctx, "settings.manage");
  const before = await readBranding(ctx.orgId);
  if (!before.logoKey) return;
  await db.$transaction(async (tx) => {
    await writeBranding(tx, ctx, { ...before, logoKey: null, logoMime: null, updatedAt: new Date().toISOString() });
    await writeAudit(tx, ctx, { action: "settings.logo_reset", entityType: "settings", entityId: ctx.orgId });
  });
  await unlink(path.join(/*turbopackIgnore: true*/ storageRoot(), before.logoKey)).catch(() => undefined);
}

/** Baca file logo untuk disajikan (publik). Hanya file yang tercatat di setting organisasi — bukan path dari request. */
export async function readLogo(orgId: string) {
  const b = await readBranding(orgId);
  if (!b.logoKey || !b.logoMime) throw notFound();
  const bytes = await readFile(path.join(/*turbopackIgnore: true*/ storageRoot(), b.logoKey)).catch(() => null);
  if (!bytes) throw notFound();
  return { bytes, mime: b.logoMime };
}
