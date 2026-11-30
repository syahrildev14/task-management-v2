/**
 * MODUL       : src/app/(app)/kpi/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : KPI tim / per member / per project + Konfigurasi KPI (versioned, dapat dikalibrasi).
 */
import Link from "next/link";
import { requirePageAnyAuth } from "@/server/auth/session";
import { getActiveKpiConfig, kpiByProject, leaderboard, listKpiConfigs, periodFromPreset, teamKpi } from "@/server/services/kpi.service";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { PageHeader, StatCard } from "@/components/common";
import { formatDateTime, formatPercent } from "@/lib/format";
import { KpiConfigForm } from "./client";

export const metadata = { title: "KPI" };
const PRESETS: [string, string][] = [["7d", "7 hari"], ["30d", "30 hari"], ["90d", "90 hari"], ["year", "Tahun ini"], ["all", "Semua"]];

export default async function KpiPage({ searchParams }: PageProps<"/kpi">) {
  const ctx = await requirePageAnyAuth(["kpi.view", "kpi.manage"]);
  const sp = await searchParams;
  const preset = typeof sp.p === "string" ? sp.p : "30d";
  const period = periodFromPreset(preset);
  const canView = ctx.permissions.has("kpi.view");
  const canManage = ctx.permissions.has("kpi.manage");
  const [team, byProject, members, active, versions] = await Promise.all([
    canView ? teamKpi(ctx, period) : null,
    canView ? kpiByProject(ctx, period) : [],
    canView && ctx.permissions.has("leaderboard.view") ? leaderboard(ctx, period) : null,
    getActiveKpiConfig(ctx.orgId),
    canManage ? listKpiConfigs(ctx) : [],
  ]);
  return (
    <>
      <PageHeader title="KPI & Performance" description="Nilai KPI dihitung saat approve dan tidak berubah retroaktif ketika formula diubah." actions={PRESETS.map(([k, l]) => <Button key={k} size="sm" variant={k === preset ? "default" : "outline"} asChild><Link href={`?p=${k}`}>{l}</Link></Button>)} />
      {team && (
        <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
          <StatCard label="Hasil KPI (task×assignee)" value={team.tasks} />
          <StatCard label="Member terukur" value={team.members} />
          <StatCard label="On-time rate tim" value={formatPercent(team.onTimeRate)} tone="success" />
          <StatCard label="Efisiensi estimasi" value={formatPercent(team.efficiencyRate)} hint="actual ≤ estimasi" />
          <StatCard label="Skor rata-rata" value={team.avgScore.toFixed(1)} tone="primary" />
        </div>
      )}
      <div className="grid gap-5 xl:grid-cols-2">
        {members && (
          <Card>
            <CardHeader><CardTitle>KPI per Member</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>Member</TableHead><TableHead>Task</TableHead><TableHead>On-time</TableHead><TableHead>Efisien</TableHead><TableHead>Rating</TableHead><TableHead>Revisi</TableHead><TableHead>Skor</TableHead></TableRow></TableHeader>
                <TableBody>
                  {members.ranked.map((m) => (
                    <TableRow key={m.userId}><TableCell>{m.name}</TableCell><TableCell>{m.tasks}</TableCell><TableCell>{formatPercent(m.onTimeRate)}</TableCell><TableCell>{formatPercent(m.efficiencyRate)}</TableCell><TableCell>{m.avgQuality ?? "-"}</TableCell><TableCell>{m.rejections}</TableCell><TableCell className="font-medium">{m.avgScore}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
        {canView && (
          <Card>
            <CardHeader><CardTitle>KPI per Project</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>Project</TableHead><TableHead>Hasil</TableHead><TableHead>On-time</TableHead><TableHead>Skor</TableHead><TableHead>Poin</TableHead></TableRow></TableHeader>
                <TableBody>
                  {byProject.map((p) => <TableRow key={p.id}><TableCell><span className="mr-2 inline-block size-2 rounded-full" style={{ background: p.color }} />{p.name}</TableCell><TableCell>{p.results}</TableCell><TableCell>{formatPercent(p.onTimeRate)}</TableCell><TableCell>{p.avgScore}</TableCell><TableCell>{Math.round(p.points)}</TableCell></TableRow>)}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
        {canManage && (
          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle>Konfigurasi KPI <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-normal text-amber-800 dark:bg-amber-950 dark:text-amber-300">Formula awal — dapat dikalibrasi</span></CardTitle>
              <CardDescription>
                Skor task = rata-rata berbobot dari: tepat waktu ((submitted ?? approved) ≤ (original due ?? due)), efisiensi (actual ≤ estimasi; turun linear bila lebih),
                rating kualitas (1–5), revisi (100 − penolakan × penalti). Poin = poin dasar × pengali prioritas (penuh untuk setiap assignee). Ranking = poin × (skor/100)^eksponen.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-5 lg:grid-cols-[1fr_300px]">
              <KpiConfigForm initial={active.config} />
              <div>
                <div className="mb-2 text-sm font-medium">Riwayat versi</div>
                <ul className="space-y-1.5 text-xs text-muted-foreground">
                  {versions.map((v) => <li key={v.id}><span className={v.isActive ? "font-semibold text-foreground" : ""}>v{v.version}{v.isActive && " (aktif)"}</span> · {formatDateTime(v.createdAt)} · {v._count.results} hasil{v.note && ` · ${v.note}`}</li>)}
                </ul>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
