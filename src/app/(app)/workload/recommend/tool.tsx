"use client";
/** MODUL : src/app/(app)/workload/recommend/tool.tsx — form simulasi rekomendasi + tabel kandidat & alasan. */
import Link from "next/link";
import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { recommendAssigneesAction } from "@/actions/task";
import { alertError } from "@/lib/swal";
import { SelectField } from "@/components/select-field";
import { UtilBar } from "@/components/common";
import { formatMinutes, formatPercent, wibLocalToIso } from "@/lib/format";

type Rec = { userId: string; name: string; score: number; fits: boolean; freeMinutes: number; utilization: number; activeCount: number; todoCount: number; overdueCount: number; totalCapacity: number; totalLoad: number; reasons: string[]; warnings: string[] };

export function RecommendTool({ categories }: { categories: { id: string; name: string }[] }) {
  const [v, setV] = useState({ est: 180, due: "", cat: "" });
  const [recs, setRecs] = useState<Rec[] | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardContent className="grid items-end gap-3 md:grid-cols-4">
          <Field><FieldLabel>Estimasi (menit)</FieldLabel><Input type="number" min={1} step={15} value={v.est} onChange={(e) => setV({ ...v, est: Number(e.target.value) })} /></Field>
          <Field><FieldLabel>Deadline (WIB)</FieldLabel><Input type="datetime-local" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} /></Field>
          <Field><FieldLabel>Kategori / skill</FieldLabel><SelectField value={v.cat} onValueChange={(cat) => setV({ ...v, cat })} emptyLabel="—" options={categories.map((c) => ({ value: c.id, label: c.name }))} /></Field>
          <Button disabled={busy} onClick={async () => { setBusy(true); const r = await recommendAssigneesAction({ estimatedMinutes: v.est, dueDate: wibLocalToIso(v.due), categoryId: v.cat || null }); setBusy(false); if (!r.ok) return alertError(r.error); setRecs(r.data as unknown as Rec[]); }}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Hitung
          </Button>
        </CardContent>
      </Card>
      {recs && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {recs.map((r, i) => (
            <Card key={r.userId} className={i === 0 ? "ring-2 ring-primary/50" : ""}>
              <CardContent className="flex flex-col gap-2">
                <div className="flex items-center justify-between"><span className="font-medium">{i + 1}. {r.name}</span><span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-semibold text-primary">skor {r.score}</span></div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>Bebas sebelum deadline</span><span className={`text-right font-medium ${r.fits ? "text-emerald-600" : "text-red-600"}`}>{formatMinutes(r.freeMinutes)}</span>
                  <span>Kapasitas (30 hari)</span><span className="text-right">{formatMinutes(r.totalCapacity)}</span>
                  <span>Beban</span><span className="text-right">{formatMinutes(r.totalLoad)}</span>
                  <span>Task aktif / TODO</span><span className="text-right">{r.activeCount} / {r.todoCount}</span>
                </div>
                <div className="flex items-center gap-2"><UtilBar value={r.utilization} /><span className="text-xs">{formatPercent(r.utilization)}</span></div>
                <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
                {r.warnings.length > 0 && <ul className="text-xs text-amber-600">{r.warnings.map((x) => <li key={x}>⚠ {x}</li>)}</ul>}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {recs && <p className="text-xs text-muted-foreground">Rekomendasi tidak meng-assign otomatis. Gunakan <Link className="text-primary underline" href="/tasks/new">Buat Task</Link> untuk memilih assignee.</p>}
    </div>
  );
}
