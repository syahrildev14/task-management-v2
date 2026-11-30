/**
 * MODUL       : src/app/(app)/my-schedule/page.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : My Schedule — kalender bulanan: deadline task, hari kerja vs libur (jadwal user), jam kerja per hari.
 */
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requirePageAuth } from "@/server/auth/session";
import { db } from "@/server/db";
import { getCalculator } from "@/server/services/schedule.service";
import { addDaysKey, dateOnlyKey, localDateKey, localTimeToUtc, weekdayOf } from "@/server/domain/business-hours";
import { taskVisibilityWhere } from "@/server/services/access";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/common";
import { STATUS_COLOR, formatMinutes, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "My Schedule" };
const DOW = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

export default async function MySchedulePage({ searchParams }: PageProps<"/my-schedule">) {
  const ctx = await requirePageAuth();
  const sp = await searchParams;
  const calc = await getCalculator(ctx.orgId, ctx.userId);
  const tz = calc.timezone;
  const todayKey = localDateKey(new Date(), tz);
  const m = typeof sp.m === "string" && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : todayKey.slice(0, 7);
  const first = `${m}-01`;
  const [y, mo] = m.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const gridStart = addDaysKey(first, -weekdayOf(first));
  const cells = Array.from({ length: Math.ceil((weekdayOf(first) + lastDay) / 7) * 7 }, (_, i) => addDaysKey(gridStart, i));
  const from = localTimeToUtc(cells[0], "00:00", tz);
  const to = localTimeToUtc(addDaysKey(cells.at(-1)!, 1), "00:00", tz);

  const [tasks, holidays] = await Promise.all([
    db.task.findMany({
      where: { AND: [taskVisibilityWhere(ctx), { assignees: { some: { userId: ctx.userId, isActive: true } }, dueDate: { gte: from, lt: to } }] },
      select: { id: true, code: true, title: true, status: true, dueDate: true },
      orderBy: { dueDate: "asc" },
    }),
    db.holiday.findMany({ where: { organizationId: ctx.orgId, date: { gte: new Date(cells[0] + "T00:00:00Z"), lte: new Date(cells.at(-1)! + "T00:00:00Z") } } }),
  ]);
  const holidayMap = new Map(holidays.map((h) => [dateOnlyKey(h.date), h.name]));
  const prev = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
  const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;

  return (
    <>
      <PageHeader
        title="My Schedule"
        description="Kalender deadline & jadwal kerja Anda"
        actions={
          <div className="flex items-center gap-2">
            <Button size="icon-sm" variant="outline" asChild><Link href={`?m=${prev}`}><ChevronLeft className="size-4" /></Link></Button>
            <span className="w-36 text-center text-sm font-medium">{MONTHS[mo - 1]} {y}</span>
            <Button size="icon-sm" variant="outline" asChild><Link href={`?m=${next}`}><ChevronRight className="size-4" /></Link></Button>
            <Button size="sm" variant="ghost" asChild><Link href="/my-schedule">Hari ini</Link></Button>
          </div>
        }
      />
      <Card>
        <CardContent className="p-2 sm:p-4">
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-muted-foreground">{DOW.map((d) => <div key={d} className="py-1">{d}</div>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((k) => {
              const inMonth = k.slice(0, 7) === m;
              const cap = calc.capacityMinutes(k);
              const hol = holidayMap.get(k);
              const dayTasks = tasks.filter((t) => localDateKey(t.dueDate!, tz) === k);
              return (
                <div key={k} className={cn("min-h-24 rounded-lg border p-1.5 text-left", !inMonth && "opacity-40", cap === 0 && "bg-muted/50", k === todayKey && "border-primary ring-1 ring-primary")}>
                  <div className="flex items-center justify-between">
                    <span className={cn("text-xs font-medium", k === todayKey && "text-primary")}>{Number(k.slice(8))}</span>
                    <span className="hidden text-[10px] text-muted-foreground sm:inline">{cap ? formatMinutes(cap) : hol ? "" : "libur"}</span>
                  </div>
                  {hol && <div className="mt-0.5 truncate rounded bg-red-100 px-1 text-[10px] text-red-700 dark:bg-red-950 dark:text-red-300" title={hol}>{hol}</div>}
                  <div className="mt-1 flex flex-col gap-0.5">
                    {dayTasks.slice(0, 3).map((t) => (
                      <Link key={t.id} href={`/tasks/${t.id}`} title={`${t.code} ${t.title}`} className="flex items-center gap-1 truncate rounded px-1 py-0.5 text-[10px] hover:bg-muted">
                        <span className="size-1.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR[t.status] }} />
                        <span className="truncate">{formatTime(t.dueDate)} {t.title}</span>
                      </Link>
                    ))}
                    {dayTasks.length > 3 && <span className="px-1 text-[10px] text-muted-foreground">+{dayTasks.length - 3} lagi</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </>
  );
}
