"use client";
/** MODUL : src/app/(app)/settings/client.tsx — form system settings & pengelola kategori. */
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { saveSettingsAction } from "@/actions/management";
import { upsertCategoryAction } from "@/actions/task";
import { runWithFeedback } from "@/lib/swal";
import type { SystemSettings } from "@/server/services/settings.service";

type FieldDef<S extends keyof SystemSettings> = { section: S; key: keyof SystemSettings[S]; label: string; hint: string; step?: number };
const F = <S extends keyof SystemSettings>(d: FieldDef<S>) => d;

const FIELDS = [
  F({ section: "workload", key: "overloadUtilization", label: "Batas overload (rasio)", hint: "1 = 100% kapasitas", step: 0.05 }),
  F({ section: "workload", key: "warningUtilization", label: "Batas mendekati penuh (rasio)", hint: "0.85 = 85%", step: 0.05 }),
  F({ section: "workload", key: "deadlineClusterCount", label: "Deadline menumpuk / hari", hint: "jumlah deadline pada satu hari" }),
  F({ section: "workload", key: "overdueCount", label: "Warning overdue minimal", hint: "jumlah task overdue" }),
  F({ section: "workload", key: "imbalanceDelta", label: "Selisih dari rata-rata tim", hint: "0.4 = 40 poin persen", step: 0.05 }),
  F({ section: "workload", key: "staleHours", label: "Tanpa progres (jam kerja)", hint: "task dianggap macet" }),
  F({ section: "workload", key: "horizonDays", label: "Horizon perencanaan (hari)", hint: "default halaman workload" }),
  F({ section: "automation", key: "catchUpDays", label: "Jendela catch-up automation (hari)", hint: "periode terlewat lebih lama tidak dibuat" }),
  F({ section: "notification", key: "deadlineReminderHours", label: "Pengingat deadline (jam sebelum)", hint: "notifikasi deadline mendekat" }),
  F({ section: "ai", key: "messagesPerHour", label: "Batas pesan AI / user / jam", hint: "kontrol biaya & penyalahgunaan" }),
  F({ section: "ai", key: "draftTtlMinutes", label: "Masa berlaku draft AI (menit)", hint: "draft kedaluwarsa bila tidak dikonfirmasi" }),
  F({ section: "ai", key: "timeoutSeconds", label: "Timeout permintaan AI (detik)", hint: "batas waktu ke provider" }),
];

const SECTION_LABEL: Record<string, string> = { workload: "Workload Warning", automation: "Automation", notification: "Notifikasi", ai: "AI Assistant" };

export function SettingsForm({ initial }: { initial: SystemSettings }) {
  const [s, setS] = useState<SystemSettings>(initial);
  const sections = [...new Set(FIELDS.map((f) => f.section))];
  return (
    <Card>
      <CardHeader><CardTitle>Threshold & Batas</CardTitle><CardDescription>Perubahan tercatat di activity log.</CardDescription></CardHeader>
      <CardContent className="flex flex-col gap-6">
        {sections.map((sec) => (
          <div key={sec}>
            <div className="mb-2 text-sm font-semibold">{SECTION_LABEL[sec]}</div>
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.filter((f) => f.section === sec).map((f) => (
                <Field key={String(f.key)}>
                  <FieldLabel>{f.label}</FieldLabel>
                  <Input type="number" step={f.step ?? 1} value={(s[f.section] as Record<string, number>)[f.key as string]} onChange={(e) => setS({ ...s, [f.section]: { ...s[f.section], [f.key]: Number(e.target.value) } })} />
                  <FieldDescription>{f.hint}</FieldDescription>
                </Field>
              ))}
            </div>
          </div>
        ))}
        <Button className="w-fit" onClick={() => runWithFeedback(() => saveSettingsAction(s))}>Simpan Pengaturan</Button>
      </CardContent>
    </Card>
  );
}

export function CategoryManager({ categories }: { categories: { id: string; name: string; color: string }[] }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState("#64748b");
  return (
    <div className="flex flex-col gap-2">
      {categories.map((c) => <div key={c.id} className="flex items-center gap-2 text-sm"><span className="size-3 rounded" style={{ background: c.color }} />{c.name}</div>)}
      <form className="mt-2 flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (await runWithFeedback(() => upsertCategoryAction({ name, color }))) setName(""); }}>
        <Input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="w-12 p-1" />
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Kategori baru" />
        <Button size="sm" type="submit"><Plus className="size-3.5" /></Button>
      </form>
    </div>
  );
}
