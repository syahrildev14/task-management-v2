/**
 * ==========================================================
 * MODUL       : src/server/ai/provider.ts
 * KLASIFIKASI : API
 * TUJUAN      : Abstraksi provider LLM (OpenAI, Anthropic, Google Gemini, endpoint OpenAI-compatible) dengan format pesan
 *               & tool-calling yang dinormalisasi. Memakai fetch langsung (tanpa SDK) agar base URL bebas.
 * DIPANGGIL   : ai/assistant.service.ts
 * MEMANGGIL   : fetch (HTTPS ke provider), ai/config.service (kredensial terdekripsi)
 * DATA MASUK  : API key dari DB (terenkripsi) / env — HANYA di server, tidak pernah dikirim ke browser.
 * RISIKO      : Timeout tanpa batas = request menggantung; error provider bocor ke user (disaring di sini).
 * ==========================================================
 */
import "server-only";
import { AppError } from "@/server/errors";

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };
/**
 * meta: data opak khusus provider yang WAJIB dikirim balik apa adanya pada putaran berikutnya.
 * Contoh: Gemini (model dengan "thinking") menaruh thought signature di tool_calls[].extra_content;
 * tanpa dikembalikan, Google menolak request lanjutan tool calling. Ikut tersimpan di ai_messages.toolData.
 */
export type ToolCall = { id: string; name: string; args: unknown; meta?: Record<string, unknown> };
export type NormalizedMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export type ChatRequest = {
  system: string;
  messages: NormalizedMessage[];
  tools: ToolDef[];
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
};
export type ChatResponse = { text: string; toolCalls: ToolCall[]; usage?: { input?: number; output?: number } };

export type ProviderCredentials = {
  provider: "OPENAI" | "ANTHROPIC" | "OPENAI_COMPATIBLE" | "GEMINI";
  model: string;
  apiKey: string | null;
  baseUrl: string | null;
};

export interface LlmProvider {
  chat(req: ChatRequest): Promise<ChatResponse>;
}

/**
 * Ambil pesan error dari body provider. Bentuk yang ditangani:
 * - OpenAI/Anthropic : { error: { message } }
 * - Gemini (OpenAI-compatible) : [ { error: { message } } ]  ← ARRAY; dulu tampil sebagai JSON mentah ke user.
 */
function providerErrorMessage(text: string): string {
  try {
    const j = JSON.parse(text);
    const m = (Array.isArray(j) ? j[0] : j)?.error?.message;
    if (typeof m === "string" && m) return m.slice(0, 300);
  } catch { /* body bukan JSON */ }
  return text.slice(0, 300);
}

/**
 * Terjemahkan error 429 (kuota/rate limit) menjadi kalimat yang menjelaskan BATAS MANA yang habis.
 * SUMBER bentuk body (format error Google API yang terdokumentasi, belum ditangkap langsung dari key produksi):
 *  - error.details[] berisi "@type": ".../google.rpc.QuotaFailure" dengan violations[].quotaId / quotaMetric,
 *    misal "GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "...PerDay...", "GenerateContentInputTokens...PerMinute...".
 *  - error.details[] berisi ".../google.rpc.RetryInfo" dengan retryDelay "34s".
 *  - error.message berisi teks serupa ("Quota exceeded for metric: ...", "Please retry in 34.5s").
 * Provider lain (OpenAI/Anthropic) tidak punya struktur ini → kembali ke kalimat umum + pesan asli provider.
 * Diekspor untuk unit test. Tidak pernah memuat API key (body error provider tidak berisi key).
 */
export function describeRateLimit(text: string): string {
  let err: { message?: string; details?: { "@type"?: string; violations?: { quotaId?: string; quotaMetric?: string }[]; retryDelay?: string }[] } | undefined;
  try {
    const j = JSON.parse(text);
    err = (Array.isArray(j) ? j[0] : j)?.error;
  } catch { /* body bukan JSON */ }
  const message = err?.message ?? text;
  const ids = (err?.details ?? []).flatMap((d) => (d.violations ?? []).map((v) => `${v.quotaId ?? ""} ${v.quotaMetric ?? ""}`));
  const hay = [...ids, message].join(" ").toLowerCase();

  // Urutan penting: "per hari" dicek dulu — bila jatah harian habis, menunggu semenit tidak menolong.
  const kinds: string[] = [];
  if (/perday|per_day|per day|daily/.test(hay)) kinds.push("jumlah request PER HARI");
  if (/token/.test(hay) && /perminute|per_minute|per minute/.test(hay)) kinds.push("jumlah token (panjang teks) PER MENIT");
  else if (/perminute|per_minute|per minute/.test(hay)) kinds.push("jumlah request PER MENIT");
  const freeTier = /free_?tier|freetier/.test(hay);

  // Jeda saran dari provider: RetryInfo.retryDelay ("34s") atau teks "retry in 34.5s".
  const delayRaw = (err?.details ?? []).find((d) => d.retryDelay)?.retryDelay ?? message.match(/retry in ([\d.]+)\s*s/i)?.[1];
  const delaySec = delayRaw ? Math.ceil(parseFloat(String(delayRaw))) : null;

  if (!kinds.length) return `Provider AI sedang membatasi permintaan (rate limit/kuota). Coba lagi sebentar. Detail provider: ${message.slice(0, 200)}`;
  const what = `Kuota AI habis: ${kinds.join(" dan ")}${freeTier ? " (paket gratis)" : ""}.`;
  const when = kinds[0].includes("HARI")
    ? " Jatah harian biasanya pulih setelah pergantian hari di sisi provider; ganti model lain atau aktifkan billing bila mendesak."
    : delaySec
      ? ` Coba lagi dalam ±${delaySec} detik.`
      : " Coba lagi dalam ±1 menit.";
  return what + when;
}

// Status sementara di sisi provider (overload/gangguan) yang layak dicoba ulang.
// 503 = "model experiencing high demand" (teramati dari Gemini, 30 Nov 2026). 429 TIDAK dicoba ulang: kuota/rate limit
// biasanya butuh jeda lebih lama dan retry cepat justru memperparah.
const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);
// Jeda antar percobaan (ms). 2 kali retry → total tambahan ±4 detik, masih jauh di bawah timeout default 60 detik.
const RETRY_DELAYS_MS = [1000, 3000];

type StreamToolCall = { index?: number; id?: string; function?: { name?: string; arguments?: string }; extra_content?: unknown };

/**
 * Baca body sukses dari provider secara toleran. Bentuk yang ditangani:
 *  1. JSON murni (standar OpenAI/Anthropic/Gemini).
 *  2. JSON utuh + ekor "data: [DONE]" — kasus nyata 9router 30 Nov 2026 (content-type text/event-stream,
 *     body: {chat.completion...}data: [DONE]). Dulu gagal: "Unexpected non-whitespace character after JSON at position 434".
 *  3. SSE murni ("data: {...}\n\n" per chunk) — router yang memaksa streaming. Chunk delta digabung menjadi satu
 *     jawaban chat.completion (content disambung, tool_calls dirakit per index, argumen disambung).
 * Diekspor untuk unit test.
 */
export function parseProviderBody(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch { /* lanjut ke bentuk non-standar */ }
  // (2) JSON lalu penanda SSE di ekor.
  const cut = t.search(/\s*data:\s*\[DONE\]\s*$/);
  if (cut > 0) {
    try {
      return JSON.parse(t.slice(0, cut));
    } catch { /* bukan bentuk (2) */ }
  }
  // (3) SSE: ambil setiap baris "data: ..."; JSON di luar baris data (bila ada) ikut dipertimbangkan.
  const payloads: unknown[] = [];
  const head = t.split(/\n?data:/)[0].trim();
  if (head) { try { payloads.push(JSON.parse(head)); } catch { /* abaikan */ } }
  for (const m of t.matchAll(/(?:^|\n)\s*data:\s*(.+)/g)) {
    const raw = m[1].trim();
    if (!raw || raw === "[DONE]") continue;
    try { payloads.push(JSON.parse(raw)); } catch { /* chunk rusak diabaikan */ }
  }
  if (!payloads.length) throw new Error(`Format balasan provider tidak dikenali: ${t.slice(0, 120)}`);
  // Bila ada chunk berisi message lengkap (non-stream), pakai itu langsung.
  const full = payloads.find((p) => (p as { choices?: { message?: unknown }[] })?.choices?.[0]?.message);
  if (full) return full;
  // Rakit dari delta streaming.
  let content = "";
  const calls = new Map<number, { id: string; type: "function"; function: { name: string; arguments: string }; extra_content?: unknown }>();
  let usage: unknown;
  for (const p of payloads as { choices?: { delta?: { content?: string | null; tool_calls?: StreamToolCall[] } }[]; usage?: unknown }[]) {
    if (p.usage) usage = p.usage;
    const delta = p.choices?.[0]?.delta;
    if (!delta) continue;
    if (typeof delta.content === "string") content += delta.content;
    for (const [i, tc] of (delta.tool_calls ?? []).entries()) {
      const key = tc.index ?? i;
      const cur = calls.get(key) ?? { id: "", type: "function" as const, function: { name: "", arguments: "" } };
      if (tc.id) cur.id = tc.id;
      if (tc.function?.name) cur.function.name += tc.function.name;
      if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
      if (tc.extra_content) cur.extra_content = tc.extra_content;
      calls.set(key, cur);
    }
  }
  const toolCalls = [...calls.entries()].sort(([a], [b]) => a - b).map(([, c]) => c);
  return { choices: [{ message: { role: "assistant", content: content || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) } }], usage };
}

/** POST JSON ke provider (chat). Lihat requestJson. */
function postJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number) {
  return requestJson(url, headers, body, timeoutMs);
}

/** Request JSON ke provider: POST bila `body` ada, GET bila undefined (mis. daftar model). Retry 5xx, pesan error ramah. */
async function requestJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number) {
  const ac = new AbortController();
  // Timeout berlaku untuk SELURUH percobaan (termasuk retry), agar user tidak menunggu lebih dari batas yang diatur admin.
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, body === undefined ? { method: "GET", headers, signal: ac.signal } : { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: ac.signal });
      const text = await res.text();
      // Tipe sama seperti JSON.parse (sebelumnya dipakai langsung) agar pemanggil tidak berubah.
      if (res.ok) return parseProviderBody(text) as ReturnType<typeof JSON.parse>;
      if (RETRYABLE_STATUS.has(res.status) && attempt < RETRY_DELAYS_MS.length) {
        await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
        continue;
      }
      // Pesan provider dipotong & tanpa header -> API key tidak mungkin ikut tercetak.
      const msg = providerErrorMessage(text);
      const status =
        res.status === 401 || res.status === 403 ? "API key AI tidak valid atau tidak memiliki akses."
        : res.status === 429 ? describeRateLimit(text)
        : res.status === 404 ? `Model AI tidak ditemukan di provider. Periksa nama model di Pengaturan AI. (${msg})`
        // Detail provider WAJIB ikut: 503 tidak selalu overload. Kasus nyata 30 Nov 2026 (9router): combo meneruskan ke model
        // khusus paket Unlimited → upstream menolak → router membalas 503. Tanpa detail, admin salah mengira "server sibuk".
        : res.status === 503 ? `Provider AI tidak dapat melayani permintaan (503). Sudah dicoba ulang otomatis. Detail provider: ${msg}`
        : `Provider AI error (${res.status}): ${msg}`;
      throw new AppError("CONFIG", status);
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new AppError("CONFIG", `Permintaan AI melebihi batas waktu (${Math.round(timeoutMs / 1000)} detik).`);
    if (e instanceof AppError) throw e;
    throw new AppError("CONFIG", `Tidak dapat menghubungi provider AI: ${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

function safeParseArgs(raw: unknown) {
  if (typeof raw !== "string") return raw ?? {};
  try { return JSON.parse(raw || "{}"); } catch { return { __invalid_json: raw }; }
}

/** OpenAI Chat Completions & endpoint kompatibel (Groq, OpenRouter, vLLM, Ollama, Gemini, dll). */
export class OpenAiCompatibleProvider implements LlmProvider {
  /** Base URL bila konfigurasi tidak mengisi baseUrl. Di-override GeminiProvider. */
  protected defaultBaseUrl = "https://api.openai.com/v1";
  constructor(protected creds: ProviderCredentials) {}
  /** Hook penyesuaian schema parameter tool per provider (default: apa adanya). */
  protected toolParameters(schema: Record<string, unknown>): Record<string, unknown> {
    return schema;
  }
  async chat(req: ChatRequest): Promise<ChatResponse> {
    const base = (this.creds.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    const messages: unknown[] = [{ role: "system", content: req.system }];
    for (const m of req.messages) {
      if (m.role === "user") messages.push({ role: "user", content: m.content });
      else if (m.role === "assistant")
        messages.push({
          role: "assistant",
          content: m.content || null,
          ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: JSON.stringify(t.args ?? {}) }, ...(t.meta ?? {}) })) } : {}),
        });
      else messages.push({ role: "tool", tool_call_id: m.toolCallId, content: m.content });
    }
    const json = await postJson(
      `${base}/chat/completions`,
      this.creds.apiKey ? { authorization: `Bearer ${this.creds.apiKey}` } : {},
      {
        model: this.creds.model,
        messages,
        tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: this.toolParameters(t.parameters) } })),
        temperature: req.temperature,
        max_tokens: req.maxTokens,
        // Eksplisit non-streaming: sebagian router (mis. 9router) membalas gaya SSE bila tidak diminta tegas.
        // parseProviderBody tetap menangani bila router mengabaikan parameter ini.
        stream: false,
      },
      req.timeoutMs,
    );
    const msg = json?.choices?.[0]?.message ?? {};
    return {
      text: typeof msg.content === "string" ? msg.content : "",
      toolCalls: (msg.tool_calls ?? []).map((t: { id?: string; function: { name: string; arguments: string }; extra_content?: unknown }, i: number) => ({
        // GUARD: sebagian endpoint kompatibel mengirim id kosong; id wajib unik untuk memasangkan hasil tool.
        id: t.id || `call_${Date.now().toString(36)}_${i}`,
        name: t.function.name,
        args: safeParseArgs(t.function.arguments),
        ...(t.extra_content ? { meta: { extra_content: t.extra_content } } : {}),
      })),
      usage: { input: json?.usage?.prompt_tokens, output: json?.usage?.completion_tokens },
    };
  }
}

// Kata kunci JSON Schema yang tidak didukung function declaration Gemini (subset OpenAPI 3.0).
// z.toJSONSchema (ai/tools.ts) menghasilkan "$schema" & "additionalProperties" → request bisa ditolak 400 bila tidak dibuang.
const GEMINI_UNSUPPORTED_KEYS = new Set(["$schema", "additionalProperties", "$id", "$ref", "$defs", "definitions", "exclusiveMinimum", "exclusiveMaximum", "const", "default", "examples", "pattern"]);

const isNullSchema = (s: unknown) => !!s && typeof s === "object" && (s as { type?: unknown }).type === "null";

/**
 * Bersihkan schema secara rekursif untuk Gemini. Diekspor untuk unit test.
 * Konversi nullable — SUMBER bentuk input: inventaris schema 13 tool (z.toJSONSchema) memuat
 * `type: ["string","null"]` dan `anyOf: [{...}, {type:"null"}]`. Gemini (OpenAPI 3.0) hanya menerima
 * `type` tunggal + `nullable: true`, sehingga keduanya diubah ke bentuk itu.
 */
export function sanitizeSchemaForGemini(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(sanitizeSchemaForGemini);
  if (!node || typeof node !== "object") return node;
  const src = { ...(node as Record<string, unknown>) };
  let nullable = false;
  // type: ["string","null"] → type: "string" + nullable
  if (Array.isArray(src.type)) {
    const types = (src.type as string[]).filter((t) => t !== "null");
    nullable = types.length < (src.type as string[]).length;
    src.type = types[0] ?? "string";
  }
  // anyOf: [X, {type:"null"}] → X + nullable (anyOf tetap dipakai bila masih >1 pilihan non-null)
  if (Array.isArray(src.anyOf)) {
    const rest = (src.anyOf as unknown[]).filter((s) => !isNullSchema(s));
    if (rest.length < (src.anyOf as unknown[]).length) nullable = true;
    if (rest.length === 1 && rest[0] && typeof rest[0] === "object") {
      // Gabungkan lalu sanitasi ulang: skema hasil gabungan bisa saja masih punya type array.
      delete src.anyOf;
      const merged = sanitizeSchemaForGemini({ ...src, ...(rest[0] as object) }) as Record<string, unknown>;
      return nullable ? { ...merged, nullable: true } : merged;
    }
    src.anyOf = rest;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (GEMINI_UNSUPPORTED_KEYS.has(k)) continue;
    // "properties" berisi NAMA field (bukan kata kunci) → nama field tidak disaring, hanya isinya.
    out[k] = k === "properties" && v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, sanitizeSchemaForGemini(pv)])) : sanitizeSchemaForGemini(v);
  }
  if (nullable) out.nullable = true;
  return out;
}

/**
 * Google Gemini lewat endpoint OpenAI-compatible RESMI Google (bukan proxy pihak ketiga).
 * SUMBER : https://ai.google.dev/gemini-api/docs/openai — autentikasi Bearer <API key Google AI Studio>.
 * BEDA   : (1) base URL default Google, (2) schema tool disanitasi, (3) thought signature dikembalikan (ToolCall.meta).
 */
export class GeminiProvider extends OpenAiCompatibleProvider {
  protected defaultBaseUrl = "https://generativelanguage.googleapis.com/v1beta/openai";
  protected toolParameters(schema: Record<string, unknown>) {
    return sanitizeSchemaForGemini(schema) as Record<string, unknown>;
  }
}

/** Anthropic Messages API. */
export class AnthropicProvider implements LlmProvider {
  constructor(private creds: ProviderCredentials) {}
  async chat(req: ChatRequest): Promise<ChatResponse> {
    const base = (this.creds.baseUrl || "https://api.anthropic.com").replace(/\/+$/, "");
    // Anthropic: hasil tool dikirim sebagai blok tool_result di pesan role "user" dan
    // beberapa tool_result berurutan wajib digabung dalam satu pesan.
    const messages: { role: "user" | "assistant"; content: unknown[] }[] = [];
    const push = (role: "user" | "assistant", block: unknown) => {
      const last = messages.at(-1);
      if (last && last.role === role) last.content.push(block);
      else messages.push({ role, content: [block] });
    };
    for (const m of req.messages) {
      if (m.role === "user") push("user", { type: "text", text: m.content });
      else if (m.role === "assistant") {
        if (m.content) push("assistant", { type: "text", text: m.content });
        for (const t of m.toolCalls ?? []) push("assistant", { type: "tool_use", id: t.id, name: t.name, input: t.args ?? {} });
        if (!m.content && !m.toolCalls?.length) push("assistant", { type: "text", text: "(kosong)" });
      } else push("user", { type: "tool_result", tool_use_id: m.toolCallId, content: m.content });
    }
    const json = await postJson(
      `${base}/v1/messages`,
      { "x-api-key": this.creds.apiKey ?? "", "anthropic-version": "2023-06-01" },
      {
        model: this.creds.model,
        system: req.system,
        messages,
        tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
        temperature: req.temperature,
        max_tokens: req.maxTokens,
      },
      req.timeoutMs,
    );
    const blocks: { type: string; text?: string; id?: string; name?: string; input?: unknown }[] = json?.content ?? [];
    return {
      text: blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim(),
      toolCalls: blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id!, name: b.name!, args: b.input ?? {} })),
      usage: { input: json?.usage?.input_tokens, output: json?.usage?.output_tokens },
    };
  }
}

// Base URL default per provider bila konfigurasi tidak mengisi baseUrl. Harus sama dengan defaultBaseUrl di kelas provider.
const DEFAULT_BASE_URL: Record<ProviderCredentials["provider"], string | null> = {
  OPENAI: "https://api.openai.com/v1",
  GEMINI: "https://generativelanguage.googleapis.com/v1beta/openai",
  ANTHROPIC: "https://api.anthropic.com",
  OPENAI_COMPATIBLE: null, // wajib diisi admin (mis. 9router, OpenRouter, Ollama)
};

export type ProviderModel = { id: string; ownedBy?: string };

/**
 * Daftar model yang tersedia di provider — dipakai dropdown "Ambil daftar model" di /settings/ai.
 * ENDPOINT : OpenAI/OpenAI-compatible/Gemini → GET {base}/models (format OpenAI: data[].id, data[].owned_by).
 *            Router seperti 9router umumnya ikut menampilkan COMBO buatan user di daftar ini sebagai model id.
 *            Anthropic → GET {base}/v1/models (data[].id).
 * Gemini mengembalikan id berawalan "models/" → prefiks dibuang agar sama dengan nama yang diterima endpoint chat.
 * Dibatasi 500 entri agar respons router yang menggabungkan banyak provider tidak membebani UI.
 */
export async function listProviderModels(creds: Omit<ProviderCredentials, "model">, timeoutMs = 20000): Promise<ProviderModel[]> {
  const base = (creds.baseUrl || DEFAULT_BASE_URL[creds.provider] || "").replace(/\/+$/, "");
  if (!base) throw new AppError("CONFIG", "Base URL wajib diisi untuk provider OpenAI-compatible (mis. https://router-anda/v1).");
  const json =
    creds.provider === "ANTHROPIC"
      ? await requestJson(`${base}/v1/models?limit=1000`, { "x-api-key": creds.apiKey ?? "", "anthropic-version": "2023-06-01" }, undefined, timeoutMs)
      : await requestJson(`${base}/models`, creds.apiKey ? { authorization: `Bearer ${creds.apiKey}` } : {}, undefined, timeoutMs);
  const rows: { id?: unknown; owned_by?: unknown }[] = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
  const seen = new Set<string>();
  const out: ProviderModel[] = [];
  for (const r of rows) {
    if (typeof r?.id !== "string" || !r.id) continue;
    const id = creds.provider === "GEMINI" ? r.id.replace(/^models\//, "") : r.id;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, ...(typeof r.owned_by === "string" && r.owned_by ? { ownedBy: r.owned_by } : {}) });
    if (out.length >= 500) break;
  }
  if (!out.length) throw new AppError("CONFIG", "Provider tidak mengembalikan daftar model. Isi nama model secara manual.");
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

// Override khusus test (provider palsu deterministik). Tidak dipakai di runtime production.
let testProvider: LlmProvider | null = null;
export function __setTestProvider(p: LlmProvider | null) {
  testProvider = p;
}

export function createProvider(creds: ProviderCredentials): LlmProvider {
  if (testProvider) return testProvider;
  if (creds.provider === "ANTHROPIC") return new AnthropicProvider(creds);
  if (creds.provider === "GEMINI") return new GeminiProvider(creds);
  if (creds.provider === "OPENAI_COMPATIBLE" && !creds.baseUrl) throw new AppError("CONFIG", "Base URL wajib diisi untuk provider OpenAI-compatible.");
  return new OpenAiCompatibleProvider(creds);
}
