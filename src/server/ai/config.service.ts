/**
 * ==========================================================
 * MODUL       : src/server/ai/config.service.ts
 * KLASIFIKASI : DOMAIN
 * TUJUAN      : Kelola konfigurasi provider AI per organisasi. API key dienkripsi (AES-256-GCM) dan
 *               HANYA dikembalikan ke UI dalam bentuk mask ("••••abcd").
 * DIPANGGIL   : halaman /settings/ai, ai/assistant.service.ts
 * MEMANGGIL   : db, crypto.ts, audit
 * RISIKO      : Mengembalikan apiKeyEncrypted/plain ke client = kebocoran secret.
 * ==========================================================
 */
import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { requirePermission, type AuthContext } from "@/server/auth/context";
import { writeAudit } from "@/server/audit";
import { decryptSecret, encryptSecret, maskSecret } from "@/server/crypto";
import { notFound, validation } from "@/server/errors";
import { listProviderModels, type ProviderCredentials } from "@/server/ai/provider";

// SUMBER : enum AiProvider di prisma/schema.prisma (GEMINI ditambah migration 20261129000002).
// DIPAKAI: validasi form /settings/ai & fallback env AI_PROVIDER.
export const AI_PROVIDERS = ["OPENAI", "ANTHROPIC", "OPENAI_COMPATIBLE", "GEMINI"] as const;

export const aiConfigSchema = z.object({
  name: z.string().trim().min(2).max(100),
  provider: z.enum(AI_PROVIDERS),
  model: z.string().trim().min(1).max(120),
  // Kosong saat edit = pertahankan key lama.
  apiKey: z.string().trim().max(500).optional(),
  baseUrl: z.string().trim().url("Base URL tidak valid").max(255).optional().nullable().or(z.literal("").transform(() => null)),
  temperature: z.coerce.number().min(0).max(2).default(0.2),
  maxTokens: z.coerce.number().int().min(256).max(32000).default(2048),
  isActive: z.boolean().default(true),
  isDefault: z.boolean().default(true),
});

/** Bentuk aman untuk UI: tanpa apiKeyEncrypted. */
export async function listAiConfigs(ctx: AuthContext) {
  requirePermission(ctx, "aiassistant.manage");
  const rows = await db.aiProviderConfig.findMany({ where: { organizationId: ctx.orgId }, orderBy: { createdAt: "asc" } });
  return rows.map(({ apiKeyEncrypted, ...r }) => {
    let masked: string | null = null;
    try { masked = apiKeyEncrypted ? maskSecret(decryptSecret(apiKeyEncrypted)) : null; } catch { masked = "(tidak dapat didekripsi — isi ulang)"; }
    return { ...r, apiKeyMasked: masked };
  });
}

export async function saveAiConfig(ctx: AuthContext, id: string | null, raw: z.input<typeof aiConfigSchema>) {
  requirePermission(ctx, "aiassistant.manage");
  const input = aiConfigSchema.parse(raw);
  if (input.provider === "OPENAI_COMPATIBLE" && !input.baseUrl) throw validation("Base URL wajib untuk provider OpenAI-compatible.");
  if (!id && !input.apiKey && input.provider !== "OPENAI_COMPATIBLE") throw validation("API key wajib diisi.");
  return db.$transaction(async (tx) => {
    if (input.isDefault) await tx.aiProviderConfig.updateMany({ where: { organizationId: ctx.orgId }, data: { isDefault: false } });
    const data = {
      name: input.name, provider: input.provider, model: input.model, baseUrl: input.baseUrl ?? null,
      temperature: input.temperature, maxTokens: input.maxTokens, isActive: input.isActive, isDefault: input.isDefault,
      ...(input.apiKey ? { apiKeyEncrypted: encryptSecret(input.apiKey) } : {}),
    };
    let row;
    if (id) {
      if (!(await tx.aiProviderConfig.findFirst({ where: { id, organizationId: ctx.orgId } }))) throw notFound();
      row = await tx.aiProviderConfig.update({ where: { id }, data });
    } else row = await tx.aiProviderConfig.create({ data: { ...data, organizationId: ctx.orgId } });
    // Audit TANPA api key (hanya penanda apakah key diganti).
    await writeAudit(tx, ctx, { action: id ? "ai.config_updated" : "ai.config_created", entityType: "ai_provider_config", entityId: row.id, newValue: { ...input, apiKey: undefined, apiKeyChanged: !!input.apiKey } });
    return row.id;
  });
}

export async function deleteAiConfig(ctx: AuthContext, id: string) {
  requirePermission(ctx, "aiassistant.manage");
  const row = await db.aiProviderConfig.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!row) throw notFound();
  await db.$transaction(async (tx) => {
    await tx.aiProviderConfig.delete({ where: { id } });
    await writeAudit(tx, ctx, { action: "ai.config_deleted", entityType: "ai_provider_config", entityId: id, oldValue: { name: row.name, provider: row.provider, model: row.model } });
  });
}

/**
 * Ambil daftar model dari provider untuk dropdown di form /settings/ai (mis. combo di 9router).
 * KEY : dari input bila diisi; bila kosong & `configId` diberikan → key tersimpan milik konfigurasi tsb
 *       (didekripsi di server, TIDAK pernah dikembalikan ke browser — yang kembali hanya daftar id model).
 * KEAMANAN: hanya aiassistant.manage. Request keluar ke base URL yang diisi admin — risiko sama dengan chat AI
 *       yang memang sudah memanggil URL tersebut; baseUrl tetap divalidasi sebagai URL http(s).
 */
export async function listAvailableModels(ctx: AuthContext, raw: { configId?: string | null; provider: string; baseUrl?: string | null; apiKey?: string }) {
  requirePermission(ctx, "aiassistant.manage");
  const input = z
    .object({
      configId: z.string().optional().nullable(),
      provider: z.enum(AI_PROVIDERS),
      baseUrl: z.string().trim().url("Base URL tidak valid").regex(/^https?:\/\//i, "Base URL harus http(s)").max(255).optional().nullable().or(z.literal("").transform(() => null)),
      apiKey: z.string().trim().max(500).optional(),
    })
    .parse(raw);
  let apiKey = input.apiKey || null;
  if (!apiKey && input.configId) {
    // GUARD IDOR: key hanya diambil dari konfigurasi milik organisasi user.
    const row = await db.aiProviderConfig.findFirst({ where: { id: input.configId, organizationId: ctx.orgId }, select: { apiKeyEncrypted: true } });
    if (!row) throw notFound();
    apiKey = row.apiKeyEncrypted ? decryptSecret(row.apiKeyEncrypted) : null;
  }
  if (!apiKey && input.provider !== "OPENAI_COMPATIBLE") throw validation("Isi API key terlebih dahulu untuk mengambil daftar model.");
  return listProviderModels({ provider: input.provider, baseUrl: input.baseUrl ?? null, apiKey });
}

export type ResolvedAiConfig =ProviderCredentials & { temperature: number; maxTokens: number; source: "database" | "env" };

/**
 * Konfigurasi aktif: default organisasi di DB, fallback variabel env AI_*.
 * @returns null bila belum dikonfigurasi sama sekali.
 */
export async function resolveAiConfig(orgId: string): Promise<ResolvedAiConfig | null> {
  const row = await db.aiProviderConfig.findFirst({ where: { organizationId: orgId, isActive: true }, orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }] });
  if (row) {
    return {
      provider: row.provider, model: row.model, baseUrl: row.baseUrl,
      apiKey: row.apiKeyEncrypted ? decryptSecret(row.apiKeyEncrypted) : null,
      temperature: row.temperature, maxTokens: row.maxTokens, source: "database",
    };
  }
  const p = process.env.AI_PROVIDER as ProviderCredentials["provider"] | undefined;
  if (p && (AI_PROVIDERS as readonly string[]).includes(p) && process.env.AI_MODEL) {
    return { provider: p, model: process.env.AI_MODEL, apiKey: process.env.AI_API_KEY || null, baseUrl: process.env.AI_BASE_URL || null, temperature: 0.2, maxTokens: 2048, source: "env" };
  }
  return null;
}

/** Status ringkas untuk UI (tanpa secret). */
export async function aiStatus(orgId: string) {
  const c = await resolveAiConfig(orgId).catch(() => null);
  return c ? { configured: true, provider: c.provider, model: c.model, source: c.source } : { configured: false as const };
}
