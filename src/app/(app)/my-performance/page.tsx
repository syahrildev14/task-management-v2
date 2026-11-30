/**
 * MODUL       : src/app/(app)/my-performance/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : My Performance — task selesai, tepat waktu, terlambat, rata-rata waktu, revisi, penolakan, rating, KPI.
 *               Sumber: task_kpi_results (beku saat approve).
 */
import Link from "next/link";
import { requirePageAuth } from "@/server/auth/session";
import { myPerformance, periodFromPreset } from "@/server/services/kpi.service";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { PageHeader, StatCard } from "@/components/common";
import { ScoreTrend } from "@/components/charts";
import { Button } from "@/components/ui/button";
import { formatMinutes, formatPercent, dateKeyWib } from "@/lib/format";
import { Award, CheckCircle2, Clock, RotateCcw, Star, Timer, XCircle } from "lucide-react";

export const metadata = { title: "My Performance" };
const PRESETS: [string, string][] = [["7d", "7 hari"], ["30d", "30 hari"], ["90d", "90 hari"], ["year", "Tahun ini"]];

export default async function MyPerformancePage({ searchParams }: PageProps<"/my-performance">) {
  const ctx = await requirePageAuth();
  const sp = await searchParams;
  const preset = typeof sp.p === "string" ? sp.p : "30d";
  const p = await myPerformance(ctx, periodFromPreset(preset));
  const s = p.summary;
  return (
    <>
      <PageHeader title="My Performance" description="Kinerja berdasarkan task yang sudah di-approve" actions={PRESETS.map(([k, l]) => <Button key={k} size="sm" variant={k === preset ? "default" : "outline"} asChild><Link href={`?p=${k}`}>{l}</Link></Button>)} />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Task selesai" value={s.tasks} icon={CheckCircle2} tone="success" />
        <StatCard label="Tepat waktu" value={s.onTime} hint={formatPercent(s.tasks ? s.onTime / s.tasks : 0)} icon={Clock} tone="primary" />
        <StatCard label="Terlambat" value={p.late} icon={XCircle} tone={p.late ? "danger" : "default"} />
        <StatCard label="Rata-rata waktu / task" value={formatMinutes(p.avgActualPerTask)} hint={`estimasi total ${formatMinutes(s.estimated)} · realisasi ${formatMinutes(s.actual)}`} icon={Timer} />
        <StatCard label="Task direvisi" value={p.revised} hint="pernah ditolak lalu diperbaiki" icon={RotateCcw} />
        <StatCard label="Penolakan" value={p.rejectedEvents} hint="jumlah kejadian reject" icon={XCircle} />
        <StatCard label="Rating kualitas rata-rata" value={s.avgQuality ?? "-"} hint="skala 1–5" icon={Star} tone="warning" />
        <StatCard label="Skor KPI rata-rata" value={s.avgScore} hint={`${s.points} poin`} icon={Award} tone="primary" />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Tren skor KPI</CardTitle>
          <CardDescription>Skor per task saat approve (formula KPI aktif saat itu; formula awal dapat dikalibrasi).</CardDescription>
        </CardHeader>
        <CardContent>
          {p.trend.length ? <ScoreTrend data={p.trend.map((t) => ({ date: dateKeyWib(t.approvedAt), score: t.score }))} /> : <p className="text-sm text-muted-foreground">Belum ada task yang di-approve pada periode ini.</p>}
        </CardContent>
      </Card>
    </>
  );
}
