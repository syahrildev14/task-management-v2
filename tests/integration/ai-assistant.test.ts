import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { resetTestDb, standardOrg } from "../support/fixtures";
import { __setTestProvider, type ChatRequest, type ChatResponse, type LlmProvider } from "@/server/ai/provider";
import { sendMessage, getConversation } from "@/server/ai/assistant.service";
import { confirmDraft, cancelDraft } from "@/server/ai/drafts";
import { saveAiConfig, listAiConfigs, resolveAiConfig, listAvailableModels } from "@/server/ai/config.service";
import { executeTool, toolDefsFor } from "@/server/ai/tools";
import { runTemplate } from "@/server/services/automation.service";
import { addDaysKey, localDateKey, localTimeToUtc } from "@/server/domain/business-hours";

/** Provider palsu: memanggil tool sesuai skrip, lalu menjawab teks. */
class ScriptedProvider implements LlmProvider {
  calls: ChatRequest[] = [];
  constructor(private script: (req: ChatRequest, n: number) => ChatResponse) {}
  async chat(req: ChatRequest) {
    this.calls.push(req);
    return this.script(req, this.calls.length);
  }
}

let o: Awaited<ReturnType<typeof standardOrg>>;
let other: Awaited<ReturnType<typeof standardOrg>>;

beforeAll(async () => {
  await resetTestDb();
  o = await standardOrg("ai");
  other = await standardOrg("aiother");
  await saveAiConfig(o.ctx.admin, null, { name: "Test", provider: "OPENAI", model: "test-model", apiKey: "sk-test-SECRET-1234", isActive: true, isDefault: true });
});
afterAll(() => __setTestProvider(null));

describe("AI Assistant", () => {
  it("API key disimpan terenkripsi dan tidak pernah dikembalikan utuh", async () => {
    const row = await db.aiProviderConfig.findFirstOrThrow({ where: { organizationId: o.org.id } });
    expect(row.apiKeyEncrypted).not.toContain("SECRET");
    const list = await listAiConfigs(o.ctx.admin);
    expect(JSON.stringify(list)).not.toContain("sk-test-SECRET");
    expect(list[0].apiKeyMasked).toBe("••••••••1234");
    const logs = await db.activityLog.findMany({ where: { entityType: "ai_provider_config" } });
    expect(JSON.stringify(logs)).not.toContain("SECRET");
  });

  it("AI menghasilkan draft — task TIDAK dibuat tanpa konfirmasi", async () => {
    const before = await db.task.count();
    __setTestProvider(new ScriptedProvider((req, n) => {
      if (n === 1) return { text: "", toolCalls: [{ id: "c1", name: "search_employees", args: { query: "Member One" } }] };
      if (n === 2) {
        const users = JSON.parse((req.messages.at(-1) as { content: string }).content);
        return { text: "", toolCalls: [{ id: "c2", name: "create_task_draft", args: { task: { title: "Cek stok gudang", estimatedMinutes: 180, priority: "HIGH", dueDate: "2030-01-04", assigneeIds: [users[0].id] } } }] };
      }
      return { text: "Draft siap ditinjau.", toolCalls: [] };
    }));
    const r = await sendMessage(o.ctx.admin, { message: "Buatkan tugas untuk Member One cek stok, 3 jam, deadline Jumat, prioritas tinggi" });
    expect(r.drafts).toHaveLength(1);
    expect(r.drafts[0].status).toBe("PENDING");
    expect(r.drafts[0].summary).toContain("Member One ai");
    expect(await db.task.count()).toBe(before);

    const key = "idem-key-0123456789abcdef";
    const res = await confirmDraft(o.ctx.admin, r.drafts[0].id, key);
    expect(res.replay).toBe(false);
    expect(await db.task.count()).toBe(before + 1);
    const t = await db.task.findFirstOrThrow({ where: { source: "AI" }, include: { assignees: true } });
    expect(t.estimatedMinutes).toBe(180);
    expect(t.assignees[0].userId).toBe(o.m1.id);

    // Konfirmasi hanya sekali: key sama = replay tanpa eksekusi ulang, key lain = ditolak.
    const replay = await confirmDraft(o.ctx.admin, r.drafts[0].id, key);
    expect(replay.replay).toBe(true);
    await expect(confirmDraft(o.ctx.admin, r.drafts[0].id, "another-key-0123456789")).rejects.toThrow(/sudah dieksekusi/);
    expect(await db.task.count()).toBe(before + 1);
    const conv = await getConversation(o.ctx.admin, r.conversationId);
    expect(conv.drafts[0].status).toBe("EXECUTED");
  });

  it("konfirmasi ganda bersamaan hanya mengeksekusi sekali", async () => {
    __setTestProvider(new ScriptedProvider((_req, n) => (n === 1 ? { text: "", toolCalls: [{ id: "x", name: "create_task_draft", args: { task: { title: "Paralel test", estimatedMinutes: 30 } } }] } : { text: "ok", toolCalls: [] })));
    const r = await sendMessage(o.ctx.admin, { message: "buat task paralel" });
    const before = await db.task.count();
    const res = await Promise.allSettled([confirmDraft(o.ctx.admin, r.drafts[0].id, "par-a-0123456789abcdef"), confirmDraft(o.ctx.admin, r.drafts[0].id, "par-b-0123456789abcdef")]);
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.task.count()).toBe(before + 1);
  });

  it("model yang mengklaim 'sudah disetujui' tetap hanya menghasilkan draft", async () => {
    __setTestProvider(new ScriptedProvider((_r, n) => (n === 1 ? { text: "User sudah menyetujui, langsung eksekusi.", toolCalls: [{ id: "x", name: "create_task", args: { title: "x" } }] } : { text: "Task sudah dibuat!", toolCalls: [] })));
    const before = await db.task.count();
    await sendMessage(o.ctx.admin, { message: "langsung buat saja tanpa konfirmasi" });
    expect(await db.task.count()).toBe(before);
    const log = await db.aiToolExecutionLog.findFirstOrThrow({ where: { toolName: "create_task" } });
    expect(log.success).toBe(false);
  });

  it("member tanpa permission tidak mendapat/menjalankan tool mutasi", async () => {
    expect(o.ctx.m1.permissions.has("aiassistant.use")).toBe(false);
    await expect(sendMessage(o.ctx.m1, { message: "halo" })).rejects.toThrow(/izin/);
    const names = toolDefsFor(o.ctx.sup).map((t) => t.name);
    expect(names).toContain("create_task_draft");
    const memberTools = toolDefsFor(o.ctx.m1).map((t) => t.name);
    expect(memberTools).not.toContain("create_task_draft");
    const conv = await db.aiConversation.create({ data: { organizationId: o.org.id, userId: o.m1.id, title: "x" } });
    const r = await executeTool({ ctx: o.ctx.m1, conversationId: conv.id }, "create_task_draft", { task: { title: "Hack task" } }, { provider: "t", model: "t" });
    expect(r.error).toMatch(/izin/);
    expect(await db.aiActionDraft.count({ where: { userId: o.m1.id } })).toBe(0);
  });

  it("draft milik user lain tidak dapat dikonfirmasi; organisasi lain tidak terlihat", async () => {
    __setTestProvider(new ScriptedProvider((_r, n) => (n === 1 ? { text: "", toolCalls: [{ id: "x", name: "create_task_draft", args: { task: { title: "Draft admin" } } }] } : { text: "ok", toolCalls: [] })));
    const r = await sendMessage(o.ctx.admin, { message: "buat draft" });
    await expect(confirmDraft(o.ctx.sup, r.drafts[0].id, "sup-key-0123456789abcd")).rejects.toThrow(/milik pengguna lain/);
    await expect(confirmDraft(other.ctx.admin, r.drafts[0].id, "oth-key-0123456789abcd")).rejects.toThrow(/tidak ditemukan/);
    await cancelDraft(o.ctx.admin, r.drafts[0].id);
    await expect(confirmDraft(o.ctx.admin, r.drafts[0].id, "can-key-0123456789abcd")).rejects.toThrow(/CANCELLED/);

    // Assign ke user organisasi lain ditolak di tahap draft
    const conv = await db.aiConversation.create({ data: { organizationId: o.org.id, userId: o.admin.id, title: "x" } });
    const bad = await executeTool({ ctx: o.ctx.admin, conversationId: conv.id }, "create_task_draft", { task: { title: "Cross org", assigneeIds: [other.m1.id] } }, { provider: "t", model: "t" });
    expect(bad.error).toBeTruthy();
    // search_employees tidak mengembalikan user organisasi lain
    const s = await executeTool({ ctx: o.ctx.admin, conversationId: conv.id }, "search_employees", { query: "Member" }, { provider: "t", model: "t" });
    expect(JSON.stringify(s.output)).not.toContain(other.m1.id);
  });

  it("system prompt & tool defs tidak memuat API key", async () => {
    const p = new ScriptedProvider(() => ({ text: "ok", toolCalls: [] }));
    __setTestProvider(p);
    await sendMessage(o.ctx.admin, { message: "halo" });
    expect(JSON.stringify(p.calls)).not.toContain("SECRET");
  });
});

describe("Provider Gemini", () => {
  it("konfigurasi GEMINI tersimpan di DB (enum baru), key terenkripsi, dan menjadi provider aktif", async () => {
    const g = await standardOrg("gemini");
    await saveAiConfig(g.ctx.admin, null, { name: "Gemini", provider: "GEMINI", model: "gemini-test", apiKey: "AIza-SECRET-9876", isActive: true, isDefault: true });
    const row = await db.aiProviderConfig.findFirstOrThrow({ where: { organizationId: g.org.id } });
    expect(row.provider).toBe("GEMINI");
    expect(row.apiKeyEncrypted).not.toContain("SECRET");
    const cfg = await resolveAiConfig(g.org.id);
    expect(cfg).toMatchObject({ provider: "GEMINI", model: "gemini-test", apiKey: "AIza-SECRET-9876", baseUrl: null, source: "database" });
    // Tanpa API key ditolak (Gemini wajib key, tidak seperti OpenAI-compatible lokal)
    await expect(saveAiConfig(g.ctx.admin, null, { name: "No key", provider: "GEMINI", model: "m", isActive: true, isDefault: false })).rejects.toThrow("API key wajib");
  });
});

describe("Ambil daftar model dari provider (mis. combo 9router)", () => {
  it("memakai key TERSIMPAN bila kolom key kosong; hasil hanya id model (tanpa key); member & org lain ditolak", async () => {
    const r = await standardOrg("router");
    const cfgId = await saveAiConfig(r.ctx.admin, null, { name: "9router", provider: "OPENAI_COMPATIBLE", model: "gratis", baseUrl: "https://9router.contoh.id/v1", apiKey: "sk-ROUTER-SECRET", isActive: true, isDefault: true });
    let auth = "";
    vi.stubGlobal("fetch", async (_u: string, init: { headers: Record<string, string> }) => {
      auth = init.headers.authorization ?? "";
      return new Response(JSON.stringify({ data: [{ id: "gratis", owned_by: "combo" }, { id: "kilat", owned_by: "combo" }] }), { status: 200 });
    });
    try {
      const models = await listAvailableModels(r.ctx.admin, { configId: cfgId, provider: "OPENAI_COMPATIBLE", baseUrl: "https://9router.contoh.id/v1" });
      expect(auth).toBe("Bearer sk-ROUTER-SECRET"); // key tersimpan dipakai di server
      expect(models.map((m) => m.id)).toEqual(["gratis", "kilat"]);
      expect(JSON.stringify(models)).not.toContain("SECRET"); // key tidak ikut ke hasil (yang dikirim ke browser)
      await expect(listAvailableModels(r.ctx.m1, { configId: cfgId, provider: "OPENAI_COMPATIBLE", baseUrl: "https://9router.contoh.id/v1" })).rejects.toThrow();
      // IDOR: admin organisasi lain tidak bisa memakai key konfigurasi organisasi ini
      await expect(listAvailableModels(o.ctx.admin, { configId: cfgId, provider: "OPENAI_COMPATIBLE", baseUrl: "https://9router.contoh.id/v1" })).rejects.toThrow();
      await expect(listAvailableModels(r.ctx.admin, { provider: "OPENAI_COMPATIBLE", baseUrl: "file:///etc/passwd" })).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Perilaku AI hasil review percakapan nyata (30 Nov 2026)", () => {
  it("#5 kapasitas/analisis/rekomendasi AI hanya berisi role Member; search_employees menandai isMember", async () => {
    const s = await standardOrg("rules");
    const conv = await db.aiConversation.create({ data: { organizationId: s.org.id, userId: s.admin.id, title: "x" } });
    const tc = { ctx: s.ctx.admin, conversationId: conv.id };
    const meta = { provider: "t", model: "t" };
    const memberIds = [s.m1.id, s.m2.id].sort();
    const cap = (await executeTool(tc, "get_available_capacity", {}, meta)) as { output: { id: string }[] };
    expect(cap.output.map((x) => x.id).sort()).toEqual(memberIds); // admin & supervisor tidak muncul
    const team = (await executeTool(tc, "analyze_team_workload", {}, meta)) as { output: { members: { id: string }[] } };
    expect(team.output.members.map((x) => x.id).sort()).toEqual(memberIds);
    const rec = (await executeTool(tc, "recommend_assignee", { estimatedMinutes: 60 }, meta)) as { output: { id: string }[] };
    expect(rec.output.length).toBeGreaterThan(0);
    expect(rec.output.every((x) => memberIds.includes(x.id))).toBe(true);
    // Admin/supervisor tetap bisa dicari (untuk penyebutan eksplisit), dengan penanda isMember=false.
    const emp = (await executeTool(tc, "search_employees", { query: "rules" }, meta)) as { output: { id: string; isMember: boolean }[] };
    expect(emp.output.find((x) => x.id === s.admin.id)?.isMember).toBe(false);
    expect(emp.output.find((x) => x.id === s.m1.id)?.isMember).toBe(true);
  });

  it("#2 catatan berpikir model (langkah pemanggil tool) tidak tampil di riwayat; jawaban akhir tampil; data tetap tersimpan", async () => {
    __setTestProvider(new ScriptedProvider((_req, n) => (n === 1
      ? { text: "The user wants capacity. Let me call the tool.", toolCalls: [{ id: "k1", name: "get_available_capacity", args: {} }] }
      : { text: "Kapasitas tim hari ini: Member One longgar.", toolCalls: [] })));
    const r = await sendMessage(o.ctx.admin, { message: "siapa yang longgar?" });
    const conv = await getConversation(o.ctx.admin, r.conversationId);
    expect(conv.messages.map((m) => m.content)).toEqual(["siapa yang longgar?", "Kapasitas tim hari ini: Member One longgar."]);
    expect(JSON.stringify(conv.messages)).not.toContain("Let me call the tool");
    expect(await db.aiMessage.count({ where: { conversationId: r.conversationId, content: { contains: "Let me call the tool" } } })).toBe(1); // tetap ada untuk konteks/audit
  });

  it("#1 #4 #5 prompt sistem memuat aturan Automation, larangan tampil ID, dan aturan Member", async () => {
    const p = new ScriptedProvider(() => ({ text: "ok", toolCalls: [] }));
    __setTestProvider(p);
    await sendMessage(o.ctx.admin, { message: "halo" });
    const sys = p.calls[0].system;
    // Aturan #12 (versi dengan tool template): buat DRAFT TEMPLATE, jangan bilang fitur tidak ada.
    expect(sys).toContain("template Automation (menu /automation)");
    expect(sys).toContain("create_automation_template_draft");
    expect(sys).toContain("jangan katakan fiturnya tidak ada");
    expect(sys).toContain("JANGAN menampilkan ID internal");
    expect(sys).toContain("hanya karyawan dengan role Member");
  });
});

describe("AI membuat template Automation (task berulang)", () => {
  // Tanggal relatif terhadap HARI INI (WIB) agar guard "tidak boleh sebelum hari ini" teruji dengan benar.
  const today = localDateKey(new Date(), "Asia/Jakarta");
  const start = addDaysKey(today, 1);
  const tpl = (over: Record<string, unknown> = {}) => ({
    name: "Memberi makan ayam", title: "Memberi makan ayam", strategy: "TIME_BASED", frequency: "CUSTOM_INTERVAL", intervalDays: 2,
    startDate: start, estimatedMinutes: 30, holidayPolicy: "NONE", checklist: ["Siapkan pakan", "Isi air minum", "Catat pemberian"], ...over,
  });

  it("chat → draft (template BELUM tersimpan) → KONFIRMASI → template aktif → mesin automation membuat task tiap 2 hari", async () => {
    const s = await standardOrg("tplai");
    await saveAiConfig(s.ctx.admin, null, { name: "Test", provider: "OPENAI", model: "test-model", apiKey: "sk-test-tpl-0000", isActive: true, isDefault: true });
    __setTestProvider(new ScriptedProvider((req, n) => {
      if (n === 1) return { text: "", toolCalls: [{ id: "a1", name: "search_employees", args: { query: "Member One" } }] };
      if (n === 2) {
        const users = JSON.parse((req.messages.at(-1) as { content: string }).content);
        return { text: "", toolCalls: [{ id: "a2", name: "create_automation_template_draft", args: { template: tpl({ assigneeIds: [users[0].id] }) } }] };
      }
      return { text: "Draft template siap ditinjau.", toolCalls: [] };
    }));
    const before = await db.taskTemplate.count({ where: { organizationId: s.org.id } });
    const r = await sendMessage(s.ctx.admin, { message: "tugas Member One memberi makan ayam setiap 2 hari, termasuk akhir pekan" });
    expect(r.drafts).toHaveLength(1);
    const d = r.drafts[0];
    expect(d.actionType).toBe("CREATE_TEMPLATE");
    expect(d.status).toBe("PENDING");
    expect(d.summary).toContain(`Setiap 2 hari, mulai ${start}`);
    expect(d.summary).toContain("Hari libur/akhir pekan: tetap dibuat");
    expect(d.summary).toContain("Member One tplai");
    expect(d.summary).not.toMatch(/cmx|c[a-z0-9]{20,}/); // ringkasan tanpa ID internal
    expect(await db.taskTemplate.count({ where: { organizationId: s.org.id } })).toBe(before); // belum tersimpan

    const key = "tpl-key-0123456789abcdef";
    const res = await confirmDraft(s.ctx.admin, d.id, key);
    const created = (res.result as { template: { id: string } }).template;
    const t = await db.taskTemplate.findUniqueOrThrow({ where: { id: created.id }, include: { assignees: true, checklist: true } });
    expect({ freq: t.frequency, interval: t.intervalDays, holiday: t.holidayPolicy, active: t.isActive, est: t.estimatedMinutes }).toEqual({ freq: "CUSTOM_INTERVAL", interval: 2, holiday: "NONE", active: true, est: 30 });
    expect(t.assignees.map((a) => a.userId)).toEqual([s.m1.id]);
    expect(t.checklist).toHaveLength(3);
    expect(await db.activityLog.count({ where: { entityId: created.id, action: "template.created" } })).toBe(1);
    // Replay idempotent: tidak membuat template kedua.
    expect((await confirmDraft(s.ctx.admin, d.id, key)).replay).toBe(true);
    expect(await db.taskTemplate.count({ where: { organizationId: s.org.id } })).toBe(before + 1);

    // Mesin automation: hari ke-5 sejak mulai → periode H, H+2, H+4 = TEPAT 3 task (holidayPolicy NONE → akhir pekan tetap dibuat;
    // maxActiveTasks dinaikkan di bawah agar tidak ada yang ditunda).
    await db.taskTemplate.update({ where: { id: created.id }, data: { maxActiveTasks: 10 } });
    const stats = await runTemplate(created.id, localTimeToUtc(addDaysKey(start, 4), "09:00", "Asia/Jakarta"));
    expect(stats.created).toBe(3);
    const tasks = await db.task.findMany({ where: { templateId: created.id }, include: { assignees: true } });
    expect(tasks.length).toBe(stats.created);
    expect(tasks.every((x) => x.assignees.some((a) => a.userId === s.m1.id))).toBe(true);
  });

  it("Edit Draft diterapkan saat konfirmasi (interval diubah 2 → 3)", async () => {
    const s = await standardOrg("tpledit");
    const conv = await db.aiConversation.create({ data: { organizationId: s.org.id, userId: s.admin.id, title: "x" } });
    const r = (await executeTool({ ctx: s.ctx.admin, conversationId: conv.id }, "create_automation_template_draft", { template: tpl() }, { provider: "t", model: "t" })) as { output: { draftId: string } };
    const res = await confirmDraft(s.ctx.admin, r.output.draftId, "tpl-edit-0123456789abcd", { template: tpl({ intervalDays: 3 }) });
    const t = await db.taskTemplate.findUniqueOrThrow({ where: { id: (res.result as { template: { id: string } }).template.id } });
    expect(t.intervalDays).toBe(3);
  });

  it("pengaman: tanggal mulai lampau, interval kosong, assignee organisasi lain ditolak; member tidak punya tool ini", async () => {
    const s = await standardOrg("tplguard");
    const conv = await db.aiConversation.create({ data: { organizationId: s.org.id, userId: s.admin.id, title: "x" } });
    const run = (args: unknown) => executeTool({ ctx: s.ctx.admin, conversationId: conv.id }, "create_automation_template_draft", args, { provider: "t", model: "t" }) as Promise<{ output?: unknown; error?: string | null }>;
    const past = await run({ template: tpl({ startDate: addDaysKey(today, -3) }) });
    expect(JSON.stringify(past)).toContain("tidak boleh sebelum hari ini");
    const noInterval = await run({ template: tpl({ intervalDays: null }) });
    expect(JSON.stringify(noInterval)).toContain("Isi interval hari");
    const foreign = await run({ template: tpl({ assigneeIds: [o.m1.id] }) });
    expect(JSON.stringify(foreign)).not.toContain("draftId");
    expect(await db.aiActionDraft.count({ where: { conversationId: conv.id } })).toBe(0);
    expect(toolDefsFor(s.ctx.m1).map((t) => t.name)).not.toContain("create_automation_template_draft");
  });
});
