import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { GeminiProvider, createProvider, describeRateLimit, listProviderModels, parseProviderBody, sanitizeSchemaForGemini, type NormalizedMessage, type ToolDef } from "@/server/ai/provider";
import { toolDefsFor } from "@/server/ai/tools";
import type { AuthContext } from "@/server/auth/context";

// Semua permission tool → seluruh 14 tool ikut diuji (bukan schema buatan test), termasuk create_automation_template_draft.
const ctxAll = { permissions: new Set(["task.view", "task.manage", "task.assign", "task.reassign", "project.view", "user.view", "workload.view", "workload.recommend", "tasktemplate.manage"]) } as unknown as AuthContext;

/** Cari kata kunci / bentuk yang ditolak Gemini di seluruh pohon schema. */
function violations(node: unknown, path = "$"): string[] {
  if (Array.isArray(node)) return node.flatMap((n, i) => violations(n, `${path}[${i}]`));
  if (!node || typeof node !== "object") return [];
  // Di dalam "properties", kunci = NAMA field (boleh bernama "pattern"/"default"), jadi hanya isinya yang diperiksa.
  if (path.endsWith(".properties")) return Object.entries(node).flatMap(([k, v]) => violations(v, `${path}.${k}`));
  const out: string[] = [];
  for (const [k, v] of Object.entries(node)) {
    if (["$schema", "additionalProperties", "pattern", "default"].includes(k)) out.push(`${path}.${k}`);
    if (k === "type" && (Array.isArray(v) || v === "null")) out.push(`${path}.type=${JSON.stringify(v)}`);
    if (k === "anyOf" && Array.isArray(v) && v.some((x) => (x as { type?: string })?.type === "null")) out.push(`${path}.anyOf(null)`);
    out.push(...violations(v, k === "properties" ? `${path}.properties` : `${path}.${k}`));
  }
  return out;
}

afterEach(() => vi.unstubAllGlobals());

describe("Gemini provider", () => {
  it("sanitasi: nullable dikonversi, nama field bernama 'pattern'/'default' tidak ikut terhapus", () => {
    const s = sanitizeSchemaForGemini(
      z.toJSONSchema(z.object({ due: z.string().nullable(), note: z.string().regex(/x/).optional(), pattern: z.string(), default: z.number().default(1) }), { io: "input" }),
    ) as { properties: Record<string, Record<string, unknown>> };
    expect(s.properties.due).toEqual({ type: "string", nullable: true });
    expect(s.properties.note.pattern).toBeUndefined();
    expect(Object.keys(s.properties)).toEqual(["due", "note", "pattern", "default"]);
    expect(violations(s)).toEqual([]);
  });

  it("tidak ada NAMA field tool yang memakai kata kunci schema berisiko (regresi: 'items' dibuang penerjemah OpenAI→Gemini)", () => {
    // title/description dibiarkan: terbukti diterima Gemini (error 30 Nov hanya menunjuk field "items").
    const RISKY = new Set(["items", "properties", "type", "format", "default", "pattern", "required", "enum", "nullable", "anyOf", "oneOf", "allOf"]);
    const bad: string[] = [];
    const walk = (n: unknown, path: string): void => {
      if (!n || typeof n !== "object") return;
      const o = n as { properties?: Record<string, unknown>; items?: unknown };
      for (const [k, v] of Object.entries(o.properties ?? {})) {
        if (RISKY.has(k)) bad.push(`${path}.${k}`);
        walk(v, `${path}.${k}`);
      }
      if (o.items) walk(o.items, `${path}[]`);
    };
    for (const d of toolDefsFor(ctxAll)) walk(d.parameters, d.name);
    expect(bad).toEqual([]);
  });

  it("semua schema 14 tool asli bebas bentuk yang ditolak Gemini setelah sanitasi", () => {
    const defs = toolDefsFor(ctxAll);
    expect(defs.length).toBe(14);
    expect(defs.flatMap((d) => violations(d.parameters)).length).toBeGreaterThan(0); // bukti: sebelum sanitasi memang ada
    for (const d of defs) expect(violations(sanitizeSchemaForGemini(d.parameters)), d.name).toEqual([]);
  });

  it("request ke endpoint resmi Google (Bearer key), tool tersanitasi, thought signature dikirim balik", async () => {
    const calls: { url: string; headers: Record<string, string>; body: { tools: { function: { parameters: unknown } }[]; messages: { role: string; tool_calls?: { extra_content?: unknown }[] }[] } }[] = [];
    const sig = { google: { thought_signature: "SIG-abc" } };
    vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string>; body: string }) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      const reply = calls.length === 1
        ? { choices: [{ message: { content: null, tool_calls: [{ id: "", type: "function", function: { name: "search_tasks", arguments: '{"query":"x"}' }, extra_content: sig }] } }] }
        : { choices: [{ message: { content: "Selesai." } }] };
      return new Response(JSON.stringify(reply), { status: 200 });
    });
    const p = createProvider({ provider: "GEMINI", model: "gemini-test", apiKey: "AIza-TEST", baseUrl: null });
    expect(p).toBeInstanceOf(GeminiProvider);
    const tools: ToolDef[] = toolDefsFor(ctxAll);
    const msgs: NormalizedMessage[] = [{ role: "user", content: "cari task x" }];
    const r1 = await p.chat({ system: "sys", messages: msgs, tools, temperature: 0.2, maxTokens: 512, timeoutMs: 5000 });

    expect(calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    expect(calls[0].headers.authorization).toBe("Bearer AIza-TEST");
    expect(calls[0].body.tools.flatMap((t) => violations(t.function.parameters))).toEqual([]);
    expect(r1.toolCalls[0].id).not.toBe(""); // id kosong dari provider diganti id unik
    expect(r1.toolCalls[0].meta).toEqual({ extra_content: sig });

    // Putaran kedua: tool call (beserta signature) + hasil tool dikirim balik.
    msgs.push({ role: "assistant", content: "", toolCalls: r1.toolCalls }, { role: "tool", toolCallId: r1.toolCalls[0].id, name: "search_tasks", content: "[]" });
    const r2 = await p.chat({ system: "sys", messages: msgs, tools, temperature: 0.2, maxTokens: 512, timeoutMs: 5000 });
    const echoed = calls[1].body.messages.find((m) => m.role === "assistant")?.tool_calls?.[0];
    expect(echoed?.extra_content).toEqual(sig);
    expect(r2.text).toBe("Selesai.");
  });

  // Kasus nyata 30 Nov 2026: Gemini membalas 503 "high demand" dengan body berbentuk ARRAY.
  const overload = JSON.stringify([{ error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } }]);
  const req = { system: "s", messages: [{ role: "user" as const, content: "hi" }], tools: [], temperature: 0, maxTokens: 256, timeoutMs: 30000 };

  it("503 sesaat dicoba ulang otomatis lalu berhasil", async () => {
    let n = 0;
    vi.stubGlobal("fetch", async () => (++n <= 2 ? new Response(overload, { status: 503 }) : new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }), { status: 200 })));
    const r = await createProvider({ provider: "GEMINI", model: "m", apiKey: "k", baseUrl: null }).chat(req);
    expect(n).toBe(3);
    expect(r.text).toBe("OK");
  }, 15000);

  it("503 terus-menerus → pesan ramah + detail provider (bukan JSON mentah), 404 → petunjuk nama model", async () => {
    vi.stubGlobal("fetch", async () => new Response(overload, { status: 503 }));
    const p = createProvider({ provider: "GEMINI", model: "m", apiKey: "k", baseUrl: null });
    await expect(p.chat(req)).rejects.toThrow("Provider AI tidak dapat melayani permintaan (503). Sudah dicoba ulang otomatis. Detail provider: This model is currently experiencing high demand.");
    // Kasus nyata 9router: alasan sebenarnya (model khusus paket Unlimited) harus terlihat oleh admin.
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message: "[combo/deepseek-x-unli] [404]: Model 'deepseek-x-unli' is only for Unlimited plan holders (reset after 52s)" } }), { status: 503 }));
    await expect(p.chat(req)).rejects.toThrow(/Detail provider: .*only for Unlimited plan holders/);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify([{ error: { code: 404, message: "models/xyz is not found" } }]), { status: 404 }));
    await expect(p.chat(req)).rejects.toThrow(/Model AI tidak ditemukan.*models\/xyz is not found/);
  }, 15000);

  describe("pesan 429 menjelaskan batas mana yang habis", () => {
    const quota = (quotaId: string, extra: object[] = []) =>
      JSON.stringify([{ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota.", details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests", quotaId }] }, ...extra] } }]);

    it("per menit + jeda dari RetryInfo", () => {
      const m = describeRateLimit(quota("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "34s" }]));
      expect(m).toBe("Kuota AI habis: jumlah request PER MENIT (paket gratis). Coba lagi dalam ±34 detik.");
    });
    it("per hari → tidak menyuruh menunggu semenit", () => {
      const m = describeRateLimit(quota("GenerateRequestsPerDayPerProjectPerModel-FreeTier"));
      expect(m).toContain("jumlah request PER HARI (paket gratis)");
      expect(m).toContain("pergantian hari");
      expect(m).not.toContain("detik");
    });
    it("token per menit", () => {
      expect(describeRateLimit(quota("GenerateContentInputTokensPerModelPerMinute-FreeTier"))).toContain("jumlah token (panjang teks) PER MENIT");
    });
    it("hanya teks pesan (tanpa details) tetap terbaca, jeda dari 'retry in 12.3s'", () => {
      const body = JSON.stringify({ error: { message: "Quota exceeded for metric: generate_content_free_tier_requests, limit: 5 per minute. Please retry in 12.3s." } });
      expect(describeRateLimit(body)).toBe("Kuota AI habis: jumlah request PER MENIT (paket gratis). Coba lagi dalam ±13 detik.");
    });
    it("format tak dikenal (mis. provider lain) → kalimat umum + pesan asli provider", () => {
      expect(describeRateLimit(JSON.stringify({ error: { message: "Rate limit reached for requests" } }))).toBe("Provider AI sedang membatasi permintaan (rate limit/kuota). Coba lagi sebentar. Detail provider: Rate limit reached for requests");
    });
    it("terhubung ke alur chat: 429 tidak dicoba ulang & pesan detail sampai ke user", async () => {
      let n = 0;
      vi.stubGlobal("fetch", async () => (n++, new Response(quota("GenerateRequestsPerDayPerProjectPerModel-FreeTier"), { status: 429 })));
      await expect(createProvider({ provider: "GEMINI", model: "m", apiKey: "k", baseUrl: null }).chat(req)).rejects.toThrow("PER HARI");
      expect(n).toBe(1);
    });
  });

  describe("balasan provider non-standar (router)", () => {
    // Body PERSIS dari 9router 30 Nov 2026 (dipendekkan id-nya): JSON utuh + ekor "data: [DONE]".
    const routerBody = '{"id":"chatcmpl-x","object":"chat.completion","model":"deepseek-v4.1-flash","choices":[{"index":0,"message":{"role":"assistant","content":null,"tool_calls":[{"id":"call_00_ET","type":"function","function":{"name":"search_employees","arguments":"{\\"query\\": \\"Budi\\"}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":3020,"completion_tokens":40}}data: [DONE]\n\n';

    it("JSON + 'data: [DONE]' (9router) terbaca & tool call utuh; request meminta stream:false", async () => {
      let sent: { stream?: boolean } = {};
      vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => ((sent = JSON.parse(init.body)), new Response(routerBody, { status: 200, headers: { "content-type": "text/event-stream" } })));
      const r = await createProvider({ provider: "OPENAI_COMPATIBLE", model: "bebas/deepseek-v4.1-flash", apiKey: "k", baseUrl: "https://router/v1" }).chat(req);
      expect(sent.stream).toBe(false);
      expect(r.toolCalls).toEqual([{ id: "call_00_ET", name: "search_employees", args: { query: "Budi" } }]);
      expect(r.usage).toEqual({ input: 3020, output: 40 });
    });

    it("SSE murni (delta streaming) dirakit jadi satu jawaban: teks disambung, argumen tool disambung per index", () => {
      const sse = [
        { choices: [{ delta: { role: "assistant", content: "Halo " } }] },
        { choices: [{ delta: { content: "Boss" } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "search_tasks", arguments: '{"que' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ry":"x"}' } }] } }], usage: { prompt_tokens: 5 } },
      ].map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
      expect(parseProviderBody(sse)).toEqual({ choices: [{ message: { role: "assistant", content: "Halo Boss", tool_calls: [{ id: "c1", type: "function", function: { name: "search_tasks", arguments: '{"query":"x"}' } }] } }], usage: { prompt_tokens: 5 } });
    });

    it("JSON standar tetap seperti biasa; sampah total → error jelas", () => {
      expect(parseProviderBody('{"a":1}')).toEqual({ a: 1 });
      expect(() => parseProviderBody("<html>gateway</html>")).toThrow("Format balasan provider tidak dikenali");
    });
  });

  describe("ambil daftar model (dropdown /settings/ai)", () => {
    it("OpenAI-compatible (mis. 9router): GET {base}/models + Bearer, combo ikut, unik & terurut", async () => {
      let seen: { url: string; method?: string; auth?: string } | null = null;
      vi.stubGlobal("fetch", async (url: string, init: { method?: string; headers: Record<string, string> }) => {
        seen = { url, method: init.method, auth: init.headers.authorization };
        return new Response(JSON.stringify({ object: "list", data: [{ id: "gratis", owned_by: "combo" }, { id: "cc/claude-x", owned_by: "cc" }, { id: "gratis", owned_by: "combo" }, { id: "" }] }), { status: 200 });
      });
      const r = await listProviderModels({ provider: "OPENAI_COMPATIBLE", baseUrl: "https://9router.contoh.id/v1/", apiKey: "sk-router" });
      expect(seen).toEqual({ url: "https://9router.contoh.id/v1/models", method: "GET", auth: "Bearer sk-router" });
      expect(r).toEqual([{ id: "cc/claude-x", ownedBy: "cc" }, { id: "gratis", ownedBy: "combo" }]);
    });
    it("Gemini: endpoint Google default & prefiks 'models/' dibuang", async () => {
      let url = "";
      vi.stubGlobal("fetch", async (u: string) => ((url = u), new Response(JSON.stringify({ data: [{ id: "models/gemini-a-flash" }] }), { status: 200 })));
      expect(await listProviderModels({ provider: "GEMINI", baseUrl: null, apiKey: "k" })).toEqual([{ id: "gemini-a-flash" }]);
      expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/models");
    });
    it("Anthropic: GET /v1/models dengan header x-api-key", async () => {
      let h: Record<string, string> = {};
      vi.stubGlobal("fetch", async (_u: string, init: { headers: Record<string, string> }) => ((h = init.headers), new Response(JSON.stringify({ data: [{ id: "claude-sonnet-5-5" }] }), { status: 200 })));
      expect(await listProviderModels({ provider: "ANTHROPIC", baseUrl: null, apiKey: "sk-ant" })).toEqual([{ id: "claude-sonnet-5-5" }]);
      expect(h["x-api-key"]).toBe("sk-ant");
    });
    it("OpenAI-compatible tanpa base URL & daftar kosong → pesan jelas", async () => {
      await expect(listProviderModels({ provider: "OPENAI_COMPATIBLE", baseUrl: null, apiKey: "k" })).rejects.toThrow("Base URL wajib");
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));
      await expect(listProviderModels({ provider: "OPENAI", baseUrl: null, apiKey: "k" })).rejects.toThrow("Isi nama model secara manual");
    });
  });

  it("provider lain tidak tersentuh: OpenAI tetap mengirim schema asli tanpa sanitasi", async () => {
    let body: { tools: { function: { parameters: Record<string, unknown> } }[] } | null = null;
    vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
      body = JSON.parse(init.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
    });
    const tools = toolDefsFor(ctxAll);
    await createProvider({ provider: "OPENAI", model: "m", apiKey: "k", baseUrl: null }).chat({ system: "s", messages: [{ role: "user", content: "hi" }], tools, temperature: 0, maxTokens: 256, timeoutMs: 5000 });
    expect(body!.tools[0].function.parameters).toEqual(tools[0].parameters);
  });
});
