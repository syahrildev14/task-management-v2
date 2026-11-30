"use client";
/** MODUL : src/app/(app)/settings/ai/client.tsx — dialog konfigurasi provider AI (+ ambil daftar model/combo dari provider). Field API key write-only. */
import { useState } from "react";
import { ListRestart, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { saveAiConfigAction, deleteAiConfigAction, listAiModelsAction } from "@/actions/ai";
// import type saja: provider.ts bersifat server-only, tipe dihapus saat kompilasi sehingga aman di client.
import type { ProviderModel } from "@/server/ai/provider";
import { alertError, confirmAction, runWithFeedback } from "@/lib/swal";
import { SelectField } from "@/components/select-field";

type C = { id?: string; name: string; provider: "OPENAI" | "ANTHROPIC" | "OPENAI_COMPATIBLE" | "GEMINI"; model: string; baseUrl: string; temperature: number; maxTokens: number; isActive: boolean; isDefault: boolean };
const EMPTY: C = { name: "Default", provider: "ANTHROPIC", model: "claude-sonnet-5-5", baseUrl: "", temperature: 0.2, maxTokens: 2048, isActive: true, isDefault: true };
const PROVIDER_OPTIONS = [
  { value: "ANTHROPIC", label: "Anthropic (Claude)" },
  { value: "GEMINI", label: "Google Gemini" },
  { value: "OPENAI", label: "OpenAI" },
  { value: "OPENAI_COMPATIBLE", label: "OpenAI-compatible" },
];
// Placeholder model per provider (hanya saran; admin bebas mengisi model lain).
const MODEL_HINT: Record<string, string> = {
  ANTHROPIC: "contoh: claude-sonnet-5-5",
  GEMINI: "isi nama model dari Google AI Studio (aistudio.google.com), mis. keluarga gemini-*-flash / gemini-*-pro",
  OPENAI: "isi nama model OpenAI yang tersedia di akun Anda",
  OPENAI_COMPATIBLE: "nama model di endpoint Anda",
};
// Placeholder base URL = default yang dipakai server bila dikosongkan (lihat server/ai/provider.ts).
const BASE_URL_HINT: Record<string, string> = {
  ANTHROPIC: "https://api.anthropic.com",
  GEMINI: "https://generativelanguage.googleapis.com/v1beta/openai",
  OPENAI: "https://api.openai.com/v1",
  OPENAI_COMPATIBLE: "https://host-anda/v1",
};

export function AiConfigDialog({ config }: { config?: C }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<C>(config ?? EMPTY);
  const [apiKey, setApiKey] = useState("");
  // Daftar model dari provider (mis. model & combo 9router). null = belum diambil.
  const [models, setModels] = useState<ProviderModel[] | null>(null);
  const [modelFilter, setModelFilter] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const q = modelFilter.trim().toLowerCase();
  const filteredModels = (models ?? []).filter((m) => !q || m.id.toLowerCase().includes(q) || m.ownedBy?.toLowerCase().includes(q));

  // Key: yang sedang diketik, atau (bila kosong saat Ubah) key tersimpan — diambil di SERVER lewat configId.
  async function fetchModels() {
    setLoadingModels(true);
    const r = await listAiModelsAction({ configId: config?.id ?? null, provider: v.provider, baseUrl: v.baseUrl || null, apiKey: apiKey || undefined }).catch(() => null);
    setLoadingModels(false);
    if (!r) return alertError("Gagal menghubungi server.");
    if (!r.ok) return alertError(r.error);
    setModels(r.data);
    setModelFilter("");
  }
  return (
    <>
      {config ? <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Pencil className="size-3.5" /> Ubah</Button> : <Button onClick={() => setOpen(true)}><Plus className="size-4" /> Tambah Provider</Button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{config ? "Ubah" : "Tambah"} AI Provider</DialogTitle><DialogDescription>API key disimpan terenkripsi. Kosongkan saat mengubah untuk mempertahankan key lama.</DialogDescription></DialogHeader>
          <FieldGroup>
            <div className="grid grid-cols-2 gap-3">
              <Field><FieldLabel>Nama</FieldLabel><Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
              <Field><FieldLabel>Provider</FieldLabel><SelectField
                  value={v.provider}
                  // Model contoh Anthropic (EMPTY.model) tidak berlaku di provider lain → dikosongkan agar admin mengisi model yang benar.
                  // Model yang diketik admin sendiri tetap dipertahankan.
                  onValueChange={(p) => {
                    setV({ ...v, provider: p as C["provider"], model: v.model === EMPTY.model && p !== "ANTHROPIC" ? "" : v.model });
                    setModels(null); // daftar model milik provider lama tidak berlaku lagi
                  }}
                  options={PROVIDER_OPTIONS}
                /></Field>
            </div>
            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel>Model</FieldLabel>
                <Button type="button" size="xs" variant="outline" disabled={loadingModels} onClick={fetchModels}>
                  {loadingModels ? <Loader2 className="size-3 animate-spin" /> : <ListRestart className="size-3" />} Ambil daftar model
                </Button>
              </div>
              {models && (
                <div className="flex flex-col gap-1.5 rounded-lg border border-dashed p-2">
                  <Input value={modelFilter} onChange={(e) => setModelFilter(e.target.value)} placeholder={`Cari di ${models.length} model/combo…`} className="h-7 text-xs" aria-label="Cari model" />
                  <SelectField
                    aria-label="Pilih model dari provider"
                    value={filteredModels.some((m) => m.id === v.model) ? v.model : ""}
                    onValueChange={(id) => id && setV({ ...v, model: id })}
                    placeholder={filteredModels.length ? "— pilih model / combo —" : "Tidak ada yang cocok"}
                    options={filteredModels.slice(0, 200).map((m) => ({ value: m.id, label: m.ownedBy ? `${m.id}  ·  ${m.ownedBy}` : m.id }))}
                  />
                  {filteredModels.length > 200 && <span className="text-[11px] text-muted-foreground">Menampilkan 200 dari {filteredModels.length}. Persempit dengan pencarian.</span>}
                </div>
              )}
              <Input value={v.model} onChange={(e) => setV({ ...v, model: e.target.value })} aria-label="Nama model" />
              <FieldDescription>{MODEL_HINT[v.provider]}</FieldDescription>
            </Field>
            <Field><FieldLabel>API key</FieldLabel><Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={config ? "•••••••• (tidak diubah)" : ""} /></Field>
            <Field><FieldLabel>Base URL {v.provider === "OPENAI_COMPATIBLE" ? "(wajib)" : "(opsional)"}</FieldLabel><Input value={v.baseUrl} onChange={(e) => setV({ ...v, baseUrl: e.target.value })} placeholder={BASE_URL_HINT[v.provider]} />{v.provider === "GEMINI" && <FieldDescription>Kosongkan untuk memakai endpoint resmi Google. API key dibuat di Google AI Studio.</FieldDescription>}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field><FieldLabel>Temperature</FieldLabel><Input type="number" step={0.1} min={0} max={2} value={v.temperature} onChange={(e) => setV({ ...v, temperature: Number(e.target.value) })} /></Field>
              <Field><FieldLabel>Max token</FieldLabel><Input type="number" min={256} max={32000} value={v.maxTokens} onChange={(e) => setV({ ...v, maxTokens: Number(e.target.value) })} /></Field>
            </div>
            <div className="flex gap-6">
              <Field orientation="horizontal"><Switch checked={v.isActive} onCheckedChange={(c) => setV({ ...v, isActive: c })} /><FieldLabel>Aktif</FieldLabel></Field>
              <Field orientation="horizontal"><Switch checked={v.isDefault} onCheckedChange={(c) => setV({ ...v, isDefault: c })} /><FieldLabel>Default</FieldLabel></Field>
            </div>
          </FieldGroup>
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Batal</Button><Button onClick={async () => { const ok = await runWithFeedback(() => saveAiConfigAction(config?.id ?? null, { ...v, baseUrl: v.baseUrl || null, apiKey: apiKey || undefined })); if (ok) { setOpen(false); setApiKey(""); } }}>Simpan</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function DeleteAiConfigButton({ id }: { id: string }) {
  return <Button size="sm" variant="ghost" onClick={async () => { if (await confirmAction({ title: "Hapus konfigurasi AI?", danger: true, confirmText: "Hapus" })) await runWithFeedback(() => deleteAiConfigAction(id)); }}><Trash2 className="size-3.5" /></Button>;
}
