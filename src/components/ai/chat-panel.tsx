"use client";
/**
 * ==========================================================
 * MODUL       : src/components/ai/chat-panel.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Antarmuka chat AI + kartu draft (KONFIRMASI / EDIT DRAFT / BATALKAN).
 * DIPANGGIL   : floating-assistant.tsx, app/(app)/ai/*
 * MEMANGGIL   : actions/ai.ts
 * RISIKO      : Idempotency key dibuat per klik konfirmasi; server menolak eksekusi kedua.
 * ==========================================================
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Bot, Check, Loader2, Pencil, Send, User, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { sendAiMessageAction, confirmAiDraftAction, cancelAiDraftAction, getConversationAction } from "@/actions/ai";
import { alertError, confirmAction, toastSuccess } from "@/lib/swal";
import { SelectField, optionsFrom } from "@/components/select-field";
import { PRIORITY_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

type Msg = { id: string; role: "USER" | "ASSISTANT"; content: string };
type Draft = { id: string; actionType: string; summary: string; payload: unknown; status: string; result?: unknown; error?: string | null };

const SUGGESTIONS = [
  "Siapa saja anggota tim yang masih memiliki kapasitas kosong hari ini?",
  "Siapa yang sedang overload minggu ini?",
  "Buatkan tugas untuk Budi: cek seluruh data stok gudang minggu ini, estimasi 3 jam, deadline Jumat, prioritas tinggi.",
  "Buatkan rincian subtask untuk implementasi modul inventory.",
];

/**
 * Render jawaban AI sebagai Markdown (tabel, daftar, tebal, judul) — react-markdown + remark-gfm.
 * KEAMANAN:
 *  - react-markdown TIDAK merender HTML mentah (tanpa rehype-raw) → tidak ada innerHTML, aman dari XSS.
 *  - <img> DIBLOKIR: gambar Markdown dari teks AI bisa dipakai prompt injection untuk membocorkan data lewat URL
 *    gambar yang dimuat otomatis. Link tetap boleh (butuh klik user), dibuka di tab baru tanpa referrer.
 * Gaya memakai kelas Tailwind per elemen (tanpa plugin typography) agar ikut tema & mode gelap.
 */
const MD_COMPONENTS: Components = {
  p: ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-1.5 list-disc space-y-0.5 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-1.5 list-decimal space-y-0.5 pl-5">{children}</ol>,
  h1: ({ children }) => <h3 className="mt-2 mb-1 font-semibold">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-2 mb-1 font-semibold">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-2 mb-1 font-semibold">{children}</h4>,
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">{children}</a>,
  code: ({ children }) => <code className="rounded bg-background/60 px-1 py-0.5 font-mono text-[12px]">{children}</code>,
  pre: ({ children }) => <pre className="my-1.5 overflow-x-auto rounded-md bg-background/60 p-2 text-[12px]">{children}</pre>,
  table: ({ children }) => <div className="my-2 overflow-x-auto rounded-md border"><table className="w-full border-collapse text-xs">{children}</table></div>,
  thead: ({ children }) => <thead className="bg-background/50">{children}</thead>,
  th: ({ children }) => <th className="border-b px-2 py-1 text-left font-semibold whitespace-nowrap">{children}</th>,
  td: ({ children }) => <td className="border-b border-border/60 px-2 py-1 align-top">{children}</td>,
  blockquote: ({ children }) => <blockquote className="my-1.5 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>,
};

function RichText({ text }: { text: string }) {
  return (
    <div className="text-sm leading-relaxed break-words">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={MD_COMPONENTS} disallowedElements={["img"]} unwrapDisallowed>
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** Pesan user tetap teks polos (bukan Markdown) — persis seperti yang diketik. */
function PlainText({ text }: { text: string }) {
  return <div className="text-sm leading-relaxed whitespace-pre-wrap break-words">{text}</div>;
}

type DraftTask = { title: string; description?: string | null; priority: string; estimatedMinutes: number; dueDate?: string | null; [k: string]: unknown };
/** Bentuk payload draft CREATE_TEMPLATE (lihat draftTemplateSchema di server/ai/drafts.ts). Validasi penuh tetap di server. */
type DraftTemplate = {
  name: string; title: string; description?: string | null; priority: string; estimatedMinutes: number;
  strategy: string; frequency: string; intervalDays?: number | null; weekdays?: number[] | null; monthDays?: number[] | null;
  startDate: string; endDate?: string | null; dueOffsetDays: number; maxActiveTasks: number; holidayPolicy: string; [k: string]: unknown;
};

// Label tipe draft di kartu. SUMBER kunci: DRAFT_SCHEMAS di server/ai/drafts.ts.
const DRAFT_LABEL: Record<string, string> = { CREATE_TASKS: "Buat Task", UPDATE_TASK: "Ubah Task", CREATE_TEMPLATE: "Task Berulang (Automation)" };
const FREQUENCY_OPTIONS = [{ value: "DAILY", label: "Harian" }, { value: "WEEKLY", label: "Mingguan" }, { value: "MONTHLY", label: "Bulanan" }, { value: "CUSTOM_INTERVAL", label: "Setiap N hari" }];
const HOLIDAY_OPTIONS = [{ value: "NONE", label: "Tetap dibuat" }, { value: "SHIFT_NEXT_WORKDAY", label: "Geser ke hari kerja berikutnya" }, { value: "SKIP", label: "Lewati periode" }];

/** Form edit draft template berulang — field yang paling sering disesuaikan; hari/tanggal kalender tetap dari AI. */
function TemplateDraftForm({ t, set }: { t: DraftTemplate; set: (k: keyof DraftTemplate, v: unknown) => void }) {
  return (
    <div className="grid gap-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-xs">Nama template<Input value={t.name} onChange={(e) => set("name", e.target.value)} /></label>
        <label className="grid gap-1 text-xs">Judul task<Input value={t.title} onChange={(e) => set("title", e.target.value)} /></label>
      </div>
      <label className="grid gap-1 text-xs">Deskripsi<Textarea rows={2} value={t.description ?? ""} onChange={(e) => set("description", e.target.value)} /></label>
      <div className="grid gap-2 sm:grid-cols-3">
        {t.strategy !== "CALENDAR_ANCHORED" && <label className="grid gap-1 text-xs">Frekuensi<SelectField value={t.frequency} onValueChange={(v) => set("frequency", v)} options={FREQUENCY_OPTIONS} /></label>}
        {t.frequency === "CUSTOM_INTERVAL" && t.strategy !== "CALENDAR_ANCHORED" && <label className="grid gap-1 text-xs">Interval (hari)<Input type="number" min={1} value={t.intervalDays ?? 1} onChange={(e) => set("intervalDays", Number(e.target.value))} /></label>}
        <label className="grid gap-1 text-xs">Hari libur/akhir pekan<SelectField value={t.holidayPolicy} onValueChange={(v) => set("holidayPolicy", v)} options={HOLIDAY_OPTIONS} /></label>
      </div>
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="grid gap-1 text-xs">Mulai<Input type="date" value={t.startDate} onChange={(e) => set("startDate", e.target.value)} /></label>
        <label className="grid gap-1 text-xs">Berakhir<Input type="date" value={t.endDate ?? ""} onChange={(e) => set("endDate", e.target.value || null)} /></label>
        <label className="grid gap-1 text-xs">Estimasi (menit)<Input type="number" min={0} value={t.estimatedMinutes} onChange={(e) => set("estimatedMinutes", Number(e.target.value))} /></label>
        <label className="grid gap-1 text-xs">Prioritas<SelectField value={t.priority} onValueChange={(v) => set("priority", v)} options={optionsFrom(PRIORITY_LABEL)} /></label>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-xs">Deadline (+hari kerja)<Input type="number" min={0} value={t.dueOffsetDays} onChange={(e) => set("dueOffsetDays", Number(e.target.value))} /></label>
        <label className="grid gap-1 text-xs">Maks task aktif<Input type="number" min={1} value={t.maxActiveTasks} onChange={(e) => set("maxActiveTasks", Number(e.target.value))} /></label>
      </div>
      <p className="text-[11px] text-muted-foreground">Assignee, checklist, dan hari/tanggal kalender mengikuti draft AI. Ubah lewat chat atau setelah disimpan di menu Automation.</p>
    </div>
  );
}

function DraftEditor({ draft, onClose, onSave }: { draft: Draft; onClose: () => void; onSave: (payload: unknown) => void }) {
  const isCreate = draft.actionType === "CREATE_TASKS";
  const isTemplate = draft.actionType === "CREATE_TEMPLATE";
  const [tasks, setTasks] = useState<DraftTask[]>(() => (isCreate ? structuredClone((draft.payload as { tasks: DraftTask[] }).tasks) : []));
  const [tpl, setTpl] = useState<DraftTemplate | null>(() => (isTemplate ? structuredClone((draft.payload as { template: DraftTemplate }).template) : null));
  const [json, setJson] = useState(() => JSON.stringify(draft.payload, null, 2));
  const set = (i: number, k: keyof DraftTask, v: unknown) => setTasks((ts) => ts.map((t, j) => (j === i ? { ...t, [k]: v } : t)));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>Edit Draft</DialogTitle></DialogHeader>
        {isTemplate && tpl ? (
          <TemplateDraftForm t={tpl} set={(k, v) => setTpl((x) => (x ? { ...x, [k]: v } : x))} />
        ) : isCreate ? (
          <div className="flex flex-col gap-4">
            {tasks.map((t, i) => (
              <div key={i} className="grid gap-2 rounded-lg border p-3">
                <div className="text-xs font-semibold text-muted-foreground">Task #{i + 1}</div>
                <Input value={t.title} onChange={(e) => set(i, "title", e.target.value)} placeholder="Judul" />
                <Textarea value={t.description ?? ""} onChange={(e) => set(i, "description", e.target.value)} placeholder="Deskripsi" rows={2} />
                <div className="grid grid-cols-3 gap-2">
                  <SelectField aria-label="Prioritas" value={t.priority} onValueChange={(p) => set(i, "priority", p)} options={optionsFrom(PRIORITY_LABEL)} />
                  <Input type="number" min={0} value={t.estimatedMinutes} onChange={(e) => set(i, "estimatedMinutes", Number(e.target.value))} title="Estimasi (menit)" />
                  <Input type="date" value={(t.dueDate ?? "").slice(0, 10)} onChange={(e) => set(i, "dueDate", e.target.value || null)} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Textarea className="font-mono text-xs" rows={14} value={json} onChange={(e) => setJson(e.target.value)} />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button
            onClick={() => {
              if (isTemplate) return onSave({ ...(draft.payload as object), template: tpl });
              if (isCreate) return onSave({ ...(draft.payload as object), tasks });
              try { onSave(JSON.parse(json)); } catch { alertError("Format JSON tidak valid."); }
            }}
          >
            Simpan Perubahan Draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DraftCard({ draft, onChange }: { draft: Draft; onChange: (d: Draft) => void }) {
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState<unknown>(undefined);
  const pending = draft.status === "PENDING";

  async function confirm() {
    const ok = await confirmAction({ title: "Jalankan perubahan ini?", html: `<pre style="text-align:left;white-space:pre-wrap;font-size:12px">${escapeHtml(draft.summary)}</pre>`, confirmText: "KONFIRMASI" });
    if (!ok) return;
    setBusy(true);
    // Idempotency key per klik: retry jaringan dengan key yang sama tidak mengeksekusi dua kali.
    const key = crypto.randomUUID().replace(/-/g, "");
    const r = await confirmAiDraftAction(draft.id, key, edited);
    setBusy(false);
    if (!r.ok) { await alertError(r.error); return; }
    toastSuccess("Perubahan berhasil dijalankan");
    onChange({ ...draft, status: "EXECUTED", result: (r.data as { result: unknown }).result });
  }
  async function cancel() {
    setBusy(true);
    const r = await cancelAiDraftAction(draft.id);
    setBusy(false);
    if (!r.ok) return alertError(r.error);
    onChange({ ...draft, status: "CANCELLED" });
  }
  const created = (draft.result as { created?: { id: string; code: string; title: string }[] } | null)?.created;
  const template = (draft.result as { template?: { id: string; name: string } } | null)?.template;
  return (
    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-primary">DRAFT — {DRAFT_LABEL[draft.actionType] ?? draft.actionType}</span>
        <Badge variant={draft.status === "EXECUTED" ? "default" : draft.status === "PENDING" ? "outline" : "secondary"}>{draft.status}{edited !== undefined && pending ? " (diedit)" : ""}</Badge>
      </div>
      <pre className="text-xs leading-relaxed whitespace-pre-wrap">{draft.summary}</pre>
      {created && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {created.map((c) => <Link key={c.id} href={`/tasks/${c.id}`} className="rounded bg-background px-1.5 py-0.5 text-xs text-primary hover:underline">{c.code}</Link>)}
        </div>
      )}
      {template && (
        <div className="mt-2">
          <Link href="/automation" className="rounded bg-background px-1.5 py-0.5 text-xs text-primary hover:underline">Lihat template &quot;{template.name}&quot; di Automation</Link>
        </div>
      )}
      {draft.error && <p className="mt-2 text-xs text-destructive">{draft.error}</p>}
      {pending && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={confirm} disabled={busy}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Konfirmasi</Button>
          <Button size="sm" variant="outline" onClick={() => setEditing(true)} disabled={busy}><Pencil className="size-3.5" /> Edit Draft</Button>
          <Button size="sm" variant="ghost" onClick={cancel} disabled={busy}><X className="size-3.5" /> Batalkan</Button>
        </div>
      )}
      {editing && <DraftEditor draft={{ ...draft, payload: edited ?? draft.payload }} onClose={() => setEditing(false)} onSave={(p) => { setEdited(p); setEditing(false); toastSuccess("Draft diperbarui — tekan Konfirmasi untuk menjalankan"); }} />}
    </div>
  );
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

type Item = { kind: "msg"; msg: Msg } | { kind: "draft"; draft: Draft };

export function ChatPanel({ conversationId: initialId, onConversation, compact }: { conversationId?: string | null; onConversation?: (id: string) => void; compact?: boolean }) {
  const [conversationId, setConversationId] = useState<string | null>(initialId ?? null);
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    if (!initialId) return;
    getConversationAction(initialId).then((r) => {
      if (cancelled || !r.ok) return;
      setConversationId(initialId);
      // Gabungkan pesan & draft berdasarkan waktu agar urutan percakapan terjaga.
      const merged: (Item & { t: number })[] = [
        ...r.data.messages.map((m) => ({ kind: "msg" as const, msg: m as unknown as Msg, t: new Date(m.createdAt).getTime() })),
        ...r.data.drafts.map((d) => ({ kind: "draft" as const, draft: d as unknown as Draft, t: new Date(d.createdAt).getTime() + 1 })),
      ].sort((a, b) => a.t - b.t);
      setItems(merged);
    });
    return () => { cancelled = true; };
  }, [initialId]);

  // WAJIB pakai kurung kurawal: di Chrome terbaru scrollIntoView() mengembalikan Promise. Tanpa kurawal,
  // Promise itu menjadi nilai balik effect → React mengira itu fungsi cleanup → "TypeError: destroy is not a function".
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [items, loading]);

  async function send(text?: string) {
    const message = (text ?? input).trim();
    if (!message || loading) return;
    setInput("");
    setItems((x) => [...x, { kind: "msg", msg: { id: crypto.randomUUID(), role: "USER", content: message } }]);
    setLoading(true);
    const r = await sendAiMessageAction({ conversationId, message }).catch(() => null);
    setLoading(false);
    if (!r || !r.ok) {
      setItems((x) => [...x, { kind: "msg", msg: { id: crypto.randomUUID(), role: "ASSISTANT", content: `⚠️ ${r && !r.ok ? r.error : "Gagal menghubungi server."}` } }]);
      return;
    }
    if (!conversationId) { setConversationId(r.data.conversationId); onConversation?.(r.data.conversationId); }
    setItems((x) => [
      ...x,
      { kind: "msg", msg: { id: crypto.randomUUID(), role: "ASSISTANT", content: r.data.reply } },
      ...r.data.drafts.map((d) => ({ kind: "draft" as const, draft: d as unknown as Draft })),
    ]);
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="thin-scroll flex-1 space-y-3 overflow-y-auto p-3">
        {items.length === 0 && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <div className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary"><Bot className="size-5" /></div>
            <p className="max-w-sm text-sm text-muted-foreground">Saya membantu membuat task, mencari karyawan, menganalisis beban kerja, dan merekomendasikan assignee. Semua perubahan data menunggu KONFIRMASI Anda.</p>
            <div className={cn("grid w-full gap-2", !compact && "sm:grid-cols-2")}>
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => send(s)} className="rounded-lg border bg-background p-2.5 text-left text-xs hover:bg-muted">{s}</button>
              ))}
            </div>
          </div>
        )}
        {items.map((it) =>
          it.kind === "msg" ? (
            <div key={it.msg.id} className={cn("flex gap-2", it.msg.role === "USER" && "flex-row-reverse")}>
              <div className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", it.msg.role === "USER" ? "bg-muted" : "bg-primary/10 text-primary")}>
                {it.msg.role === "USER" ? <User className="size-3.5" /> : <Bot className="size-3.5" />}
              </div>
              <div className={cn("max-w-[85%] min-w-0 rounded-xl px-3 py-2", it.msg.role === "USER" ? "bg-primary text-primary-foreground" : "bg-muted")}>
                {it.msg.role === "USER" ? <PlainText text={it.msg.content} /> : <RichText text={it.msg.content} />}
              </div>
            </div>
          ) : (
            <DraftCard key={it.draft.id} draft={it.draft} onChange={(d) => setItems((x) => x.map((y) => (y.kind === "draft" && y.draft.id === d.id ? { kind: "draft", draft: d } : y)))} />
          ),
        )}
        {loading && <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> AI sedang memproses…</div>}
        <div ref={endRef} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-end gap-2 border-t p-3">
        <Textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          rows={compact ? 2 : 3}
          maxLength={8000}
          placeholder="Tulis perintah… (Enter kirim, Shift+Enter baris baru)"
          className="min-h-0 resize-none"
        />
        <Button type="submit" size="icon" disabled={loading || !input.trim()} aria-label="Kirim"><Send className="size-4" /></Button>
      </form>
    </div>
  );
}
