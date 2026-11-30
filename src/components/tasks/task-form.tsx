"use client";
/**
 * ==========================================================
 * MODUL       : src/components/tasks/task-form.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Form buat/ubah task (React Hook Form + Zod) + panel Rekomendasi Assignee (Smart Distribution).
 * DIPANGGIL   : /tasks/new, /tasks/[id]/edit
 * MEMANGGIL   : actions/task.ts (createTaskAction, updateTaskAction, recommendAssigneesAction)
 * CATATAN     : Admin tetap memutuskan assignee — rekomendasi tidak pernah meng-assign otomatis.
 * ==========================================================
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, Controller, useFieldArray, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2, Plus, Sparkles, Trash2, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { createTaskAction, updateTaskAction, recommendAssigneesAction, recordRecommendationChoiceAction } from "@/actions/task";
import { alertError, confirmAction, toastSuccess } from "@/lib/swal";
import { PRIORITY_LABEL, formatMinutes, formatPercent, wibLocalToIso } from "@/lib/format";
import { UtilBar } from "@/components/common";

type Opt = { id: string; name: string; position?: string | null };

const formSchema = z
  .object({
    title: z.string().trim().min(3, "Judul minimal 3 karakter").max(200),
    description: z.string().max(20000).optional(),
    projectId: z.string().optional(),
    categoryId: z.string().optional(),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]),
    estimatedMinutes: z.coerce.number<number>().int().min(0).max(10000),
    startDate: z.string().optional(),
    dueDate: z.string().optional(),
    assigneeIds: z.array(z.string()),
    checklist: z.array(z.object({ title: z.string().max(255) })),
    tags: z.string().optional(),
  })
  .refine((v) => !v.startDate || !v.dueDate || v.startDate <= v.dueDate, { message: "Tanggal mulai harus sebelum deadline", path: ["dueDate"] });
type FormValues = z.infer<typeof formSchema>;

type Rec = { userId: string; name: string; score: number; fits: boolean; freeMinutes: number; utilization: number; activeCount: number; todoCount: number; overdueCount: number; reasons: string[]; warnings: string[] };

export function TaskForm({
  mode,
  taskId,
  defaults,
  projects,
  categories,
  users,
  canAssign,
  canRecommend,
}: {
  mode: "create" | "edit";
  taskId?: string;
  defaults?: Partial<FormValues>;
  projects: Opt[];
  categories: Opt[];
  users: Opt[];
  canAssign: boolean;
  canRecommend: boolean;
}) {
  const router = useRouter();
  const { register, handleSubmit, control, getValues, setValue, formState } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { title: "", description: "", priority: "NORMAL", estimatedMinutes: 60, assigneeIds: [], checklist: [], tags: "", ...defaults },
  });
  const checklist = useFieldArray({ control, name: "checklist" });
  const assigneeIds = useWatch({ control, name: "assigneeIds" });
  const estimatedMinutes = useWatch({ control, name: "estimatedMinutes" });
  const [recs, setRecs] = useState<Rec[] | null>(null);
  const [recLoading, setRecLoading] = useState(false);

  async function recommend() {
    setRecLoading(true);
    const r = await recommendAssigneesAction({ estimatedMinutes: getValues("estimatedMinutes"), dueDate: wibLocalToIso(getValues("dueDate")), categoryId: getValues("categoryId") || null });
    setRecLoading(false);
    if (!r.ok) return alertError(r.error);
    setRecs(r.data as unknown as Rec[]);
  }

  async function pick(rec: Rec) {
    if (!rec.fits) {
      const ok = await confirmAction({ title: `Kapasitas ${rec.name} tidak cukup`, text: `Sisa kapasitas sebelum deadline ${formatMinutes(rec.freeMinutes)}. Tetap pilih?`, icon: "warning" });
      if (!ok) return;
    }
    if (!assigneeIds.includes(rec.userId)) setValue("assigneeIds", mode === "create" && assigneeIds.length === 0 ? [rec.userId] : [...assigneeIds, rec.userId]);
    if (taskId) void recordRecommendationChoiceAction(taskId, rec.userId);
  }

  const onSubmit = handleSubmit(async (v) => {
    const tags = (v.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    const base = {
      title: v.title,
      description: v.description || null,
      projectId: v.projectId || null,
      categoryId: v.categoryId || null,
      priority: v.priority,
      estimatedMinutes: v.estimatedMinutes,
      startDate: wibLocalToIso(v.startDate),
      dueDate: wibLocalToIso(v.dueDate),
      tags,
    };
    if (mode === "create") {
      if (v.assigneeIds.length > 1) {
        const ok = await confirmAction({ title: "Task multi-assignee?", text: `Estimasi ${formatMinutes(v.estimatedMinutes)} dibagi rata ke ${v.assigneeIds.length} orang sebagai dasar perencanaan. Setiap assignee mendapat poin penuh saat approve.` });
        if (!ok) return;
      }
      const r = await createTaskAction({ ...base, assigneeIds: v.assigneeIds, checklist: v.checklist.map((c) => c.title.trim()).filter(Boolean) });
      if (!r.ok) return alertError(r.error);
      toastSuccess(`Task ${r.data.code} dibuat`);
      router.push(`/tasks/${r.data.id}`);
    } else {
      const r = await updateTaskAction(taskId!, base);
      if (!r.ok) return alertError(r.error);
      toastSuccess("Task diperbarui");
      router.push(`/tasks/${taskId}`);
    }
  });

  const userName = (id: string) => users.find((u) => u.id === id)?.name ?? id;

  return (
    <form onSubmit={onSubmit} className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <Card>
        <CardContent>
          <FieldGroup>
            <Field data-invalid={!!formState.errors.title}>
              <FieldLabel htmlFor="title">Judul</FieldLabel>
              <Input id="title" {...register("title")} placeholder="Contoh: Pengecekan data stok gudang" />
              <FieldError errors={[formState.errors.title]} />
            </Field>
            <Field>
              <FieldLabel htmlFor="description">Deskripsi</FieldLabel>
              <Textarea id="description" rows={5} {...register("description")} placeholder="Detail pekerjaan, kriteria selesai, referensi…" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Project</FieldLabel>
                <Controller control={control} name="projectId" render={({ field }) => (
                  <Select value={field.value || "none"} onValueChange={(v) => field.onChange(v === "none" ? "" : v)}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">Tanpa project</SelectItem>{projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                  </Select>
                )} />
              </Field>
              <Field>
                <FieldLabel>Kategori</FieldLabel>
                <Controller control={control} name="categoryId" render={({ field }) => (
                  <Select value={field.value || "none"} onValueChange={(v) => field.onChange(v === "none" ? "" : v)}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">Tanpa kategori</SelectItem>{categories.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                  </Select>
                )} />
              </Field>
              <Field>
                <FieldLabel>Prioritas</FieldLabel>
                <Controller control={control} name="priority" render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(PRIORITY_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                  </Select>
                )} />
              </Field>
              <Field data-invalid={!!formState.errors.estimatedMinutes}>
                <FieldLabel htmlFor="est">Estimasi (menit)</FieldLabel>
                <Input id="est" type="number" min={0} step={15} {...register("estimatedMinutes")} />
                <FieldDescription>≈ {formatMinutes(Number(estimatedMinutes) || 0)} · dasar perhitungan workload</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="start">Tanggal mulai (WIB)</FieldLabel>
                <Input id="start" type="datetime-local" {...register("startDate")} />
              </Field>
              <Field data-invalid={!!formState.errors.dueDate}>
                <FieldLabel htmlFor="due">Deadline (WIB)</FieldLabel>
                <Input id="due" type="datetime-local" {...register("dueDate")} />
                <FieldError errors={[formState.errors.dueDate]} />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="tags">Tag</FieldLabel>
              <Input id="tags" {...register("tags")} placeholder="pisahkan dengan koma, contoh: gudang, audit" />
            </Field>
            {mode === "create" && (
              <Field>
                <FieldLabel>Checklist</FieldLabel>
                <div className="flex flex-col gap-2">
                  {checklist.fields.map((f, i) => (
                    <div key={f.id} className="flex gap-2">
                      <Input {...register(`checklist.${i}.title` as const)} placeholder={`Langkah ${i + 1}`} />
                      <Button type="button" variant="ghost" size="icon" onClick={() => checklist.remove(i)}><Trash2 className="size-4" /></Button>
                    </div>
                  ))}
                  <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => checklist.append({ title: "" })}><Plus className="size-3.5" /> Tambah item</Button>
                  <FieldDescription>Semua checklist wajib selesai sebelum task dapat di-SUBMIT.</FieldDescription>
                </div>
              </Field>
            )}
          </FieldGroup>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4">
        {mode === "create" && canAssign && (
          <Card>
            <CardHeader>
              <CardTitle>Assignee</CardTitle>
              <CardDescription>Default satu assignee. Tambah lebih dari satu hanya bila butuh kolaborasi.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-1.5">
                {assigneeIds.length === 0 && <span className="text-xs text-muted-foreground">Belum ada assignee</span>}
                {assigneeIds.map((id) => (
                  <span key={id} className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs text-primary">
                    {userName(id)}
                    <button type="button" onClick={() => setValue("assigneeIds", assigneeIds.filter((x) => x !== id))} aria-label="Hapus"><X className="size-3" /></button>
                  </span>
                ))}
              </div>
              <Popover>
                <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" className="w-fit"><UserPlus className="size-3.5" /> Pilih manual</Button></PopoverTrigger>
                <PopoverContent className="thin-scroll max-h-72 w-64 overflow-y-auto p-1">
                  {users.map((u) => (
                    <label key={u.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted">
                      <Checkbox checked={assigneeIds.includes(u.id)} onCheckedChange={(c) => setValue("assigneeIds", c ? [...assigneeIds, u.id] : assigneeIds.filter((x) => x !== u.id))} />
                      <span className="min-w-0"><span className="block truncate">{u.name}</span>{u.position && <span className="block truncate text-[11px] text-muted-foreground">{u.position}</span>}</span>
                    </label>
                  ))}
                </PopoverContent>
              </Popover>
            </CardContent>
          </Card>
        )}
        {canRecommend && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Sparkles className="size-4 text-primary" /> Rekomendasi Assignee</CardTitle>
              <CardDescription>Berdasarkan kapasitas sebelum deadline, beban, skill kategori & riwayat (pendukung).</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Button type="button" variant="secondary" size="sm" onClick={recommend} disabled={recLoading}>{recLoading && <Loader2 className="size-3.5 animate-spin" />} Hitung rekomendasi</Button>
              {recs?.length === 0 && <p className="text-xs text-muted-foreground">Tidak ada kandidat.</p>}
              {recs?.slice(0, 6).map((r, i) => (
                <div key={r.userId} className="rounded-lg border p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{i + 1}. {r.name}</div>
                      <div className="text-[11px] text-muted-foreground">Skor {r.score} · bebas {formatMinutes(r.freeMinutes)} · {r.activeCount} aktif</div>
                    </div>
                    {mode === "create" && canAssign && <Button type="button" size="xs" variant={assigneeIds.includes(r.userId) ? "secondary" : "default"} onClick={() => pick(r)}>{assigneeIds.includes(r.userId) ? "Dipilih" : "Pilih"}</Button>}
                  </div>
                  <UtilBar value={r.utilization} className="mt-2" />
                  <div className="mt-1 text-[11px] text-muted-foreground">Utilisasi {formatPercent(r.utilization)}</div>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-muted-foreground">{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => router.back()}>Batal</Button>
          <Button type="submit" className="flex-1" disabled={formState.isSubmitting}>{formState.isSubmitting && <Loader2 className="size-4 animate-spin" />}{mode === "create" ? "Buat Task" : "Simpan Perubahan"}</Button>
        </div>
      </div>
    </form>
  );
}
