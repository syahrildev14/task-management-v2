"use client";
/** MODUL : src/app/(app)/kpi/client.tsx — form konfigurasi KPI (menyimpan versi baru). */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { saveKpiConfigAction } from "@/actions/management";
import { confirmAction, runWithFeedback } from "@/lib/swal";
import type { KpiConfig } from "@/server/domain/kpi";

export function KpiConfigForm({ initial }: { initial: KpiConfig }) {
  const [c, setC] = useState<KpiConfig>(initial);
  const [note, setNote] = useState("");
  const num = (v: string) => (v === "" ? 0 : Number(v));
  const wSum = c.weights.onTime + c.weights.efficiency + c.weights.quality + c.weights.revision;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(["onTime", "efficiency", "quality", "revision"] as const).map((k) => (
          <Field key={k}><FieldLabel>Bobot {k === "onTime" ? "tepat waktu" : k === "efficiency" ? "efisiensi" : k === "quality" ? "kualitas" : "revisi"}</FieldLabel><Input type="number" step={0.05} min={0} max={1} value={c.weights[k]} onChange={(e) => setC({ ...c, weights: { ...c.weights, [k]: num(e.target.value) } })} /></Field>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Total bobot {wSum.toFixed(2)} (dinormalisasi otomatis).</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(["LOW", "NORMAL", "HIGH", "URGENT"] as const).map((k) => (
          <Field key={k}><FieldLabel>Pengali {k}</FieldLabel><Input type="number" step={0.05} min={0} value={c.priorityMultiplier[k]} onChange={(e) => setC({ ...c, priorityMultiplier: { ...c.priorityMultiplier, [k]: num(e.target.value) } })} /></Field>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Field><FieldLabel>Poin dasar</FieldLabel><Input type="number" min={0} value={c.basePoints} onChange={(e) => setC({ ...c, basePoints: num(e.target.value) })} /></Field>
        <Field><FieldLabel>Rating default</FieldLabel><Input type="number" min={1} max={5} value={c.defaultQualityRating} onChange={(e) => setC({ ...c, defaultQualityRating: num(e.target.value) })} /></Field>
        <Field><FieldLabel>Penalti / penolakan</FieldLabel><Input type="number" min={0} max={100} value={c.rejectionPenalty} onChange={(e) => setC({ ...c, rejectionPenalty: num(e.target.value) })} /></Field>
        <Field><FieldLabel>Eksponen ranking</FieldLabel><Input type="number" step={0.1} min={0} max={5} value={c.rankingScoreExponent} onChange={(e) => setC({ ...c, rankingScoreExponent: num(e.target.value) })} /></Field>
      </div>
      <Field><FieldLabel>Catatan versi</FieldLabel><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="contoh: kalibrasi Q1" /></Field>
      <Button className="w-fit" onClick={async () => { if (await confirmAction({ title: "Simpan sebagai versi KPI baru?", text: "Hanya berlaku untuk approval berikutnya. Nilai KPI yang sudah tercatat tidak berubah." })) await runWithFeedback(() => saveKpiConfigAction(c, note)); }}>Simpan Versi Baru</Button>
    </div>
  );
}
