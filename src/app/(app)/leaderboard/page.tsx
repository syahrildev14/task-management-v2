/** MODUL : src/app/(app)/leaderboard/page.tsx — Leaderboard berbasis task_kpi_results dengan filter periode & project. */
import Link from "next/link";
import { Trophy } from "lucide-react";
import { requirePageAuth } from "@/server/auth/session";
import { leaderboard, periodFromPreset } from "@/server/services/kpi.service";
import { db } from "@/server/db";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/common";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "Leaderboard" };
const PRESETS: [string, string][] = [["7d", "7 hari"], ["month", "Bulan ini"], ["30d", "30 hari"], ["90d", "90 hari"], ["year", "Tahun ini"]];

export default async function LeaderboardPage({ searchParams }: PageProps<"/leaderboard">) {
  const ctx = await requirePageAuth("leaderboard.view");
  const sp = await searchParams;
  const preset = typeof sp.p === "string" ? sp.p : "30d";
  const projectId = typeof sp.project === "string" ? sp.project : undefined;
  const [lb, projects] = await Promise.all([leaderboard(ctx, periodFromPreset(preset), { projectId }), db.project.findMany({ where: { organizationId: ctx.orgId, deletedAt: null }, select: { id: true, name: true } })]);
  const q = (k: string, v: string | undefined) => { const u = new URLSearchParams(); if (k !== "p" && preset) u.set("p", preset); if (k !== "project" && projectId) u.set("project", projectId); if (v) u.set(k, v); return `?${u}`; };
  return (
    <>
      <PageHeader title="Leaderboard" description={`Ranking = poin × (skor/100)^eksponen · formula KPI v${lb.configVersion ?? 1} (dapat dikalibrasi)`} actions={PRESETS.map(([k, l]) => <Button key={k} size="sm" variant={k === preset ? "default" : "outline"} asChild><Link href={q("p", k)}>{l}</Link></Button>)} />
      <div className="mb-4 flex flex-wrap gap-1">
        <Button size="sm" variant={!projectId ? "secondary" : "ghost"} asChild><Link href={q("project", undefined)}>Semua project</Link></Button>
        {projects.map((p) => <Button key={p.id} size="sm" variant={projectId === p.id ? "secondary" : "ghost"} asChild><Link href={q("project", p.id)}>{p.name}</Link></Button>)}
      </div>
      {lb.ranked.length === 0 ? <EmptyState title="Belum ada data KPI pada periode ini" /> : (
        <>
          <div className="mb-5 grid gap-3 md:grid-cols-3">
            {lb.ranked.slice(0, 3).map((m, i) => (
              <Card key={m.userId} className={cn(i === 0 && "ring-2 ring-amber-400")}>
                <CardContent className="flex items-center gap-3">
                  <Trophy className={cn("size-8", i === 0 ? "text-amber-500" : i === 1 ? "text-slate-400" : "text-orange-700")} />
                  <div><div className="font-semibold">#{i + 1} {m.name}</div><div className="text-xs text-muted-foreground">{m.ranking} pts ranking · {m.tasks} task · skor {m.avgScore}</div></div>
                </CardContent>
              </Card>
            ))}
          </div>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader><TableRow><TableHead className="w-12">#</TableHead><TableHead>Member</TableHead><TableHead>Ranking</TableHead><TableHead>Poin</TableHead><TableHead>Skor</TableHead><TableHead>Task</TableHead><TableHead>On-time</TableHead><TableHead>Efisien</TableHead><TableHead>Rating</TableHead></TableRow></TableHeader>
              <TableBody>
                {lb.ranked.map((m, i) => (
                  <TableRow key={m.userId} className={m.userId === ctx.userId ? "bg-primary/5" : ""}>
                    <TableCell className="font-semibold">{i + 1}</TableCell>
                    <TableCell><div className="font-medium">{m.name}</div><div className="text-xs text-muted-foreground">{m.position}</div></TableCell>
                    <TableCell className="font-semibold tabular-nums">{m.ranking}</TableCell>
                    <TableCell className="tabular-nums">{m.points}</TableCell>
                    <TableCell className="tabular-nums">{m.avgScore}</TableCell>
                    <TableCell>{m.tasks}</TableCell>
                    <TableCell>{formatPercent(m.onTimeRate)}</TableCell>
                    <TableCell>{formatPercent(m.efficiencyRate)}</TableCell>
                    <TableCell>{m.avgQuality ?? "-"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </>
  );
}
