"use client";
/**
 * ==========================================================
 * MODUL       : src/components/tasks/task-detail-parts.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Bagian interaktif halaman detail task: checklist, assignee, komentar (+mention, polling),
 *               lampiran (upload/preview/hapus), perpanjangan deadline, hapus task, timer live.
 * DIPANGGIL   : app/(app)/tasks/[id]/page.tsx
 * MEMANGGIL   : actions/task.ts, actions/management.ts, /api/tasks/[id]/comments, /api/tasks/[id]/attachments
 * ==========================================================
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CalendarClock, Download, ExternalLink, Eye, FileText, Link2, Loader2, Pencil, Plus, Send, Trash2, Upload, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel, FieldDescription } from "@/components/ui/field";
import { addChecklistAction, toggleChecklistAction, updateChecklistAction, deleteChecklistAction, setAssigneesAction, addCommentAction, editCommentAction, deleteCommentAction, deleteAttachmentAction, deleteTaskAction, addTaskLinkAction, deleteTaskLinkAction } from "@/actions/task";
import { requestExtensionAction } from "@/actions/management";
import { alertError, confirmAction, promptReason, runWithFeedback, toastSuccess } from "@/lib/swal";
import { datetimeLocalWib, formatDateTime, initials, relativeTime, wibLocalToIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SelectField } from "@/components/select-field";

// ------------------------------ Checklist ------------------------------
type CItem = { id: string; title: string; isDone: boolean };
export function ChecklistPanel({ taskId, items, canCheck, canManage, canAdd }: { taskId: string; items: CItem[]; canCheck: boolean; canManage: boolean; canAdd: boolean }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const done = items.filter((i) => i.isDone).length;
  return (
    <div className="flex flex-col gap-2">
      {items.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full bg-emerald-500" style={{ width: `${(done / items.length) * 100}%` }} /></div>
          {done}/{items.length}
        </div>
      )}
      {items.length === 0 && <p className="text-xs text-muted-foreground">Tidak ada checklist (task dapat langsung di-submit).</p>}
      {items.map((i) => (
        <div key={i.id} className="group flex items-center gap-2 rounded-md px-1 py-1 hover:bg-muted/50">
          <Checkbox checked={i.isDone} disabled={!canCheck || busy === i.id} onCheckedChange={async (c) => { setBusy(i.id); await runWithFeedback(() => toggleChecklistAction(i.id, !!c)); setBusy(null); }} />
          <span className={cn("flex-1 text-sm", i.isDone && "text-muted-foreground line-through")}>{i.title}</span>
          {canManage && (
            <span className="flex opacity-0 transition group-hover:opacity-100">
              <Button variant="ghost" size="icon-xs" onClick={async () => { const t = await promptReason({ title: "Ubah checklist", placeholder: i.title, confirmText: "Simpan" }); if (t) await runWithFeedback(() => updateChecklistAction(i.id, t)); }}><Pencil className="size-3" /></Button>
              <Button variant="ghost" size="icon-xs" onClick={async () => { if (await confirmAction({ title: "Hapus item checklist?", text: i.title, danger: true, confirmText: "Hapus" })) await runWithFeedback(() => deleteChecklistAction(i.id)); }}><Trash2 className="size-3" /></Button>
            </span>
          )}
        </div>
      ))}
      {canAdd && (
        <form className="mt-1 flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (!title.trim()) return; setBusy("add"); const ok = await runWithFeedback(() => addChecklistAction(taskId, [title])); setBusy(null); if (ok) setTitle(""); }}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Tambah item checklist…" className="h-8" />
          <Button size="sm" variant="outline" disabled={busy === "add"}><Plus className="size-3.5" /></Button>
        </form>
      )}
    </div>
  );
}

// ------------------------------ Assignee ------------------------------
type U = { id: string; name: string; position?: string | null };
export function AssigneeManager({ taskId, currentIds, users }: { taskId: string; currentIds: string[]; users: U[] }) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<string[]>(currentIds);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button size="xs" variant="outline" onClick={() => { setSel(currentIds); setOpen(true); }}><UserPlus className="size-3" /> Ubah</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Atur Assignee</DialogTitle>
            <DialogDescription>Riwayat & segmen waktu assignee lama tetap tersimpan. Segmen yang sedang berjalan milik assignee yang dilepas akan ditutup.</DialogDescription>
          </DialogHeader>
          <div className="thin-scroll grid max-h-80 gap-1 overflow-y-auto">
            {users.map((u) => (
              <label key={u.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted">
                <Checkbox checked={sel.includes(u.id)} onCheckedChange={(c) => setSel((s) => (c ? [...s, u.id] : s.filter((x) => x !== u.id)))} />
                {u.name} {u.position && <span className="text-xs text-muted-foreground">· {u.position}</span>}
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Batal</Button>
            <Button
              disabled={busy}
              onClick={async () => {
                const removed = currentIds.filter((x) => !sel.includes(x)).length;
                const ok = await confirmAction({ title: "Ubah assignee?", text: `${sel.length} assignee${removed ? `, ${removed} dilepas` : ""}. Semua pihak terkait akan menerima notifikasi.` });
                if (!ok) return;
                setBusy(true);
                const r = await runWithFeedback(() => setAssigneesAction(taskId, sel), "Assignee diperbarui");
                setBusy(false);
                if (r) setOpen(false);
              }}
            >
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ------------------------------ Komentar ------------------------------
type C = { id: string; body: string; createdAt: string; editedAt: string | null; author: { id: string; name: string } };
const MENTION_RE = /@\[([^\]]+)\]\(([a-z0-9]+)\)/g;

function CommentBody({ body }: { body: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of body.matchAll(MENTION_RE)) {
    parts.push(body.slice(last, m.index));
    parts.push(<span key={m.index} className="rounded bg-primary/10 px-1 font-medium text-primary">@{m[1]}</span>);
    last = m.index! + m[0].length;
  }
  parts.push(body.slice(last));
  return <p className="text-sm whitespace-pre-wrap">{parts}</p>;
}

export function CommentsPanel({ taskId, initial, currentUserId, users }: { taskId: string; initial: C[]; currentUserId: string; users: U[] }) {
  const [comments, setComments] = useState<C[]>(initial);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [mentionQ, setMentionQ] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);

  // "Realtime" ringan: polling 15 detik (cukup untuk tim kecil, tanpa infrastruktur websocket).
  useEffect(() => {
    const load = async () => {
      const r = await fetch(`/api/tasks/${taskId}/comments`, { cache: "no-store" }).catch(() => null);
      if (r?.ok) setComments(await r.json());
    };
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [taskId]);

  function onChange(v: string) {
    setText(v);
    const caret = ref.current?.selectionStart ?? v.length;
    const m = /@([\w ]{0,20})$/.exec(v.slice(0, caret));
    setMentionQ(m ? m[1] : null);
  }
  function insertMention(u: U) {
    const caret = ref.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([\w ]{0,20})$/, `@[${u.name}](${u.id}) `);
    setText(before + text.slice(caret));
    setMentionQ(null);
    ref.current?.focus();
  }
  async function submit() {
    if (!text.trim()) return;
    setBusy(true);
    const r = await addCommentAction(taskId, text);
    setBusy(false);
    if (!r.ok) return alertError(r.error);
    setText("");
    const res = await fetch(`/api/tasks/${taskId}/comments`, { cache: "no-store" });
    if (res.ok) setComments(await res.json());
  }
  const candidates = mentionQ !== null ? users.filter((u) => u.name.toLowerCase().includes(mentionQ.toLowerCase())).slice(0, 6) : [];

  return (
    <div id="comments" className="flex flex-col gap-4">
      {comments.length === 0 && <p className="text-xs text-muted-foreground">Belum ada komentar.</p>}
      {comments.map((c) => (
        <div key={c.id} className="flex gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">{initials(c.author.name)}</span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-medium">{c.author.name}</span>
              <span className="text-muted-foreground" title={formatDateTime(c.createdAt)}>{relativeTime(c.createdAt)}{c.editedAt && " · diedit"}</span>
              {c.author.id === currentUserId && (
                <span className="ml-auto flex gap-0.5">
                  <Button variant="ghost" size="icon-xs" onClick={async () => { const t = await promptReason({ title: "Edit komentar", placeholder: c.body, confirmText: "Simpan" }); if (t) { const ok = await runWithFeedback(() => editCommentAction(c.id, t)); if (ok) setComments((x) => x.map((y) => (y.id === c.id ? { ...y, body: t, editedAt: new Date().toISOString() } : y))); } }}><Pencil className="size-3" /></Button>
                  <Button variant="ghost" size="icon-xs" onClick={async () => { if (await confirmAction({ title: "Hapus komentar?", danger: true, confirmText: "Hapus" })) { const ok = await runWithFeedback(() => deleteCommentAction(c.id)); if (ok) setComments((x) => x.filter((y) => y.id !== c.id)); } }}><Trash2 className="size-3" /></Button>
                </span>
              )}
            </div>
            <CommentBody body={c.body} />
          </div>
        </div>
      ))}
      <div className="relative">
        <Textarea ref={ref} value={text} onChange={(e) => onChange(e.target.value)} rows={3} placeholder="Tulis komentar… ketik @ untuk menyebut rekan" maxLength={10000} />
        {candidates.length > 0 && (
          <div className="absolute bottom-full left-0 z-10 mb-1 w-60 rounded-lg border bg-popover p-1 shadow-md">
            {candidates.map((u) => <button key={u.id} type="button" className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-muted" onClick={() => insertMention(u)}>{u.name}</button>)}
          </div>
        )}
        <div className="mt-2 flex justify-end"><Button size="sm" onClick={submit} disabled={busy || !text.trim()}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />} Kirim</Button></div>
      </div>
    </div>
  );
}

// ------------------------------ Lampiran ------------------------------
type A = { id: string; originalName: string; mimeType: string; sizeBytes: number; uploaderId: string; createdAt: string };
const PREVIEW = /^image\/|application\/pdf|text\/plain/;
export function AttachmentsPanel({ taskId, items, canUpload, canManage, currentUserId }: { taskId: string; items: A[]; canUpload: boolean; canManage: boolean; currentUserId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  async function upload(f: File) {
    setBusy(true);
    const fd = new FormData();
    fd.append("file", f);
    const r = await fetch(`/api/tasks/${taskId}/attachments`, { method: "POST", body: fd }).catch(() => null);
    setBusy(false);
    if (!r) return alertError("Gagal mengunggah (jaringan).");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return alertError(j.error ?? "Gagal mengunggah.");
    toastSuccess("Lampiran diunggah");
    router.refresh();
  }
  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 && <p className="text-xs text-muted-foreground">Belum ada lampiran.</p>}
      {items.map((a) => (
        <div key={a.id} className="flex items-center gap-2 rounded-md border px-2 py-1.5">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm">{a.originalName}</div>
            <div className="text-[11px] text-muted-foreground">{(a.sizeBytes / 1024).toFixed(0)} KB · {relativeTime(a.createdAt)}</div>
          </div>
          {PREVIEW.test(a.mimeType) && <Button variant="ghost" size="icon-xs" asChild title="Pratinjau"><a href={`/api/attachments/${a.id}?inline=1`} target="_blank" rel="noopener"><Eye className="size-3.5" /></a></Button>}
          <Button variant="ghost" size="icon-xs" asChild title="Unduh"><a href={`/api/attachments/${a.id}`}><Download className="size-3.5" /></a></Button>
          {(a.uploaderId === currentUserId || canManage) && (
            <Button variant="ghost" size="icon-xs" title="Hapus" onClick={async () => { if (await confirmAction({ title: "Hapus lampiran?", text: a.originalName, danger: true, confirmText: "Hapus" })) await runWithFeedback(() => deleteAttachmentAction(a.id)); }}><Trash2 className="size-3.5" /></Button>
          )}
        </div>
      ))}
      {canUpload && (
        <>
          <input ref={inputRef} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.log,.csv,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx" />
          <Button size="sm" variant="outline" className="w-fit" disabled={busy} onClick={() => inputRef.current?.click()}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />} Unggah file</Button>
          <p className="text-[11px] text-muted-foreground">Maks {process.env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? 10} MB · gambar, PDF, dokumen Office, CSV, TXT, ZIP.</p>
        </>
      )}
    </div>
  );
}

// ------------------------------ Link laporan ------------------------------
type L = { id: string; url: string; title: string | null; createdById: string; createdAt: string };

/** Nama domain untuk ditampilkan (mis. "docs.google.com"). URL sudah divalidasi http(s) di server. */
function hostOf(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

/**
 * Link laporan/bukti kerja (Google Drive, Docs, Sheets, dll). OPSIONAL — tidak memblokir SUBMIT.
 * KEAMANAN: href hanya berasal dari URL http(s) tervalidasi server; dibuka di tab baru tanpa referrer/opener.
 */
export function LinksPanel({ taskId, items, canAdd, canManage, currentUserId }: { taskId: string; items: L[]; canAdd: boolean; canManage: boolean; currentUserId: string }) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    const ok = await runWithFeedback(() => addTaskLinkAction(taskId, { url, title }));
    setBusy(false);
    if (ok) { setUrl(""); setTitle(""); }
  }
  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 && <p className="text-xs text-muted-foreground">Belum ada link laporan.</p>}
      {items.map((l) => (
        <div key={l.id} className="flex items-center gap-2 rounded-md border px-2 py-1.5">
          <Link2 className="size-4 shrink-0 text-primary" />
          <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 hover:underline" title={l.url}>
            <div className="truncate text-sm font-medium">{l.title || hostOf(l.url)}</div>
            <div className="truncate text-[11px] text-muted-foreground">{hostOf(l.url)} · {relativeTime(l.createdAt)}</div>
          </a>
          <Button variant="ghost" size="icon-xs" asChild title="Buka di tab baru"><a href={l.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" /></a></Button>
          {canAdd && (l.createdById === currentUserId || canManage) && (
            <Button variant="ghost" size="icon-xs" title="Hapus" onClick={async () => { if (await confirmAction({ title: "Hapus link?", text: l.title || l.url, danger: true, confirmText: "Hapus" })) await runWithFeedback(() => deleteTaskLinkAction(l.id)); }}><Trash2 className="size-3.5" /></Button>
          )}
        </div>
      ))}
      {canAdd && (
        <form onSubmit={add} className="mt-1 flex flex-col gap-1.5">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/…" inputMode="url" aria-label="URL laporan" maxLength={2048} />
          <div className="flex gap-1.5">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Judul (opsional), mis. Laporan stok minggu 48" aria-label="Judul link" maxLength={200} />
            <Button type="submit" size="sm" variant="outline" disabled={busy || !url.trim()}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Tambah</Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Opsional — lampirkan link laporan (Google Drive/Docs/Sheets, dll) sebelum SUBMIT agar reviewer mudah memeriksa. Pastikan akses link dapat dibuka reviewer.</p>
        </form>
      )}
    </div>
  );
}

// ------------------------------ Perpanjangan deadline ------------------------------
export function ExtensionButton({ taskId, dueDate, attachments }: { taskId: string; dueDate: string | null; attachments: { id: string; originalName: string }[] }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ date: dueDate ? datetimeLocalWib(new Date(new Date(dueDate).getTime() + 2 * 86400000)) : "", reason: "", minutes: 0, evidence: "" });
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><CalendarClock className="size-3.5" /> Minta Perpanjangan</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Perpanjangan Deadline</DialogTitle>
            <DialogDescription>Deadline saat ini: {formatDateTime(dueDate)}. Deadline awal tetap tercatat untuk penilaian ketepatan waktu.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field><FieldLabel>Deadline baru (WIB)</FieldLabel><Input type="datetime-local" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
            <Field><FieldLabel>Tambahan estimasi (menit)</FieldLabel><Input type="number" min={0} step={15} value={v.minutes} onChange={(e) => setV({ ...v, minutes: Number(e.target.value) })} /></Field>
            <Field><FieldLabel>Alasan</FieldLabel><Textarea rows={3} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} placeholder="Jelaskan kendala yang menyebabkan perlu perpanjangan" /></Field>
            {attachments.length > 0 && (
              <Field>
                <FieldLabel>Bukti pendukung (opsional)</FieldLabel>
                <SelectField value={v.evidence} onValueChange={(evidence) => setV({ ...v, evidence })} emptyLabel="— tidak ada —" options={attachments.map((a) => ({ value: a.id, label: a.originalName }))} />
                <FieldDescription>Unggah bukti sebagai lampiran task terlebih dahulu.</FieldDescription>
              </Field>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Batal</Button>
            <Button
              disabled={busy}
              onClick={async () => {
                const iso = wibLocalToIso(v.date);
                if (!iso) return alertError("Isi deadline baru.");
                setBusy(true);
                const ok = await runWithFeedback(() => requestExtensionAction({ taskId, requestedDueDate: iso, reason: v.reason, additionalMinutes: v.minutes, evidenceAttachmentId: v.evidence || null }), "Permintaan perpanjangan dikirim");
                setBusy(false);
                if (ok) setOpen(false);
              }}
            >
              Kirim Permintaan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function DeleteTaskButton({ taskId, code }: { taskId: string; code: string }) {
  const router = useRouter();
  return (
    <Button
      size="sm"
      variant="destructive"
      onClick={async () => {
        if (!(await confirmAction({ title: `Hapus ${code}?`, text: "Task akan dihapus (soft delete) dan tercatat di activity log.", danger: true, confirmText: "Hapus" }))) return;
        const ok = await runWithFeedback(() => deleteTaskAction(taskId), "Task dihapus");
        if (ok) router.push("/tasks");
      }}
    >
      <Trash2 className="size-3.5" /> Hapus
    </Button>
  );
}

/** Timer tampilan (durasi kalender sejak segmen dimulai). Nilai resmi = jam kerja dari server. */
export function LiveTimer({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
  const hh = String(Math.floor(s / 3600)).padStart(2, "0"), mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0"), ss = String(s % 60).padStart(2, "0");
  return <span className="font-mono tabular-nums">{hh}:{mm}:{ss}</span>;
}
